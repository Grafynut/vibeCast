import {
  authenticateAccessToken,
  WatchPartyEnvelope,
  broadcast,
  broadcastPresence,
  canPeerControlPlayback,
  canPeerShareMedia,
  cleanupExpiredMedia,
  isHost,
  startCleanupTimerIfNeeded,
  updateParticipantPermission,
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

export async function POST(request: Request): Promise<Response> {
  cleanupExpiredMedia();

  const messageRate = rateLimit(request, "message", 220, 60_000);
  if (!messageRate.ok) {
    return jsonResponse(
      { error: "rate-limited" },
      429,
      { "Retry-After": String(messageRate.retryAfterSeconds ?? 1) },
      request,
    );
  }

  let message: WatchPartyEnvelope;
  try {
    message = (await request.json()) as WatchPartyEnvelope;
  } catch {
    return jsonResponse({ error: "Invalid request body" }, 400, {}, request);
  }

  const { roomId, type } = message ?? {};
  if (typeof roomId !== "string" || typeof type !== "string") {
    return jsonResponse({ error: "Invalid message envelope" }, 400, {}, request);
  }

  const accessToken = readAccessToken(request);
  const senderAuth = authenticateAccessToken(roomId, accessToken);
  if (!senderAuth.ok || !senderAuth.peerId) {
    return jsonResponse(
      { error: senderAuth.error ?? "unauthorized" },
      403,
      {},
      request,
    );
  }
  const senderPeerId = senderAuth.peerId;

  const hostOnlyTypes = new Set(["permission-update", "host-command", "poll-create"]);
  if (hostOnlyTypes.has(type) && !isHost(roomId, senderPeerId)) {
    return jsonResponse({ error: "host-only-action" }, 403, {}, request);
  }

  const controlTypes = new Set(["sync-action", "sync-snapshot", "sync-heartbeat"]);
  if (controlTypes.has(type) && !canPeerControlPlayback(roomId, senderPeerId)) {
    return jsonResponse(
      { error: "playback-control-not-allowed" },
      403,
      {},
      request,
    );
  }

  const shareTypes = new Set(["p2p-file-announce", "media-share"]);
  if (shareTypes.has(type) && !canPeerShareMedia(roomId, senderPeerId)) {
    return jsonResponse({ error: "media-share-not-allowed" }, 403, {}, request);
  }

  const sanitizedMessage: WatchPartyEnvelope = {
    ...message,
    roomId,
    fromPeerId: senderPeerId,
  };
  if (type === "sync-request") {
    sanitizedMessage.requesterPeerId = senderPeerId;
  }

  if (type === "permission-update") {
    const targetPeerId =
      typeof sanitizedMessage.targetPeerId === "string"
        ? sanitizedMessage.targetPeerId
        : null;
    if (!targetPeerId) {
      return jsonResponse(
        { error: "targetPeerId is required" },
        400,
        {},
        request,
      );
    }

    const updated = updateParticipantPermission(roomId, targetPeerId, {
      canControlPlayback:
        typeof sanitizedMessage.canControlPlayback === "boolean"
          ? sanitizedMessage.canControlPlayback
          : undefined,
      canShareMedia:
        typeof sanitizedMessage.canShareMedia === "boolean"
          ? sanitizedMessage.canShareMedia
          : undefined,
    });

    if (!updated) {
      return jsonResponse({ error: "participant-not-found" }, 404, {}, request);
    }

    broadcastPresence(roomId);
    return jsonResponse({ ok: true }, 200, {}, request);
  }

  if (
    type === "sync-action" ||
    type === "sync-snapshot" ||
    type === "sync-heartbeat" ||
    type === "media-share" ||
    type === "sync-request" ||
    type === "p2p-file-announce" ||
    type === "p2p-file-request" ||
    type === "webrtc-offer" ||
    type === "webrtc-answer" ||
    type === "webrtc-ice" ||
    type === "call-offer" ||
    type === "call-answer" ||
    type === "call-ice" ||
    type === "call-end" ||
    type === "chat-message" ||
    type === "reaction" ||
    type === "poll-create" ||
    type === "poll-vote" ||
    type === "host-command"
  ) {
    broadcast(roomId, sanitizedMessage, senderPeerId);
    return jsonResponse({ ok: true }, 200, {}, request);
  }

  return jsonResponse({ error: "Unsupported message type" }, 400, {}, request);
}

export function OPTIONS(request: Request): Response {
  return optionsResponse(request);
}
