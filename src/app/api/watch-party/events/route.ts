import {
  WatchPartyEnvelope,
  broadcast,
  broadcastPresence,
  cleanupExpiredMedia,
  removeClient,
  resolveJoinTicket,
  startCleanupTimerIfNeeded,
  upsertClient,
} from "../../../../lib/server/watchPartyStore";
import { corsHeaders, jsonResponse, optionsResponse, rateLimit } from "../_utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const encoder = new TextEncoder();

startCleanupTimerIfNeeded();

function writeSse(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  payload: WatchPartyEnvelope,
): void {
  void writer.write(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
}

export async function GET(request: Request): Promise<Response> {
  cleanupExpiredMedia();

  const requestUrl = new URL(request.url);
  const roomId = requestUrl.searchParams.get("roomId")?.trim();
  const peerId = requestUrl.searchParams.get("peerId")?.trim();
  const streamToken = requestUrl.searchParams.get("streamToken")?.trim();

  const connectRate = rateLimit(request, "events-connect", 60, 60_000);
  if (!connectRate.ok) {
    return jsonResponse(
      { error: "rate-limited" },
      429,
      {
        "Retry-After": String(connectRate.retryAfterSeconds ?? 1),
      },
      request,
    );
  }

  if (!roomId || !peerId || !streamToken) {
    return jsonResponse(
      { error: "roomId, peerId, and streamToken are required" },
      400,
      {},
      request,
    );
  }

  const joinTicket = resolveJoinTicket(roomId, peerId, streamToken);
  if (!joinTicket.ok || !joinTicket.accessToken) {
    return jsonResponse(
      { error: joinTicket.error ?? "stream-access-denied" },
      403,
      {},
      request,
    );
  }
  const name = joinTicket.name || "Guest";

  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  let closed = false;
  const keepAliveTimer = setInterval(() => {
    void writer.write(encoder.encode(": keepalive\n\n")).catch(() => {
      closeClient();
    });
  }, 25000);
  keepAliveTimer.unref?.();

  const closeClient = () => {
    if (closed) return;
    closed = true;
    clearInterval(keepAliveTimer);

    removeClient(roomId, peerId);
    broadcastPresence(roomId);
    void writer.close().catch(() => {
      // Ignore double-close races.
    });
  };

  request.signal.addEventListener("abort", () => {
    clearInterval(keepAliveTimer);
    closeClient();
  });

  upsertClient({
    peerId,
    roomId,
    name,
    accessToken: joinTicket.accessToken,
    send: (payload) => writeSse(writer, payload),
    close: closeClient,
  });

  broadcastPresence(roomId);
  broadcast(
    roomId,
    {
      type: "sync-request",
      roomId,
      requesterPeerId: peerId,
    },
    peerId,
  );

  return new Response(stream.readable, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders(request),
    },
  });
}

export function OPTIONS(request: Request): Response {
  return optionsResponse(request);
}
