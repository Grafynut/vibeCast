import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import {
  authenticateAccessToken,
  MAX_UPLOAD_BYTES,
  createMediaId,
  ensureMediaDirectory,
  getMediaDirectory,
  mediaUrlFromRequest,
  sanitizeFileName,
  setMediaRecord,
  startCleanupTimerIfNeeded,
} from "../../../../lib/server/watchPartyStore";
import {
  jsonResponse,
  optionsResponse,
  rateLimit,
  readAccessToken,
} from "../_utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

startCleanupTimerIfNeeded();

const BLOCKED_MIME_TYPES = new Set<string>([
  "text/html",
  "application/xhtml+xml",
  "application/javascript",
  "text/javascript",
  "image/svg+xml",
  "text/xml",
  "application/xml",
]);

function resolveSafeMimeType(fileName: string, requestedMimeType: string): string {
  const normalizedMime = requestedMimeType.toLowerCase();
  if (BLOCKED_MIME_TYPES.has(normalizedMime)) {
    return "application/octet-stream";
  }

  const extension = path.extname(fileName).toLowerCase();
  if (extension === ".m3u8") return "application/vnd.apple.mpegurl";
  if (extension === ".mpd") return "application/dash+xml";
  if (extension === ".vtt") return "text/vtt";
  if (extension === ".mp4") return "video/mp4";
  if (extension === ".webm") return "video/webm";
  if (extension === ".mkv") return "video/x-matroska";
  if (extension === ".mov") return "video/quicktime";
  if (extension === ".mp3") return "audio/mpeg";
  if (extension === ".wav") return "audio/wav";
  if (extension === ".aac") return "audio/aac";

  if (
    normalizedMime.startsWith("video/") ||
    normalizedMime.startsWith("audio/") ||
    normalizedMime === "application/octet-stream"
  ) {
    return normalizedMime;
  }

  return "application/octet-stream";
}

export async function POST(request: Request): Promise<Response> {
  await ensureMediaDirectory();

  const requestUrl = new URL(request.url);
  const roomId = requestUrl.searchParams.get("roomId")?.trim();
  const fileName = sanitizeFileName(requestUrl.searchParams.get("name"));
  const requestedMimeType =
    request.headers.get("content-type")?.split(";")[0]?.trim() ||
    "application/octet-stream";
  const mimeType = resolveSafeMimeType(fileName, requestedMimeType);

  const uploadRate = rateLimit(request, "upload", 16, 60_000);
  if (!uploadRate.ok) {
    return jsonResponse(
      { error: "rate-limited" },
      429,
      { "Retry-After": String(uploadRate.retryAfterSeconds ?? 1) },
      request,
    );
  }

  if (!roomId) {
    return jsonResponse({ error: "roomId is required" }, 400, {}, request);
  }

  const accessToken = readAccessToken(request);
  const senderAuth = authenticateAccessToken(roomId, accessToken);
  if (!senderAuth.ok) {
    return jsonResponse(
      { error: senderAuth.error ?? "unauthorized" },
      403,
      {},
      request,
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;
  if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
    return jsonResponse(
      { error: "payload-too-large", maxUploadBytes: MAX_UPLOAD_BYTES },
      413,
      {},
      request,
    );
  }

  if (!request.body) {
    return jsonResponse({ error: "empty-upload" }, 400, {}, request);
  }

  const mediaId = createMediaId();
  const extension = path.extname(fileName).slice(0, 12);
  const filePath = path.join(getMediaDirectory(), `${mediaId}${extension || ".bin"}`);

  let totalLength = 0;
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      totalLength += Buffer.byteLength(chunk);
      if (totalLength > MAX_UPLOAD_BYTES) {
        callback(new Error("payload-too-large"));
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    const bodyStream = Readable.fromWeb(
      request.body as unknown as NodeReadableStream<Uint8Array>,
    );
    await pipeline(bodyStream, limiter, fs.createWriteStream(filePath, { flags: "wx" }));

    if (totalLength === 0) {
      throw new Error("empty-upload");
    }

    setMediaRecord(mediaId, {
      roomId,
      fileName,
      mimeType,
      filePath,
      size: totalLength,
      createdAt: Date.now(),
    });

    return jsonResponse({
      ok: true,
      sourceUrl: mediaUrlFromRequest(request, mediaId),
      sourceHint: fileName,
      mediaId,
    }, 200, {}, request);
  } catch (error) {
    await fsp.rm(filePath, { force: true }).catch(() => {
      // Ignore cleanup errors.
    });

    const message = error instanceof Error ? error.message : "upload-failed";
    if (message === "payload-too-large") {
      return jsonResponse(
        { error: message, maxUploadBytes: MAX_UPLOAD_BYTES },
        413,
        {},
        request,
      );
    }

    if (message === "empty-upload") {
      return jsonResponse({ error: message }, 400, {}, request);
    }

    return jsonResponse({ error: message }, 400, {}, request);
  }
}

export function OPTIONS(request: Request): Response {
  return optionsResponse(request);
}
