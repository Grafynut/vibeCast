import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024; // 5GB
const MEDIA_TTL_MS = 1000 * 60 * 60 * 6; // 6h
const CLEANUP_INTERVAL_MS = 1000 * 60 * 10; // 10m
const JOIN_TOKEN_TTL_MS = 1000 * 60 * 30; // 30m

const MEDIA_DIR = path.join(
  /*turbopackIgnore: true*/ process.cwd(),
  "watch-party",
  "uploads",
);

export type WatchPartyEnvelope = {
  type: string;
  roomId: string;
  fromPeerId?: string;
  [key: string]: unknown;
};

type RoomClient = {
  peerId: string;
  roomId: string;
  name: string;
  accessToken: string;
  send: (payload: WatchPartyEnvelope) => void;
  close?: () => void;
};

type JoinTicket = {
  peerId: string;
  name: string;
  accessToken: string;
  sessionId: string;
  expiresAt: number;
};

type MediaRecord = {
  roomId: string;
  fileName: string;
  mimeType: string;
  filePath: string;
  size: number;
  createdAt: number;
};

type ParticipantPermission = {
  canControlPlayback: boolean;
  canShareMedia: boolean;
};

type RoomState = {
  clients: Map<string, RoomClient>;
  hostPeerId: string;
  permissions: Map<string, ParticipantPermission>;
  roomKey: string | null;
  joinTickets: Map<string, JoinTicket>;
  accessTokens: Map<string, string>;
  peerSessions: Map<string, string>;
};

type WatchPartyState = {
  rooms: Map<string, RoomState>;
  mediaById: Map<string, MediaRecord>;
  cleanupTimerStarted: boolean;
};

declare global {
  var __watchPartyState: WatchPartyState | undefined;
}

function getState(): WatchPartyState {
  if (!globalThis.__watchPartyState) {
    globalThis.__watchPartyState = {
      rooms: new Map<string, RoomState>(),
      mediaById: new Map<string, MediaRecord>(),
      cleanupTimerStarted: false,
    };
  }

  return globalThis.__watchPartyState;
}

function getRoom(roomId: string): RoomState | undefined {
  return getState().rooms.get(roomId);
}

function createRoom(roomId: string, roomKey?: string | null): RoomState {
  const room: RoomState = {
    clients: new Map<string, RoomClient>(),
    hostPeerId: "",
    permissions: new Map<string, ParticipantPermission>(),
    roomKey: roomKey?.trim() || null,
    joinTickets: new Map<string, JoinTicket>(),
    accessTokens: new Map<string, string>(),
    peerSessions: new Map<string, string>(),
  };

  getState().rooms.set(roomId, room);
  return room;
}

function getOrCreateRoom(roomId: string, roomKey?: string | null): RoomState {
  const existing = getRoom(roomId);
  if (existing) {
    if (!existing.roomKey && roomKey?.trim()) {
      existing.roomKey = roomKey.trim();
    }
    return existing;
  }

  return createRoom(roomId, roomKey);
}

function createDefaultPermission(): ParticipantPermission {
  return {
    canControlPlayback: true,
    canShareMedia: true,
  };
}

export function sanitizeFileName(name: string | null): string {
  const normalized = (name || "shared-video.mp4").trim();
  return (
    normalized.replace(/[\\/:*?"<>|]/g, "_").slice(0, 160) || "shared-video.mp4"
  );
}

export function createMediaId(): string {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getMediaDirectory(): string {
  return MEDIA_DIR;
}

export async function ensureMediaDirectory(): Promise<void> {
  await fs.mkdir(MEDIA_DIR, { recursive: true });
}

export function peersInRoom(roomId: string): number {
  return getRoom(roomId)?.clients.size ?? 0;
}

export function isHost(roomId: string, peerId: string): boolean {
  const room = getRoom(roomId);
  return Boolean(room && room.hostPeerId === peerId);
}

export function canPeerControlPlayback(roomId: string, peerId: string): boolean {
  const room = getRoom(roomId);
  if (!room) return false;
  return room.permissions.get(peerId)?.canControlPlayback ?? false;
}

export function canPeerShareMedia(roomId: string, peerId: string): boolean {
  const room = getRoom(roomId);
  if (!room) return false;
  return room.permissions.get(peerId)?.canShareMedia ?? false;
}

export function validateRoomAccess(
  roomId: string,
  roomKey: string | null | undefined,
): { ok: boolean; error?: string } {
  const room = getRoom(roomId);
  if (!room) return { ok: true };

  if (!room.roomKey) return { ok: true };

  const provided = roomKey?.trim() ?? "";
  if (!provided || provided !== room.roomKey) {
    return { ok: false, error: "invalid-room-key" };
  }

  return { ok: true };
}

function createSecretToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

function cleanupExpiredJoinTickets(room: RoomState, now = Date.now()): void {
  for (const [streamToken, ticket] of room.joinTickets.entries()) {
    if (ticket.expiresAt > now) continue;
    room.joinTickets.delete(streamToken);
    room.accessTokens.delete(ticket.accessToken);
  }
}

export function createJoinTicket(params: {
  roomId: string;
  peerId: string;
  name: string;
  roomKey?: string | null;
  sessionId: string;
}): {
  ok: boolean;
  error?: string;
  streamToken?: string;
  accessToken?: string;
  name?: string;
} {
  const roomId = params.roomId.trim();
  const peerId = params.peerId.trim();
  const sessionId = params.sessionId.trim();

  if (!roomId || !peerId || !sessionId) {
    return { ok: false, error: "missing-join-fields" };
  }

  const access = validateRoomAccess(roomId, params.roomKey);
  if (!access.ok) {
    return { ok: false, error: access.error ?? "room-access-denied" };
  }

  const room = getOrCreateRoom(roomId, params.roomKey);
  cleanupExpiredJoinTickets(room);

  const activeSessionId = room.peerSessions.get(peerId);
  if (
    activeSessionId &&
    activeSessionId !== sessionId &&
    room.clients.has(peerId)
  ) {
    return { ok: false, error: "peer-id-in-use" };
  }

  room.peerSessions.set(peerId, sessionId);

  const accessToken = createSecretToken();
  const streamToken = createSecretToken();
  const normalizedName = params.name.trim() || "Guest";
  room.joinTickets.set(streamToken, {
    peerId,
    name: normalizedName,
    accessToken,
    sessionId,
    expiresAt: Date.now() + JOIN_TOKEN_TTL_MS,
  });
  room.accessTokens.set(accessToken, peerId);

  return {
    ok: true,
    streamToken,
    accessToken,
    name: normalizedName,
  };
}

export function resolveJoinTicket(
  roomId: string,
  peerId: string,
  streamToken: string,
): {
  ok: boolean;
  error?: string;
  name?: string;
  accessToken?: string;
} {
  const room = getRoom(roomId);
  if (!room) {
    return { ok: false, error: "room-not-found" };
  }

  cleanupExpiredJoinTickets(room);
  const ticket = room.joinTickets.get(streamToken);
  if (!ticket || ticket.peerId !== peerId) {
    return { ok: false, error: "invalid-join-token" };
  }

  const sessionId = room.peerSessions.get(peerId);
  if (!sessionId || sessionId !== ticket.sessionId) {
    return { ok: false, error: "invalid-session" };
  }

  return {
    ok: true,
    name: ticket.name,
    accessToken: ticket.accessToken,
  };
}

export function authenticateAccessToken(
  roomId: string,
  accessToken: string | null | undefined,
): { ok: boolean; error?: string; peerId?: string } {
  const token = accessToken?.trim() ?? "";
  if (!token) {
    return { ok: false, error: "missing-access-token" };
  }

  const room = getRoom(roomId);
  if (!room) {
    return { ok: false, error: "room-not-found" };
  }

  cleanupExpiredJoinTickets(room);
  const peerId = room.accessTokens.get(token);
  if (!peerId) {
    return { ok: false, error: "invalid-access-token" };
  }

  return { ok: true, peerId };
}

export function broadcast(
  roomId: string,
  payload: WatchPartyEnvelope,
  excludePeerId?: string | null,
): void {
  const room = getRoom(roomId);
  if (!room) return;

  for (const client of room.clients.values()) {
    if (excludePeerId && client.peerId === excludePeerId) continue;
    try {
      client.send(payload);
    } catch {
      // Ignore broken stream writes, cleanup happens on abort.
    }
  }
}

export function broadcastPresence(roomId: string): void {
  const room = getRoom(roomId);
  if (!room) return;

  const participants = Array.from(room.clients.values()).map((client) => {
    const permission = room.permissions.get(client.peerId) ?? createDefaultPermission();
    return {
      peerId: client.peerId,
      name: client.name,
      isHost: client.peerId === room.hostPeerId,
      canControlPlayback: permission.canControlPlayback,
      canShareMedia: permission.canShareMedia,
    };
  });

  broadcast(roomId, {
    type: "presence",
    roomId,
    peers: room.clients.size,
    hostPeerId: room.hostPeerId,
    participants,
  });
}

export function upsertClient(client: RoomClient, roomKey?: string): void {
  const room = getOrCreateRoom(client.roomId, roomKey);
  const existing = room.clients.get(client.peerId);
  if (existing && existing !== client) {
    try {
      existing.close?.();
    } catch {
      // Ignore close errors when replacing stale streams.
    }
  }

  room.clients.set(client.peerId, client);
  room.accessTokens.set(client.accessToken, client.peerId);
  if (!room.permissions.has(client.peerId)) {
    room.permissions.set(client.peerId, createDefaultPermission());
  }

  if (!room.hostPeerId) {
    room.hostPeerId = client.peerId;
  }
}

export function updateParticipantPermission(
  roomId: string,
  targetPeerId: string,
  changes: Partial<ParticipantPermission>,
): boolean {
  const room = getRoom(roomId);
  if (!room) return false;

  const current = room.permissions.get(targetPeerId) ?? createDefaultPermission();
  const next: ParticipantPermission = {
    canControlPlayback:
      typeof changes.canControlPlayback === "boolean"
        ? changes.canControlPlayback
        : current.canControlPlayback,
    canShareMedia:
      typeof changes.canShareMedia === "boolean"
        ? changes.canShareMedia
        : current.canShareMedia,
  };

  room.permissions.set(targetPeerId, next);
  return true;
}

export function removeClient(roomId: string, peerId: string): void {
  const state = getState();
  const room = state.rooms.get(roomId);
  if (!room) return;

  const client = room.clients.get(peerId);
  try {
    client?.close?.();
  } catch {
    // Ignore stream close errors.
  }

  room.clients.delete(peerId);
  room.permissions.delete(peerId);
  for (const [token, tokenPeerId] of room.accessTokens.entries()) {
    if (tokenPeerId === peerId) {
      room.accessTokens.delete(token);
    }
  }

  if (room.clients.size === 0) {
    state.rooms.delete(roomId);
    cleanupRoomMedia(roomId);
    return;
  }

  if (room.hostPeerId === peerId) {
    const nextHost = room.clients.keys().next().value;
    if (nextHost) {
      room.hostPeerId = nextHost;
      if (!room.permissions.has(nextHost)) {
        room.permissions.set(nextHost, createDefaultPermission());
      }
    }
  }
}

export function getStats(): { rooms: number; media: number } {
  const state = getState();
  return {
    rooms: state.rooms.size,
    media: state.mediaById.size,
  };
}

export function getMediaRecord(mediaId: string): MediaRecord | undefined {
  return getState().mediaById.get(mediaId);
}

export function setMediaRecord(mediaId: string, media: MediaRecord): void {
  getState().mediaById.set(mediaId, media);
}

export function deleteMediaRecord(mediaId: string): void {
  getState().mediaById.delete(mediaId);
}

export function mediaUrlFromRequest(request: Request, mediaId: string): string {
  const requestUrl = new URL(request.url);
  return `${requestUrl.origin}/api/watch-party/media/${mediaId}`;
}

function cleanupRoomMedia(roomId: string): void {
  const state = getState();
  for (const [mediaId, media] of state.mediaById.entries()) {
    if (media.roomId !== roomId) continue;

    state.mediaById.delete(mediaId);
    void fs.rm(media.filePath, { force: true }).catch(() => {
      // Ignore file deletion races.
    });
  }
}

export function cleanupExpiredMedia(): void {
  const state = getState();
  const now = Date.now();

  for (const [mediaId, media] of state.mediaById.entries()) {
    if (now - media.createdAt < MEDIA_TTL_MS) continue;

    state.mediaById.delete(mediaId);
    void fs.rm(media.filePath, { force: true }).catch(() => {
      // Ignore deletion races.
    });
  }

  for (const room of state.rooms.values()) {
    cleanupExpiredJoinTickets(room, now);
  }
}

export function startCleanupTimerIfNeeded(): void {
  const state = getState();
  if (state.cleanupTimerStarted) return;

  state.cleanupTimerStarted = true;
  const timer = setInterval(() => {
    cleanupExpiredMedia();
  }, CLEANUP_INTERVAL_MS);
  timer.unref?.();
}
