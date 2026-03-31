import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { URL, fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT ?? 8787);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024; // 5GB
const MEDIA_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MEDIA_DIR = process.env.MEDIA_DIR
  ? path.resolve(process.env.MEDIA_DIR)
  : path.join(__dirname, "uploads");

/**
 * @typedef {{
 *   peerId: string;
 *   roomId: string;
 *   name: string;
 *   res: import("node:http").ServerResponse
 * }} Client
 */

/** @type {Map<string, Map<string, Client>>} */
const rooms = new Map();
/** @type {Map<string, { roomId: string, fileName: string, mimeType: string, filePath: string, size: number, createdAt: number }>} */
const mediaById = new Map();

function createMediaId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeFileName(name) {
  const normalized = (name || "shared-video.mp4").trim();
  return normalized.replace(/[\\/:*?"<>|]/g, "_").slice(0, 160) || "shared-video.mp4";
}

async function ensureMediaDirectory() {
  await fsp.mkdir(MEDIA_DIR, { recursive: true });
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function peersInRoom(roomId) {
  return rooms.get(roomId)?.size ?? 0;
}

function broadcast(roomId, payload, excludePeerId = null) {
  const room = rooms.get(roomId);
  if (!room) return;

  for (const client of room.values()) {
    if (excludePeerId && client.peerId === excludePeerId) continue;
    sendSse(client.res, payload);
  }
}

function broadcastPresence(roomId) {
  broadcast(roomId, {
    type: "presence",
    roomId,
    peers: peersInRoom(roomId),
  });
}

function upsertClient(roomId, peerId, name, res) {
  let room = rooms.get(roomId);
  if (!room) {
    room = new Map();
    rooms.set(roomId, room);
  }

  room.set(peerId, { peerId, roomId, name, res });
}

function removeClient(roomId, peerId) {
  const room = rooms.get(roomId);
  if (!room) return;

  room.delete(peerId);
  if (room.size === 0) {
    rooms.delete(roomId);
    cleanupRoomMedia(roomId);
  }
}

function cleanupRoomMedia(roomId) {
  for (const [mediaId, media] of mediaById.entries()) {
    if (media.roomId !== roomId) continue;

    mediaById.delete(mediaId);
    void fsp.rm(media.filePath, { force: true }).catch(() => {
      // Ignore file deletion races.
    });
  }
}

function cleanupExpiredMedia() {
  const now = Date.now();
  for (const [mediaId, media] of mediaById.entries()) {
    if (now - media.createdAt < MEDIA_TTL_MS) continue;

    mediaById.delete(mediaId);
    void fsp.rm(media.filePath, { force: true }).catch(() => {
      // Ignore file deletion races.
    });
  }
}

function writeJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";

    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 65536) {
        reject(new Error("payload-too-large"));
      }
    });

    req.on("end", () => {
      try {
        const parsed = raw ? JSON.parse(raw) : {};
        resolve(parsed);
      } catch {
        reject(new Error("invalid-json"));
      }
    });

    req.on("error", reject);
  });
}

async function streamUploadToFile(req, filePath, maxBytes) {
  let totalLength = 0;

  const limiter = new Transform({
    transform(chunk, encoding, callback) {
      totalLength += Buffer.byteLength(chunk);
      if (totalLength > maxBytes) {
        callback(new Error("payload-too-large"));
        return;
      }
      callback(null, chunk, encoding);
    },
  });

  await pipeline(req, limiter, fs.createWriteStream(filePath, { flags: "wx" }));

  if (totalLength === 0) {
    throw new Error("empty-upload");
  }

  return totalLength;
}

function parseRange(rangeHeader, fileSize) {
  if (!rangeHeader || !rangeHeader.startsWith("bytes=")) return null;
  const range = rangeHeader.replace("bytes=", "").split("-").map((part) => part.trim());
  const start = range[0] ? Number(range[0]) : 0;
  const end = range[1] ? Number(range[1]) : fileSize - 1;

  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start < 0 || end < start || end >= fileSize) return null;

  return { start, end };
}

function mediaUrlFromRequest(req, mediaId) {
  const host = req.headers.host ?? `localhost:${PORT}`;
  return `http://${host}/media/${mediaId}`;
}

const server = http.createServer(async (req, res) => {
  cleanupExpiredMedia();
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const requestUrl = new URL(req.url ?? "/", `http://${req.headers.host}`);

  if (req.method === "GET" && requestUrl.pathname === "/health") {
    writeJson(res, 200, {
      ok: true,
      rooms: rooms.size,
      media: mediaById.size,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      timestamp: Date.now(),
    });
    return;
  }

  if (req.method === "GET" && requestUrl.pathname.startsWith("/media/")) {
    const mediaId = requestUrl.pathname.slice("/media/".length).trim();
    const media = mediaById.get(mediaId);
    if (!media) {
      writeJson(res, 404, { error: "media-not-found" });
      return;
    }

    let totalSize = media.size;
    try {
      const stats = await fsp.stat(media.filePath);
      totalSize = stats.size;
    } catch {
      mediaById.delete(mediaId);
      writeJson(res, 404, { error: "media-not-found" });
      return;
    }

    const range = parseRange(req.headers.range, totalSize);
    const mimeType = media.mimeType || "application/octet-stream";

    res.setHeader("Content-Type", mimeType);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-cache");

    if (!range) {
      res.statusCode = 200;
      res.setHeader("Content-Length", String(totalSize));
      fs.createReadStream(media.filePath).pipe(res);
      return;
    }

    const chunkSize = range.end - range.start + 1;
    res.statusCode = 206;
    res.setHeader("Content-Length", String(chunkSize));
    res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${totalSize}`);
    fs.createReadStream(media.filePath, {
      start: range.start,
      end: range.end,
    }).pipe(res);
    return;
  }

  if (req.method === "GET" && requestUrl.pathname === "/events") {
    const roomId = requestUrl.searchParams.get("roomId")?.trim();
    const peerId = requestUrl.searchParams.get("peerId")?.trim();
    const name = requestUrl.searchParams.get("name")?.trim() || "Guest";

    if (!roomId || !peerId) {
      writeJson(res, 400, { error: "roomId and peerId are required" });
      return;
    }

    res.statusCode = 200;
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.write("\n");

    upsertClient(roomId, peerId, name, res);
    broadcastPresence(roomId);
    broadcast(
      roomId,
      {
        type: "sync-request",
        roomId,
        requesterPeerId: peerId,
      },
      peerId
    );

    req.on("close", () => {
      removeClient(roomId, peerId);
      broadcastPresence(roomId);
    });
    return;
  }

  if (req.method === "POST" && requestUrl.pathname === "/upload") {
    const roomId = requestUrl.searchParams.get("roomId")?.trim();
    const fileName = sanitizeFileName(requestUrl.searchParams.get("name"));
    const mimeType = req.headers["content-type"]?.split(";")[0]?.trim() || "application/octet-stream";

    if (!roomId) {
      writeJson(res, 400, { error: "roomId is required" });
      return;
    }

    const contentLengthHeader = req.headers["content-length"];
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;
    if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
      writeJson(res, 413, { error: "payload-too-large", maxUploadBytes: MAX_UPLOAD_BYTES });
      return;
    }

    const mediaId = createMediaId();
    const extension = path.extname(fileName).slice(0, 12);
    const filePath = path.join(MEDIA_DIR, `${mediaId}${extension || ".bin"}`);

    try {
      const fileSize = await streamUploadToFile(req, filePath, MAX_UPLOAD_BYTES);
      mediaById.set(mediaId, {
        roomId,
        fileName,
        mimeType,
        filePath,
        size: fileSize,
        createdAt: Date.now(),
      });

      writeJson(res, 200, {
        ok: true,
        sourceUrl: mediaUrlFromRequest(req, mediaId),
        sourceHint: fileName,
      });
    } catch (error) {
      await fsp.rm(filePath, { force: true }).catch(() => {
        // Ignore cleanup errors.
      });
      const message = error?.message || "upload-failed";
      if (message === "payload-too-large") {
        writeJson(res, 413, { error: message, maxUploadBytes: MAX_UPLOAD_BYTES });
      } else if (message === "empty-upload") {
        writeJson(res, 400, { error: message });
      } else {
        writeJson(res, 400, { error: message });
      }
    }
    return;
  }

  if (req.method === "POST" && requestUrl.pathname === "/message") {
    try {
      const message = await parseJsonBody(req);
      const { roomId, fromPeerId, type } = message ?? {};

      if (typeof roomId !== "string" || typeof type !== "string") {
        writeJson(res, 400, { error: "Invalid message envelope" });
        return;
      }

      if (type === "sync-action" || type === "sync-snapshot" || type === "media-share") {
        broadcast(roomId, message, fromPeerId ?? null);
      } else if (type === "sync-request") {
        broadcast(roomId, message, fromPeerId ?? null);
      } else {
        writeJson(res, 400, { error: "Unsupported message type" });
        return;
      }

      writeJson(res, 200, { ok: true });
    } catch (error) {
      writeJson(res, 400, { error: error.message || "Invalid request body" });
    }
    return;
  }

  writeJson(res, 404, { error: "Not found" });
});

void ensureMediaDirectory()
  .then(() => {
    const cleanupTimer = setInterval(cleanupExpiredMedia, 1000 * 60 * 10);
    cleanupTimer.unref();

    server.listen(PORT, () => {
      console.log(
        `Watch-party server running on http://localhost:${PORT} (max upload ${Math.floor(
          MAX_UPLOAD_BYTES / (1024 * 1024 * 1024),
        )}GB)`,
      );
    });
  })
  .catch((error) => {
    console.error("Failed to initialize media directory:", error);
    process.exit(1);
  });
