export type SyncAction = "play" | "pause" | "seek" | "rate";
export type HostCommand = "pause-all" | "play-all" | "sync-now";

export const PARTY_MESSAGE_GROUPS = {
  playback: [
    "sync-request",
    "sync-snapshot",
    "sync-action",
    "sync-heartbeat",
  ],
  mediaTransfer: [
    "media-share",
    "p2p-file-announce",
    "p2p-file-request",
    "webrtc-offer",
    "webrtc-answer",
    "webrtc-ice",
  ],
  videoCall: ["call-offer", "call-answer", "call-ice", "call-end"],
  social: ["chat-message", "reaction", "poll-create", "poll-vote"],
  admin: ["permission-update", "host-command"],
  presence: ["presence"],
} as const;

export type PartyMessageGroup = keyof typeof PARTY_MESSAGE_GROUPS;
export type PartyMessageType =
  (typeof PARTY_MESSAGE_GROUPS)[PartyMessageGroup][number];

const PARTY_MESSAGE_TYPES = new Set<PartyMessageType>(
  Object.values(PARTY_MESSAGE_GROUPS).flat(),
);
const PLAYBACK_MESSAGE_TYPES = new Set<PartyMessageType>(
  PARTY_MESSAGE_GROUPS.playback,
);
const MEDIA_TRANSFER_MESSAGE_TYPES = new Set<PartyMessageType>(
  PARTY_MESSAGE_GROUPS.mediaTransfer,
);
const VIDEO_CALL_MESSAGE_TYPES = new Set<PartyMessageType>(
  PARTY_MESSAGE_GROUPS.videoCall,
);
const SOCIAL_MESSAGE_TYPES = new Set<PartyMessageType>(PARTY_MESSAGE_GROUPS.social);
const ADMIN_MESSAGE_TYPES = new Set<PartyMessageType>(PARTY_MESSAGE_GROUPS.admin);
const SYNC_ACTIONS = new Set<SyncAction>(["play", "pause", "seek", "rate"]);
const HOST_COMMANDS = new Set<HostCommand>(["pause-all", "play-all", "sync-now"]);

export type PartyParticipant = {
  peerId: string;
  name: string;
  isHost: boolean;
  canControlPlayback: boolean;
  canShareMedia: boolean;
};

type PartyEnvelope = {
  type: PartyMessageType;
  roomId: string;
};

export type PresenceMessage = PartyEnvelope & {
  type: "presence";
  peers: number;
  hostPeerId?: string;
  participants?: PartyParticipant[];
};

export type SyncRequestMessage = PartyEnvelope & {
  type: "sync-request";
  requesterPeerId: string;
};

export type SyncSnapshotMessage = PartyEnvelope & {
  type: "sync-snapshot";
  fromPeerId: string;
  targetPeerId: string;
  currentTime: number;
  paused: boolean;
  playbackRate: number;
  sentAt: number;
  sourceHint: string;
  sourceUrl?: string;
};

export type SyncActionMessage = PartyEnvelope & {
  type: "sync-action";
  fromPeerId: string;
  action: SyncAction;
  currentTime: number;
  playbackRate: number;
  sentAt: number;
  sourceHint: string;
  sourceUrl?: string;
};

export type MediaShareMessage = PartyEnvelope & {
  type: "media-share";
  fromPeerId: string;
  sourceHint: string;
  sourceUrl: string;
  sentAt: number;
};

export type P2pFileAnnounceMessage = PartyEnvelope & {
  type: "p2p-file-announce";
  fromPeerId: string;
  shareId: string;
  sourceHint: string;
  mimeType: string;
  sizeBytes: number;
  sentAt: number;
  targetPeerId?: string;
};

export type P2pFileRequestMessage = PartyEnvelope & {
  type: "p2p-file-request";
  fromPeerId: string;
  targetPeerId: string;
  shareId: string;
  sentAt: number;
};

export type WebRtcOfferMessage = PartyEnvelope & {
  type: "webrtc-offer";
  fromPeerId: string;
  targetPeerId: string;
  shareId: string;
  sdp: string;
  sourceHint: string;
  mimeType: string;
  sizeBytes: number;
  sentAt: number;
};

export type WebRtcAnswerMessage = PartyEnvelope & {
  type: "webrtc-answer";
  fromPeerId: string;
  targetPeerId: string;
  shareId: string;
  sdp: string;
  sentAt: number;
};

export type WebRtcIceMessage = PartyEnvelope & {
  type: "webrtc-ice";
  fromPeerId: string;
  targetPeerId: string;
  shareId: string;
  candidate: RTCIceCandidateInit | null;
  sentAt: number;
};

export type CallOfferMessage = PartyEnvelope & {
  type: "call-offer";
  fromPeerId: string;
  targetPeerId: string;
  sdp: string;
  sentAt: number;
};

export type CallAnswerMessage = PartyEnvelope & {
  type: "call-answer";
  fromPeerId: string;
  targetPeerId: string;
  sdp: string;
  sentAt: number;
};

export type CallIceMessage = PartyEnvelope & {
  type: "call-ice";
  fromPeerId: string;
  targetPeerId: string;
  candidate: RTCIceCandidateInit | null;
  sentAt: number;
};

export type CallEndMessage = PartyEnvelope & {
  type: "call-end";
  fromPeerId: string;
  targetPeerId: string;
  sentAt: number;
};

export type ChatMessage = PartyEnvelope & {
  type: "chat-message";
  fromPeerId: string;
  fromName: string;
  text: string;
  sentAt: number;
};

export type ReactionMessage = PartyEnvelope & {
  type: "reaction";
  fromPeerId: string;
  fromName: string;
  emoji: string;
  sentAt: number;
};

export type PollCreateMessage = PartyEnvelope & {
  type: "poll-create";
  fromPeerId: string;
  pollId: string;
  question: string;
  options: string[];
  sentAt: number;
};

export type PollVoteMessage = PartyEnvelope & {
  type: "poll-vote";
  fromPeerId: string;
  pollId: string;
  optionIndex: number;
  sentAt: number;
};

export type PermissionUpdateMessage = PartyEnvelope & {
  type: "permission-update";
  fromPeerId: string;
  targetPeerId: string;
  canControlPlayback?: boolean;
  canShareMedia?: boolean;
  sentAt: number;
};

export type HostCommandMessage = PartyEnvelope & {
  type: "host-command";
  fromPeerId: string;
  command: HostCommand;
  sentAt: number;
};

export type SyncHeartbeatMessage = PartyEnvelope & {
  type: "sync-heartbeat";
  fromPeerId: string;
  currentTime: number;
  paused: boolean;
  playbackRate: number;
  sentAt: number;
  sourceHint: string;
  sourceUrl?: string;
};

export type PartyMessage =
  | PresenceMessage
  | SyncRequestMessage
  | SyncSnapshotMessage
  | SyncActionMessage
  | MediaShareMessage
  | P2pFileAnnounceMessage
  | P2pFileRequestMessage
  | WebRtcOfferMessage
  | WebRtcAnswerMessage
  | WebRtcIceMessage
  | CallOfferMessage
  | CallAnswerMessage
  | CallIceMessage
  | CallEndMessage
  | ChatMessage
  | ReactionMessage
  | PollCreateMessage
  | PollVoteMessage
  | PermissionUpdateMessage
  | HostCommandMessage
  | SyncHeartbeatMessage;

type PartyStatus = {
  connected: boolean;
  label: string;
};

export type OpenPartyStreamParams = {
  serverUrl: string;
  roomId: string;
  peerId: string;
  peerName: string;
  sessionId: string;
  roomKey?: string;
  onMessage: (message: PartyMessage) => void;
  onStatus: (status: PartyStatus) => void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isPartyParticipant(value: unknown): value is PartyParticipant {
  if (!isRecord(value)) return false;
  return (
    isString(value.peerId) &&
    isString(value.name) &&
    isBoolean(value.isHost) &&
    isBoolean(value.canControlPlayback) &&
    isBoolean(value.canShareMedia)
  );
}

export function isPartyMessageType(value: unknown): value is PartyMessageType {
  return isString(value) && PARTY_MESSAGE_TYPES.has(value as PartyMessageType);
}

export function getPartyMessageGroup(
  type: PartyMessageType,
): PartyMessageGroup {
  if (PLAYBACK_MESSAGE_TYPES.has(type)) return "playback";
  if (MEDIA_TRANSFER_MESSAGE_TYPES.has(type)) return "mediaTransfer";
  if (VIDEO_CALL_MESSAGE_TYPES.has(type)) return "videoCall";
  if (SOCIAL_MESSAGE_TYPES.has(type)) return "social";
  if (ADMIN_MESSAGE_TYPES.has(type)) return "admin";
  return "presence";
}

export function isPartyMessage(value: unknown): value is PartyMessage {
  if (!isRecord(value)) return false;
  if (!isPartyMessageType(value.type) || !isString(value.roomId)) return false;

  switch (value.type) {
    case "presence":
      return (
        isFiniteNumber(value.peers) &&
        (value.hostPeerId === undefined || isString(value.hostPeerId)) &&
        (value.participants === undefined ||
          (Array.isArray(value.participants) &&
            value.participants.every(isPartyParticipant)))
      );
    case "sync-request":
      return isString(value.requesterPeerId);
    case "sync-snapshot":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isFiniteNumber(value.currentTime) &&
        isBoolean(value.paused) &&
        isFiniteNumber(value.playbackRate) &&
        isFiniteNumber(value.sentAt) &&
        isString(value.sourceHint) &&
        (value.sourceUrl === undefined || isString(value.sourceUrl))
      );
    case "sync-action":
      return (
        isString(value.fromPeerId) &&
        isString(value.action) &&
        SYNC_ACTIONS.has(value.action as SyncAction) &&
        isFiniteNumber(value.currentTime) &&
        isFiniteNumber(value.playbackRate) &&
        isFiniteNumber(value.sentAt) &&
        isString(value.sourceHint) &&
        (value.sourceUrl === undefined || isString(value.sourceUrl))
      );
    case "media-share":
      return (
        isString(value.fromPeerId) &&
        isString(value.sourceHint) &&
        isString(value.sourceUrl) &&
        isFiniteNumber(value.sentAt)
      );
    case "p2p-file-announce":
      return (
        isString(value.fromPeerId) &&
        isString(value.shareId) &&
        isString(value.sourceHint) &&
        isString(value.mimeType) &&
        isFiniteNumber(value.sizeBytes) &&
        isFiniteNumber(value.sentAt) &&
        (value.targetPeerId === undefined || isString(value.targetPeerId))
      );
    case "p2p-file-request":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isString(value.shareId) &&
        isFiniteNumber(value.sentAt)
      );
    case "webrtc-offer":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isString(value.shareId) &&
        isString(value.sdp) &&
        isString(value.sourceHint) &&
        isString(value.mimeType) &&
        isFiniteNumber(value.sizeBytes) &&
        isFiniteNumber(value.sentAt)
      );
    case "webrtc-answer":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isString(value.shareId) &&
        isString(value.sdp) &&
        isFiniteNumber(value.sentAt)
      );
    case "webrtc-ice":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isString(value.shareId) &&
        (value.candidate === null || isRecord(value.candidate)) &&
        isFiniteNumber(value.sentAt)
      );
    case "chat-message":
      return (
        isString(value.fromPeerId) &&
        isString(value.fromName) &&
        isString(value.text) &&
        isFiniteNumber(value.sentAt)
      );
    case "call-offer":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isString(value.sdp) &&
        isFiniteNumber(value.sentAt)
      );
    case "call-answer":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isString(value.sdp) &&
        isFiniteNumber(value.sentAt)
      );
    case "call-ice":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        (value.candidate === null || isRecord(value.candidate)) &&
        isFiniteNumber(value.sentAt)
      );
    case "call-end":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isFiniteNumber(value.sentAt)
      );
    case "reaction":
      return (
        isString(value.fromPeerId) &&
        isString(value.fromName) &&
        isString(value.emoji) &&
        isFiniteNumber(value.sentAt)
      );
    case "poll-create":
      return (
        isString(value.fromPeerId) &&
        isString(value.pollId) &&
        isString(value.question) &&
        isStringArray(value.options) &&
        isFiniteNumber(value.sentAt)
      );
    case "poll-vote":
      return (
        isString(value.fromPeerId) &&
        isString(value.pollId) &&
        isFiniteNumber(value.optionIndex) &&
        isFiniteNumber(value.sentAt)
      );
    case "permission-update":
      return (
        isString(value.fromPeerId) &&
        isString(value.targetPeerId) &&
        isFiniteNumber(value.sentAt) &&
        (value.canControlPlayback === undefined ||
          isBoolean(value.canControlPlayback)) &&
        (value.canShareMedia === undefined || isBoolean(value.canShareMedia))
      );
    case "host-command":
      return (
        isString(value.fromPeerId) &&
        isString(value.command) &&
        HOST_COMMANDS.has(value.command as HostCommand) &&
        isFiniteNumber(value.sentAt)
      );
    case "sync-heartbeat":
      return (
        isString(value.fromPeerId) &&
        isFiniteNumber(value.currentTime) &&
        isBoolean(value.paused) &&
        isFiniteNumber(value.playbackRate) &&
        isFiniteNumber(value.sentAt) &&
        isString(value.sourceHint) &&
        (value.sourceUrl === undefined || isString(value.sourceUrl))
      );
    default:
      return false;
  }
}

export function parsePartyMessage(value: unknown): PartyMessage | null {
  return isPartyMessage(value) ? value : null;
}

export function createPeerId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }

  return `peer-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function resolveServerOrigin(url: string): string {
  const normalized = normalizeServerUrl(url);
  if (!normalized) return "";

  if (/^https?:\/\//i.test(normalized)) {
    return normalized;
  }

  const path = normalized.startsWith("/") ? normalized : `/${normalized}`;
  if (typeof window !== "undefined") {
    return `${window.location.origin}${path}`;
  }

  return `http://localhost:3000${path}`;
}

type PartyAuthContext = {
  serverUrl: string;
  roomId: string;
  peerId: string;
  accessToken: string;
};

type JoinResponse = {
  ok: boolean;
  streamToken?: string;
  accessToken?: string;
  error?: string;
};

let activePartyAuthContext: PartyAuthContext | null = null;

function setActivePartyAuthContext(context: PartyAuthContext | null): void {
  activePartyAuthContext = context;
}

function getActivePartyToken(
  serverUrl: string,
  roomId: string,
  peerId?: string,
): string | null {
  const context = activePartyAuthContext;
  if (!context) return null;
  if (context.serverUrl !== resolveServerOrigin(serverUrl)) return null;
  if (context.roomId !== roomId) return null;
  if (peerId && context.peerId !== peerId) return null;
  return context.accessToken;
}

function toAbsoluteUrl(serverUrl: string, maybeRelativeUrl: string): URL | null {
  try {
    return new URL(maybeRelativeUrl);
  } catch {
    try {
      return new URL(maybeRelativeUrl, resolveServerOrigin(serverUrl));
    } catch {
      return null;
    }
  }
}

export function normalizeSharedSourceUrl(
  serverUrl: string,
  sourceUrl: string,
): string {
  const parsed = toAbsoluteUrl(serverUrl, sourceUrl);
  if (!parsed) return sourceUrl;

  const serverOrigin = resolveServerOrigin(serverUrl);
  if (!serverOrigin || parsed.origin !== new URL(serverOrigin).origin) {
    return parsed.toString();
  }

  if (!/\/media\/[^/]+$/i.test(parsed.pathname)) {
    return parsed.toString();
  }

  parsed.searchParams.delete("accessToken");
  return parsed.toString();
}

export function authorizeMediaSourceUrl(
  serverUrl: string,
  roomId: string,
  sourceUrl: string,
): string {
  const parsed = toAbsoluteUrl(serverUrl, sourceUrl);
  if (!parsed) return sourceUrl;

  const serverOrigin = resolveServerOrigin(serverUrl);
  if (!serverOrigin || parsed.origin !== new URL(serverOrigin).origin) {
    return parsed.toString();
  }

  if (!/\/media\/[^/]+$/i.test(parsed.pathname)) {
    return parsed.toString();
  }

  const accessToken = getActivePartyToken(serverUrl, roomId);
  if (!accessToken) {
    return parsed.toString();
  }

  parsed.searchParams.set("roomId", roomId);
  parsed.searchParams.set("accessToken", accessToken);
  return parsed.toString();
}

export async function openPartyStream(
  params: OpenPartyStreamParams,
): Promise<() => void> {
  const serverUrl = resolveServerOrigin(params.serverUrl);
  const joinResponse = await fetch(`${serverUrl}/join`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      roomId: params.roomId,
      peerId: params.peerId,
      name: params.peerName,
      roomKey: params.roomKey?.trim() || undefined,
      sessionId: params.sessionId,
    }),
  });

  let joinPayload: JoinResponse | null = null;
  try {
    joinPayload = (await joinResponse.json()) as JoinResponse;
  } catch {
    joinPayload = null;
  }

  if (
    !joinResponse.ok ||
    !joinPayload?.streamToken ||
    !joinPayload.accessToken
  ) {
    const errorLabel = joinPayload?.error || "join-failed";
    throw new Error(errorLabel);
  }

  setActivePartyAuthContext({
    serverUrl,
    roomId: params.roomId,
    peerId: params.peerId,
    accessToken: joinPayload.accessToken,
  });

  const streamUrl = new URL(`${serverUrl}/events`);
  streamUrl.searchParams.set("roomId", params.roomId);
  streamUrl.searchParams.set("peerId", params.peerId);
  streamUrl.searchParams.set("streamToken", joinPayload.streamToken);

  const source = new EventSource(streamUrl.toString());

  source.onopen = () => {
    params.onStatus({ connected: true, label: "Connected" });
  };

  source.onerror = () => {
    params.onStatus({ connected: false, label: "Reconnecting..." });
  };

  source.onmessage = (event) => {
    try {
      const parsed = parsePartyMessage(JSON.parse(event.data) as unknown);
      if (parsed) {
        params.onMessage(parsed);
      }
    } catch {
      // Ignore malformed payloads from a noisy network.
    }
  };

  return () => {
    source.close();
    const currentToken = getActivePartyToken(serverUrl, params.roomId, params.peerId);
    if (currentToken === joinPayload.accessToken) {
      setActivePartyAuthContext(null);
    }
    params.onStatus({ connected: false, label: "Disconnected" });
  };
}

export async function sendPartyMessage(
  serverUrl: string,
  message: PartyMessage,
): Promise<void> {
  const normalizedUrl = resolveServerOrigin(serverUrl);
  const senderPeerId =
    "fromPeerId" in message && typeof message.fromPeerId === "string"
      ? message.fromPeerId
      : undefined;
  const accessToken = getActivePartyToken(
    normalizedUrl,
    message.roomId,
    senderPeerId,
  );
  if (!accessToken) {
    throw new Error("missing-party-access-token");
  }

  const response = await fetch(`${normalizedUrl}/message`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-WatchParty-Token": accessToken,
    },
    body: JSON.stringify(message),
  });

  if (!response.ok) {
    throw new Error("message-send-failed");
  }
}

export async function uploadPartyMedia(
  serverUrl: string,
  roomId: string,
  file: File,
): Promise<{ sourceUrl: string; sourceHint: string }> {
  const normalizedUrl = resolveServerOrigin(serverUrl);
  const accessToken = getActivePartyToken(normalizedUrl, roomId);
  if (!accessToken) {
    throw new Error("missing-party-access-token");
  }
  const requestUrl = new URL(`${normalizedUrl}/upload`);
  requestUrl.searchParams.set("roomId", roomId);
  requestUrl.searchParams.set("name", file.name);

  const response = await fetch(requestUrl.toString(), {
    method: "POST",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "X-WatchParty-Token": accessToken,
    },
    body: file,
  });

  if (!response.ok) {
    throw new Error("upload-failed");
  }

  const parsed = (await response.json()) as {
    sourceUrl?: string;
    sourceHint?: string;
  };

  if (!parsed.sourceUrl || !parsed.sourceHint) {
    throw new Error("invalid-upload-response");
  }

  return { sourceUrl: parsed.sourceUrl, sourceHint: parsed.sourceHint };
}
