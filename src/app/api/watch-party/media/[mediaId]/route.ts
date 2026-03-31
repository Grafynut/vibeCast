import fs from "node:fs";
import fsp from "node:fs/promises";
import { Readable } from "node:stream";
import {
  authenticateAccessToken,
  cleanupExpiredMedia,
  deleteMediaRecord,
  getMediaRecord,
  startCleanupTimerIfNeeded,
} from "../../../../../lib/server/watchPartyStore";
import {
  jsonResponse,
  optionsResponse,
  parseRange,
  rateLimit,
  readAccessToken,
} from "../../_utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

startCleanupTimerIfNeeded();

function mediaIdFromPath(request: Request): string {
  const requestUrl = new URL(request.url);
  const segments = requestUrl.pathname.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? "";
}

export async function GET(request: Request): Promise<Response> {
  cleanupExpiredMedia();

  const mediaRate = rateLimit(request, "media", 500, 60_000);
  if (!mediaRate.ok) {
    return jsonResponse(
      { error: "rate-limited" },
      429,
      { "Retry-After": String(mediaRate.retryAfterSeconds ?? 1) },
      request,
    );
  }

  const requestUrl = new URL(request.url);
  const roomId = requestUrl.searchParams.get("roomId")?.trim();
  if (!roomId) {
    return jsonResponse({ error: "roomId is required" }, 400, {}, request);
  }

  const accessToken = readAccessToken(request, true);
  const senderAuth = authenticateAccessToken(roomId, accessToken);
  if (!senderAuth.ok) {
    return jsonResponse(
      { error: senderAuth.error ?? "unauthorized" },
      403,
      {},
      request,
    );
  }

  const mediaId = mediaIdFromPath(request);
  const media = getMediaRecord(mediaId);

  if (!media) {
    return jsonResponse({ error: "media-not-found" }, 404, {}, request);
  }

  if (media.roomId !== roomId) {
    return jsonResponse({ error: "media-access-denied" }, 403, {}, request);
  }

  let totalSize = media.size;
  try {
    const stats = await fsp.stat(media.filePath);
    totalSize = stats.size;
  } catch {
    deleteMediaRecord(mediaId);
    return jsonResponse({ error: "media-not-found" }, 404, {}, request);
  }

  const range = parseRange(request.headers.get("range"), totalSize);
  const mimeType = media.mimeType || "application/octet-stream";
  const baseHeaders: HeadersInit = {
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-cache",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };

  if (!range) {
    const readStream = fs.createReadStream(media.filePath);
    return new Response(Readable.toWeb(readStream) as ReadableStream<Uint8Array>, {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Length": String(totalSize),
      },
    });
  }

  const chunkSize = range.end - range.start + 1;
  const partialStream = fs.createReadStream(media.filePath, {
    start: range.start,
    end: range.end,
  });

  return new Response(
    Readable.toWeb(partialStream) as ReadableStream<Uint8Array>,
    {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Length": String(chunkSize),
        "Content-Range": `bytes ${range.start}-${range.end}/${totalSize}`,
      },
    },
  );
}

export function OPTIONS(request: Request): Response {
  return optionsResponse(request);
}
