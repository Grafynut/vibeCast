import {
  cleanupExpiredMedia,
  createJoinTicket,
  startCleanupTimerIfNeeded,
} from "../../../../lib/server/watchPartyStore";
import {
  jsonResponse,
  optionsResponse,
  rateLimit,
} from "../_utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

startCleanupTimerIfNeeded();

type JoinRequestBody = {
  roomId?: unknown;
  peerId?: unknown;
  name?: unknown;
  roomKey?: unknown;
  sessionId?: unknown;
};

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: Request): Promise<Response> {
  cleanupExpiredMedia();

  const joinRate = rateLimit(request, "join", 24, 60_000);
  if (!joinRate.ok) {
    return jsonResponse(
      { error: "rate-limited" },
      429,
      {
        "Retry-After": String(joinRate.retryAfterSeconds ?? 1),
      },
      request,
    );
  }

  let body: JoinRequestBody;
  try {
    body = (await request.json()) as JoinRequestBody;
  } catch {
    return jsonResponse({ error: "invalid-request-body" }, 400, {}, request);
  }

  const roomId = asTrimmedString(body.roomId);
  const peerId = asTrimmedString(body.peerId);
  const sessionId = asTrimmedString(body.sessionId);
  const peerName = asTrimmedString(body.name) || "Guest";
  const roomKey = asTrimmedString(body.roomKey);

  if (!roomId || !peerId || !sessionId) {
    return jsonResponse(
      { error: "roomId, peerId, and sessionId are required" },
      400,
      {},
      request,
    );
  }

  if (roomId.length > 96 || peerId.length > 128 || sessionId.length > 128) {
    return jsonResponse({ error: "invalid-identifier-length" }, 400, {}, request);
  }

  const joinTicket = createJoinTicket({
    roomId,
    peerId,
    sessionId,
    name: peerName.slice(0, 64),
    roomKey: roomKey || undefined,
  });

  if (!joinTicket.ok) {
    const status = joinTicket.error === "peer-id-in-use" ? 409 : 403;
    return jsonResponse(
      { error: joinTicket.error ?? "join-denied" },
      status,
      {},
      request,
    );
  }

  return jsonResponse(
    {
      ok: true,
      streamToken: joinTicket.streamToken,
      accessToken: joinTicket.accessToken,
      name: joinTicket.name,
      roomId,
      peerId,
    },
    200,
    {},
    request,
  );
}

export function OPTIONS(request: Request): Response {
  return optionsResponse(request);
}
