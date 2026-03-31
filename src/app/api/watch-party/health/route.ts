import {
  MAX_UPLOAD_BYTES,
  cleanupExpiredMedia,
  getStats,
  startCleanupTimerIfNeeded,
} from "../../../../lib/server/watchPartyStore";
import { jsonResponse, optionsResponse } from "../_utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

startCleanupTimerIfNeeded();

export async function GET(request: Request): Promise<Response> {
  cleanupExpiredMedia();
  const stats = getStats();

  return jsonResponse({
    ok: true,
    rooms: stats.rooms,
    media: stats.media,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    timestamp: Date.now(),
  }, 200, {}, request);
}

export function OPTIONS(request: Request): Response {
  return optionsResponse(request);
}
