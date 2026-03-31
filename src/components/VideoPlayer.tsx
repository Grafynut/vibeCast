"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  authorizeMediaSourceUrl,
  createPeerId,
  normalizeSharedSourceUrl,
  openPartyStream,
  sendPartyMessage,
  type PartyParticipant,
  type PartyMessage,
  type SyncAction,
} from "../lib/watchPartyClient";

type SourceType = "hls" | "dash" | "native";
type LocalShareState = {
  shareId: string;
  file: File;
};

type IncomingTransferState = {
  shareId: string;
  fromPeerId: string;
  sourceHint: string;
  mimeType: string;
  sizeBytes: number;
  chunks: ArrayBuffer[];
  receivedBytes: number;
};

type ChatItem = {
  id: string;
  fromPeerId: string;
  fromName: string;
  text: string;
  sentAt: number;
};

type ReactionItem = {
  id: string;
  fromName: string;
  emoji: string;
  sentAt: number;
};

type PollState = {
  pollId: string;
  question: string;
  options: string[];
  votes: Record<string, number>;
  createdBy: string;
};

type CallTile = {
  peerId: string;
  stream: MediaStream;
};

type PartySection =
  | "room"
  | "participants"
  | "call"
  | "chat"
  | "reactions"
  | "poll";

const DRIFT_TOLERANCE_SECONDS = 0.75;
const CONTROLS_IDLE_HIDE_DELAY_MS = 2200;
const SMART_SYNC_DRIFT_THRESHOLD_SECONDS = 0.45;
const SYNC_HEARTBEAT_INTERVAL_MS = 3500;
const WEBRTC_CHUNK_BYTES = 64 * 1024;
const WEBRTC_BUFFERED_LIMIT_BYTES = 2 * 1024 * 1024;
const WEBRTC_BUFFERED_LOW_BYTES = 512 * 1024;
const MAX_P2P_RETRY = 2;
const TURN_URL = process.env.NEXT_PUBLIC_TURN_URL?.trim() || "";
const TURN_USERNAME = process.env.NEXT_PUBLIC_TURN_USERNAME?.trim() || "";
const TURN_CREDENTIAL = process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim() || "";
const WEBRTC_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    ...(TURN_URL
      ? [
          {
            urls: TURN_URL,
            username: TURN_USERNAME || undefined,
            credential: TURN_CREDENTIAL || undefined,
          },
        ]
      : []),
  ],
};
const DEFAULT_PARTY_SERVER_URL =
  process.env.NEXT_PUBLIC_PARTY_SERVER_URL ?? "/api/watch-party";

function createRoomId(): string {
  return `vcast-${Math.random().toString(36).slice(2, 8)}`;
}

function detectSourceType(source: string): SourceType {
  const normalized = source.split("?")[0].toLowerCase();

  if (normalized.endsWith(".m3u8")) return "hls";
  if (normalized.endsWith(".mpd")) return "dash";
  return "native";
}

function safePlay(video: HTMLVideoElement): void {
  void video.play().catch(() => {
    // Autoplay can fail before user gesture; controls remain available.
  });
}

function formatSourceType(type: SourceType): string {
  if (type === "hls") return "HLS";
  if (type === "dash") return "DASH";
  return "FILE/URL";
}

type IconProps = {
  className?: string;
};

function PlayIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 5.14v13.72c0 .73.79 1.19 1.43.82l10.65-6.86a.95.95 0 0 0 0-1.64L9.43 4.32A.95.95 0 0 0 8 5.14Z" />
    </svg>
  );
}

function PauseIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M7 4.5c-.55 0-1 .45-1 1v13c0 .55.45 1 1 1h3.2c.55 0 1-.45 1-1v-13c0-.55-.45-1-1-1H7Zm6.8 0c-.55 0-1 .45-1 1v13c0 .55.45 1 1 1H17c.55 0 1-.45 1-1v-13c0-.55-.45-1-1-1h-3.2Z" />
    </svg>
  );
}

function ReplayIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M9.8 9.2 6 12l3.8 2.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18.8 12a6.8 6.8 0 1 1-2-4.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ForwardIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="m14.2 9.2 3.8 2.8-3.8 2.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M5.2 12A6.8 6.8 0 1 0 7.2 7.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function VolumeHighIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M11 6.5 7.3 9.2H4.8v5.6h2.5L11 17.5V6.5Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M14.6 8.6a5 5 0 0 1 0 6.8M17.4 6a8.7 8.7 0 0 1 0 12"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function VolumeLowIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M11 6.5 7.3 9.2H4.8v5.6h2.5L11 17.5V6.5Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M14.6 8.6a5 5 0 0 1 0 6.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function VolumeMuteIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M11 6.5 7.3 9.2H4.8v5.6h2.5L11 17.5V6.5Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="m15.4 9.4 4.2 4.2m0-4.2-4.2 4.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PipIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3.8"
        y="6.3"
        width="16.4"
        height="11.4"
        rx="2.2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="12.8"
        y="11.2"
        width="5.4"
        height="4.1"
        rx="0.9"
        fill="currentColor"
      />
    </svg>
  );
}

function FullscreenIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M8 4.8H4.8V8M16 4.8h3.2V8M8 19.2H4.8V16M19.2 16v3.2H16"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CameraIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M9 7.2 10.1 5h3.8L15 7.2h3.2c1 0 1.8.8 1.8 1.8v7.2c0 1-.8 1.8-1.8 1.8H5.8c-1 0-1.8-.8-1.8-1.8V9c0-1 .8-1.8 1.8-1.8H9Z"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <circle cx="12" cy="12.6" r="3" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function FolderOpenIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M3.8 7.8c0-1.2 1-2.1 2.2-2.1h4l1.5 1.7h6.4c1.2 0 2.2 1 2.2 2.2v.4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M4 10.2h16.1l-1.8 7.6a2.2 2.2 0 0 1-2.1 1.7H6.3A2.2 2.2 0 0 1 4 17.3v-7.1Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrashIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M8 6.4h8m-6.3 0 .6-1.4h3.4l.6 1.4m-8.7 2h11.2l-.7 9.1a2 2 0 0 1-2 1.8H9.9a2 2 0 0 1-2-1.8l-.7-9.1Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M10.2 11v5.1m3.6-5.1v5.1"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function LinkLoadIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M8.8 13.8 7 15.6a3.1 3.1 0 0 1-4.4-4.4l2.9-2.9a3.1 3.1 0 0 1 4.4 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="m15.2 10.2 1.8-1.8a3.1 3.1 0 0 1 4.4 4.4l-2.9 2.9a3.1 3.1 0 0 1-4.4 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="m8.7 15.3 6.6-6.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function UserPlusIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle
        cx="10.2"
        cy="8.2"
        r="3"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M4.6 18.8a5.6 5.6 0 0 1 11.2 0M18.2 8.8v4.2M16.1 10.9h4.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function LeaveIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M9.4 5.5H6.3c-1 0-1.8.8-1.8 1.8v9.4c0 1 .8 1.8 1.8 1.8h3.1"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M13.2 8.2 17 12l-3.8 3.8M17 12H9.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CopyIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="9"
        y="8.5"
        width="10.2"
        height="10.2"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M5.6 14.6V7.2c0-1.1.9-2 2-2H15"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MoreIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <circle cx="6.8" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="17.2" cy="12" r="1.6" />
    </svg>
  );
}

function CaptionsIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3.8"
        y="6.2"
        width="16.4"
        height="11.6"
        rx="2.1"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M8.2 12h2.5m3.1 0h2.5m-8.1 2.7h7.3"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function KeyboardIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3.8"
        y="7.3"
        width="16.4"
        height="9.4"
        rx="1.8"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M7.2 10.9h.8m2.2 0h.8m2.2 0h.8m2.2 0h.8M7.2 13.5h9.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="m7 7 10 10M17 7 7 17"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function VideoCallIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3.8"
        y="7"
        width="11.6"
        height="10"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M15.4 10.4 20 8.4v7.2l-4.6-2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function VideoCallOffIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="3.8"
        y="7"
        width="11.6"
        height="10"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M15.4 10.4 20 8.4v7.2l-4.6-2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m5.2 5.2 13.6 13.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

type UtilityModalProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
};

function UtilityModal({ open, title, onClose, children }: UtilityModalProps) {
  if (!open) return null;

  return (
    <div
      className="utility-modal-backdrop fixed inset-0 z-[140] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="utility-modal-shell w-full max-w-3xl rounded-2xl p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="utility-modal-header flex items-center justify-between pb-3">
          <h3 className="utility-modal-title text-lg font-semibold text-white">{title}</h3>
          <button
            type="button"
            className="player-icon-button h-8 w-8"
            onClick={onClose}
            aria-label={`Close ${title}`}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}

type UtilityModalKey = "load-video" | "subtitle" | "keyboard";

function attachStreamToVideo(
  node: HTMLVideoElement | null,
  stream: MediaStream,
): void {
  if (!node) return;
  if (node.srcObject !== stream) {
    node.srcObject = stream;
  }
  void node.play().catch(() => {
    // Autoplay can be blocked on some browsers until a user gesture.
  });
}

export default function VideoPlayer() {
  const playerShellRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const hlsRef = useRef<{ destroy: () => void } | null>(null);
  const dashRef = useRef<{ reset: () => void } | null>(null);
  const sourceObjectUrlRef = useRef<string | null>(null);
  const singleTapTimeoutRef = useRef<number | null>(null);
  const overlayNoticeTimeoutRef = useRef<number | null>(null);
  const controlsHideTimeoutRef = useRef<number | null>(null);

  const partyCleanupRef = useRef<(() => void) | null>(null);
  const peerIdRef = useRef(createPeerId());
  const peerSessionIdRef = useRef(createPeerId());
  const joinedRoomRef = useRef<string | null>(null);
  const suppressSyncRef = useRef(false);
  const sourceHintRef = useRef("");
  const sharedSourceUrlRef = useRef("");
  const pendingLocalFileRef = useRef<File | null>(null);
  const activeLocalShareRef = useRef<LocalShareState | null>(null);
  const incomingTransferRef = useRef<IncomingTransferState | null>(null);
  const peerConnectionsRef = useRef(new Map<string, RTCPeerConnection>());
  const senderChannelsRef = useRef(new Map<string, RTCDataChannel>());
  const requestedShareIdsRef = useRef(new Set<string>());
  const pendingIceCandidatesRef = useRef(new Map<string, RTCIceCandidateInit[]>());
  const p2pRetryCountRef = useRef(new Map<string, number>());
  const transferProgressRef = useRef(new Map<string, { fileName: string; sentBytes: number; totalBytes: number }>());
  const callPeerConnectionsRef = useRef(new Map<string, RTCPeerConnection>());
  const pendingCallIceCandidatesRef = useRef(
    new Map<string, RTCIceCandidateInit[]>(),
  );
  const localCallStreamRef = useRef<MediaStream | null>(null);
  const heartbeatTimeoutRef = useRef<number | null>(null);

  const [fileName, setFileName] = useState("");
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [areControlsVisible, setAreControlsVisible] = useState(true);
  const [overlayNotice, setOverlayNotice] = useState("");
  const [playerNotice, setPlayerNotice] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);

  const [streamUrlInput, setStreamUrlInput] = useState("");
  const isSimpleMode = false;
  const [isMiniPlayerMode, setIsMiniPlayerMode] = useState(false);
  const [screenshots, setScreenshots] = useState<string[]>([]);
  const [subtitleFileName, setSubtitleFileName] = useState("");
  const [keyboardSeekSeconds, setKeyboardSeekSeconds] = useState(5);
  const [jumpSeekSeconds, setJumpSeekSeconds] = useState(10);
  const [activeUtilityModal, setActiveUtilityModal] =
    useState<UtilityModalKey | null>(null);
  const [isVideoCallActive, setIsVideoCallActive] = useState(false);
  const [isCallBusy, setIsCallBusy] = useState(false);
  const [localCallStream, setLocalCallStream] = useState<MediaStream | null>(null);
  const [remoteCallTiles, setRemoteCallTiles] = useState<CallTile[]>([]);
  const [callStatus, setCallStatus] = useState("Call idle");

  const [partyServerUrl] = useState(DEFAULT_PARTY_SERVER_URL);
  const [partyRoomId, setPartyRoomId] = useState(() => createRoomId());
  const [partyRoomKey, setPartyRoomKey] = useState("");
  const [partyName] = useState(
    () => `Guest-${Math.random().toString(36).slice(2, 6)}`,
  );
  const [partyConnected, setPartyConnected] = useState(false);
  const [partyStatus, setPartyStatus] = useState("Disconnected");
  const [partyPeers, setPartyPeers] = useState(0);
  const [joinedRoomId, setJoinedRoomId] = useState<string | null>(null);
  const [hostPeerId, setHostPeerId] = useState<string | null>(null);
  const [liveParticipants, setLiveParticipants] = useState<PartyParticipant[]>([]);
  const [canControlPlayback, setCanControlPlayback] = useState(true);
  const [canShareMedia, setCanShareMedia] = useState(true);
  const [chatMessages, setChatMessages] = useState<ChatItem[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [reactionFeed, setReactionFeed] = useState<ReactionItem[]>([]);
  const [activePoll, setActivePoll] = useState<PollState | null>(null);
  const [pollQuestionInput, setPollQuestionInput] = useState("");
  const [pollOptionsInput, setPollOptionsInput] = useState("Yes,No");
  const [activePartySection, setActivePartySection] =
    useState<PartySection>("room");
  const [transferProgress, setTransferProgress] = useState<
    { peerId: string; fileName: string; sentBytes: number; totalBytes: number }[]
  >([]);
  const hasMediaLoaded = Boolean(fileName);
  const isHost = Boolean(hostPeerId && hostPeerId === peerIdRef.current);

  const clearPlaybackEngines = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (dashRef.current) {
      dashRef.current.reset();
      dashRef.current = null;
    }
  }, []);

  const clearCurrentVideoSource = useCallback(
    (revokeObjectUrl: boolean) => {
      clearPlaybackEngines();

      if (revokeObjectUrl && sourceObjectUrlRef.current) {
        URL.revokeObjectURL(sourceObjectUrlRef.current);
        sourceObjectUrlRef.current = null;
      }

      const video = videoRef.current;
      if (!video) return;

      video.pause();
      video.removeAttribute("src");
      video.load();
      setDuration(0);
      setCurrentTime(0);
      setIsPlaying(false);
    },
    [clearPlaybackEngines],
  );

  const loadSource = useCallback(
    (sourceUrl: string, sourceHint: string, forcedType?: SourceType) => {
      const video = videoRef.current;
      if (!video) return;

      const sourceType =
        forcedType ?? detectSourceType(sourceHint || sourceUrl);

      clearPlaybackEngines();
      setPlayerNotice("");
      sourceHintRef.current = sourceHint;
      setFileName(sourceHint);

      if (sourceType === "hls") {
        void import("hls.js")
          .then(({ default: Hls }) => {
            if (Hls.isSupported()) {
              const hls = new Hls();
              hlsRef.current = hls;
              hls.loadSource(sourceUrl);
              hls.attachMedia(video);
              hls.on(Hls.Events.MANIFEST_PARSED, () => safePlay(video));
              hls.on(Hls.Events.ERROR, (_event, data) => {
                if (data.fatal) {
                  setPlayerNotice(
                    "HLS playback hit a fatal error. Try reloading the source.",
                  );
                }
              });
              return;
            }

            if (video.canPlayType("application/vnd.apple.mpegurl")) {
              video.src = sourceUrl;
              video.load();
              safePlay(video);
              return;
            }

            setPlayerNotice("HLS is not supported in this browser.");
          })
          .catch(() => {
            setPlayerNotice("HLS playback failed to initialize.");
          });
        return;
      }

      if (sourceType === "dash") {
        void import("dashjs")
          .then((dashjs) => {
            const dashPlayer = dashjs.MediaPlayer().create();
            dashRef.current = dashPlayer;
            dashPlayer.initialize(video, sourceUrl, true);
          })
          .catch(() => {
            setPlayerNotice("DASH playback failed to initialize.");
          });
        return;
      }

      video.src = sourceUrl;
      video.load();
      safePlay(video);
    },
    [clearPlaybackEngines],
  );

  const loadSharedSource = useCallback(
    (
      sourceUrl: string,
      sourceHint: string,
      snapshot?: {
        currentTime: number;
        paused: boolean;
        playbackRate: number;
      },
    ) => {
      clearCurrentVideoSource(true);
      const roomId = joinedRoomRef.current;
      const normalizedSourceUrl = normalizeSharedSourceUrl(
        partyServerUrl,
        sourceUrl,
      );
      const resolvedSourceUrl = roomId
        ? authorizeMediaSourceUrl(partyServerUrl, roomId, normalizedSourceUrl)
        : normalizedSourceUrl;

      sharedSourceUrlRef.current = normalizedSourceUrl;
      sourceHintRef.current = sourceHint;
      loadSource(resolvedSourceUrl, sourceHint);

      const video = videoRef.current;
      if (!video || !snapshot) return;

      video.addEventListener(
        "loadedmetadata",
        () => {
          const readyVideo = videoRef.current;
          if (!readyVideo) return;

          readyVideo.playbackRate = snapshot.playbackRate;
          setPlaybackRate(snapshot.playbackRate);
          readyVideo.currentTime = Math.max(0, snapshot.currentTime);
          setCurrentTime(Math.max(0, snapshot.currentTime));

          if (snapshot.paused) {
            readyVideo.pause();
          } else {
            safePlay(readyVideo);
          }
        },
        { once: true },
      );
    },
    [clearCurrentVideoSource, loadSource, partyServerUrl],
  );

  const showOverlayNotice = useCallback((label: string) => {
    setOverlayNotice(label);
    if (overlayNoticeTimeoutRef.current) {
      window.clearTimeout(overlayNoticeTimeoutRef.current);
    }
    overlayNoticeTimeoutRef.current = window.setTimeout(() => {
      setOverlayNotice("");
    }, 420);
  }, []);

  const clearControlsHideTimeout = useCallback(() => {
    if (controlsHideTimeoutRef.current) {
      window.clearTimeout(controlsHideTimeoutRef.current);
      controlsHideTimeoutRef.current = null;
    }
  }, []);

  const scheduleControlsHide = useCallback(() => {
    clearControlsHideTimeout();

    const video = videoRef.current;
    if (!video || video.paused || video.ended) return;

    controlsHideTimeoutRef.current = window.setTimeout(() => {
      setAreControlsVisible(false);
      controlsHideTimeoutRef.current = null;
    }, CONTROLS_IDLE_HIDE_DELAY_MS);
  }, [clearControlsHideTimeout]);

  const revealControls = useCallback(() => {
    setAreControlsVisible(true);
    scheduleControlsHide();
  }, [scheduleControlsHide]);

  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      safePlay(video);
      showOverlayNotice("Play");
      return;
    }

    video.pause();
    showOverlayNotice("Pause");
  }, [showOverlayNotice]);

  const handleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        showOverlayNotice("Exit Fullscreen");
        return;
      }

      const target = playerShellRef.current ?? videoRef.current;
      if (target?.requestFullscreen) {
        await target.requestFullscreen();
        showOverlayNotice("Fullscreen");
      }
    } catch {
      setPlayerNotice("Fullscreen is not available right now.");
    }
  }, [showOverlayNotice]);

  const closePeerConnection = useCallback((peerId: string) => {
    const existing = peerConnectionsRef.current.get(peerId);
    if (existing) {
      existing.onicecandidate = null;
      existing.ondatachannel = null;
      existing.onconnectionstatechange = null;
      try {
        existing.close();
      } catch {
        // Ignore close races.
      }
    }

    senderChannelsRef.current.delete(peerId);
    peerConnectionsRef.current.delete(peerId);
    pendingIceCandidatesRef.current.delete(peerId);
  }, []);

  const closeAllPeerConnections = useCallback(() => {
    for (const peerId of peerConnectionsRef.current.keys()) {
      closePeerConnection(peerId);
    }
    incomingTransferRef.current = null;
  }, [closePeerConnection]);

  const setRemoteCallStream = useCallback((peerId: string, stream: MediaStream) => {
    setRemoteCallTiles((current) => {
      const next = current.filter((tile) => tile.peerId !== peerId);
      next.push({ peerId, stream });
      return next;
    });
  }, []);

  const removeRemoteCallStream = useCallback((peerId: string) => {
    setRemoteCallTiles((current) =>
      current.filter((tile) => tile.peerId !== peerId),
    );
  }, []);

  const stopLocalCallStream = useCallback(() => {
    const stream = localCallStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
    localCallStreamRef.current = null;
    setLocalCallStream(null);
  }, []);

  const closeCallPeerConnection = useCallback(
    (peerId: string) => {
      const existing = callPeerConnectionsRef.current.get(peerId);
      if (existing) {
        existing.onicecandidate = null;
        existing.ontrack = null;
        existing.onconnectionstatechange = null;
        try {
          existing.close();
        } catch {
          // Ignore close races.
        }
      }

      callPeerConnectionsRef.current.delete(peerId);
      pendingCallIceCandidatesRef.current.delete(peerId);
      removeRemoteCallStream(peerId);
    },
    [removeRemoteCallStream],
  );

  const closeAllCallPeerConnections = useCallback(() => {
    for (const peerId of callPeerConnectionsRef.current.keys()) {
      closeCallPeerConnection(peerId);
    }
    setRemoteCallTiles([]);
  }, [closeCallPeerConnection]);

  const queueCallIceCandidate = useCallback(
    (peerId: string, candidate: RTCIceCandidateInit) => {
      const queued = pendingCallIceCandidatesRef.current.get(peerId) ?? [];
      queued.push(candidate);
      pendingCallIceCandidatesRef.current.set(peerId, queued);
    },
    [],
  );

  const flushPendingCallIceCandidates = useCallback(
    async (peerId: string) => {
      const connection = callPeerConnectionsRef.current.get(peerId);
      if (!connection || !connection.remoteDescription) return;

      const queued = pendingCallIceCandidatesRef.current.get(peerId);
      if (!queued || queued.length === 0) return;

      for (const candidate of queued) {
        try {
          await connection.addIceCandidate(candidate);
        } catch {
          // Ignore stale/invalid ICE candidates.
        }
      }

      pendingCallIceCandidatesRef.current.delete(peerId);
    },
    [],
  );

  const ensureLocalCallStream = useCallback(async (): Promise<MediaStream> => {
    if (localCallStreamRef.current) return localCallStreamRef.current;

    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.getUserMedia) {
      throw new Error("camera-not-supported");
    }

    const constraintsList: MediaStreamConstraints[] = [
      { video: true, audio: true },
      { video: true, audio: false },
      { video: { facingMode: "user" }, audio: false },
    ];

    let stream: MediaStream | null = null;
    for (const constraints of constraintsList) {
      try {
        stream = await mediaDevices.getUserMedia(constraints);
        break;
      } catch {
        // Try fallback constraints.
      }
    }

    if (!stream) {
      throw new Error("media-permission-denied");
    }

    localCallStreamRef.current = stream;
    setLocalCallStream(stream);
    setIsVideoCallActive(true);
    return stream;
  }, []);

  const createCallConnection = useCallback(
    (targetPeerId: string): RTCPeerConnection | null => {
      const roomId = joinedRoomRef.current;
      if (!roomId) return null;

      const peerConnection = new RTCPeerConnection(WEBRTC_ICE_CONFIG);
      callPeerConnectionsRef.current.set(targetPeerId, peerConnection);

      peerConnection.onicecandidate = (event) => {
        if (!event.candidate) return;

        const activeRoom = joinedRoomRef.current;
        if (!activeRoom) return;

        const payload: PartyMessage = {
          type: "call-ice",
          roomId: activeRoom,
          fromPeerId: peerIdRef.current,
          targetPeerId,
          candidate: event.candidate.toJSON(),
          sentAt: Date.now(),
        };

        void sendPartyMessage(partyServerUrl, payload).catch(() => {
          setCallStatus("Video call signaling issue");
        });
      };

      peerConnection.ontrack = (event) => {
        const remoteStream = event.streams[0];
        if (remoteStream) {
          for (const track of remoteStream.getTracks()) {
            track.onended = () => {
              removeRemoteCallStream(targetPeerId);
            };
          }
          setRemoteCallStream(targetPeerId, remoteStream);
          return;
        }
        const fallbackStream = new MediaStream([event.track]);
        event.track.onended = () => {
          removeRemoteCallStream(targetPeerId);
        };
        setRemoteCallStream(targetPeerId, fallbackStream);
      };

      peerConnection.onconnectionstatechange = () => {
        const state = peerConnection.connectionState;
        if (state === "disconnected") {
          setCallStatus("Video call reconnecting...");
          return;
        }

        if (state === "failed" || state === "closed") {
          closeCallPeerConnection(targetPeerId);
        }
      };

      return peerConnection;
    },
    [
      closeCallPeerConnection,
      partyServerUrl,
      removeRemoteCallStream,
      setRemoteCallStream,
    ],
  );

  const notifyCallEnded = useCallback(
    (targetPeerId: string) => {
      const roomId = joinedRoomRef.current;
      if (!roomId) return;

      const payload: PartyMessage = {
        type: "call-end",
        roomId,
        fromPeerId: peerIdRef.current,
        targetPeerId,
        sentAt: Date.now(),
      };

      void sendPartyMessage(partyServerUrl, payload).catch(() => {
        // Keep silent; call teardown should continue even if notify fails.
      });
    },
    [partyServerUrl],
  );

  const leaveParty = useCallback(() => {
    if (partyCleanupRef.current) {
      partyCleanupRef.current();
      partyCleanupRef.current = null;
    }

    for (const peerId of callPeerConnectionsRef.current.keys()) {
      notifyCallEnded(peerId);
    }
    closeAllCallPeerConnections();
    stopLocalCallStream();
    setIsVideoCallActive(false);
    setCallStatus("Call idle");

    closeAllPeerConnections();
    requestedShareIdsRef.current.clear();
    p2pRetryCountRef.current.clear();
    transferProgressRef.current.clear();
    setTransferProgress([]);
    joinedRoomRef.current = null;
    setJoinedRoomId(null);
    setPartyConnected(false);
    setPartyPeers(0);
    setHostPeerId(null);
    setLiveParticipants([]);
    setCanControlPlayback(true);
    setCanShareMedia(true);
    setChatMessages([]);
    setReactionFeed([]);
    setActivePoll(null);
    setPartyStatus("Disconnected");
  }, [
    closeAllCallPeerConnections,
    closeAllPeerConnections,
    notifyCallEnded,
    stopLocalCallStream,
  ]);

  const queueIceCandidate = useCallback(
    (peerId: string, candidate: RTCIceCandidateInit) => {
      const queued = pendingIceCandidatesRef.current.get(peerId) ?? [];
      queued.push(candidate);
      pendingIceCandidatesRef.current.set(peerId, queued);
    },
    [],
  );

  const flushPendingIceCandidates = useCallback(async (peerId: string) => {
    const connection = peerConnectionsRef.current.get(peerId);
    if (!connection || !connection.remoteDescription) return;

    const queued = pendingIceCandidatesRef.current.get(peerId);
    if (!queued || queued.length === 0) return;

    for (const candidate of queued) {
      try {
        await connection.addIceCandidate(candidate);
      } catch {
        // Ignore stale/invalid ICE candidates.
      }
    }

    pendingIceCandidatesRef.current.delete(peerId);
  }, []);

  const refreshTransferProgress = useCallback(() => {
    setTransferProgress(
      Array.from(transferProgressRef.current.entries()).map(([peerId, progress]) => ({
        peerId,
        ...progress,
      })),
    );
  }, []);

  const sendLocalFileThroughChannel = useCallback(
    async (channel: RTCDataChannel, share: LocalShareState, targetPeerId: string) => {
      const file = share.file;
      transferProgressRef.current.set(targetPeerId, {
        fileName: file.name,
        sentBytes: 0,
        totalBytes: file.size,
      });
      refreshTransferProgress();

      channel.send(
        JSON.stringify({
          type: "meta",
          shareId: share.shareId,
          sourceHint: file.name,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
        }),
      );

      const streamReader = file.stream().getReader();
      try {
        while (true) {
          const { done, value } = await streamReader.read();
          if (done) break;

          if (channel.readyState !== "open") {
            throw new Error("channel-closed");
          }

          const chunk = value;
          for (let offset = 0; offset < chunk.byteLength; offset += WEBRTC_CHUNK_BYTES) {
            const slice = chunk.subarray(offset, offset + WEBRTC_CHUNK_BYTES);
            while (
              channel.readyState === "open" &&
              channel.bufferedAmount > WEBRTC_BUFFERED_LIMIT_BYTES
            ) {
              await new Promise<void>((resolve) => {
                window.setTimeout(resolve, 16);
              });
            }

            if (channel.readyState !== "open") {
              throw new Error("channel-closed");
            }

            channel.send(slice);
            const progress = transferProgressRef.current.get(targetPeerId);
            if (progress) {
              progress.sentBytes = Math.min(
                progress.totalBytes,
                progress.sentBytes + slice.byteLength,
              );
              transferProgressRef.current.set(targetPeerId, progress);
              refreshTransferProgress();
            }
          }
        }
      } finally {
        streamReader.releaseLock();
      }

      if (channel.readyState === "open") {
        channel.send(JSON.stringify({ type: "end", shareId: share.shareId }));
      }

      transferProgressRef.current.delete(targetPeerId);
      refreshTransferProgress();
    },
    [refreshTransferProgress],
  );

  const sendLocalFileToPeer = useCallback(
    async (targetPeerId: string, shareId: string) => {
      const roomId = joinedRoomRef.current;
      const share = activeLocalShareRef.current;
      if (!roomId || !share || share.shareId !== shareId) return;

      closePeerConnection(targetPeerId);
      const peerConnection = new RTCPeerConnection(WEBRTC_ICE_CONFIG);
      peerConnectionsRef.current.set(targetPeerId, peerConnection);

      peerConnection.onicecandidate = (event) => {
        if (!event.candidate) return;

        const payload: PartyMessage = {
          type: "webrtc-ice",
          roomId,
          fromPeerId: peerIdRef.current,
          targetPeerId,
          shareId,
          candidate: event.candidate.toJSON(),
          sentAt: Date.now(),
        };

        void sendPartyMessage(partyServerUrl, payload).catch(() => {
          setPartyStatus("P2P signal failed");
        });
      };

      peerConnection.onconnectionstatechange = () => {
        const state = peerConnection.connectionState;
        if (state === "failed" || state === "closed" || state === "disconnected") {
          closePeerConnection(targetPeerId);
        }
      };

      const channel = peerConnection.createDataChannel("webvlc-file", {
        ordered: true,
      });
      channel.binaryType = "arraybuffer";
      channel.bufferedAmountLowThreshold = WEBRTC_BUFFERED_LOW_BYTES;
      senderChannelsRef.current.set(targetPeerId, channel);

      channel.onopen = () => {
        p2pRetryCountRef.current.set(shareId, 0);
        setPartyStatus(`Sharing ${share.file.name} with peer...`);
        void sendLocalFileThroughChannel(channel, share, targetPeerId)
          .then(() => {
            setPartyStatus(`Shared ${share.file.name}`);
          })
          .catch(() => {
            setPartyStatus("P2P file transfer interrupted");
          });
      };

      channel.onclose = () => {
        senderChannelsRef.current.delete(targetPeerId);
        transferProgressRef.current.delete(targetPeerId);
        refreshTransferProgress();
      };

      channel.onerror = () => {
        setPartyStatus("P2P data channel error");
      };

      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      if (!peerConnection.localDescription?.sdp) {
        throw new Error("offer-create-failed");
      }

      const payload: PartyMessage = {
        type: "webrtc-offer",
        roomId,
        fromPeerId: peerIdRef.current,
        targetPeerId,
        shareId,
        sdp: peerConnection.localDescription.sdp,
        sourceHint: share.file.name,
        mimeType: share.file.type || "application/octet-stream",
        sizeBytes: share.file.size,
        sentAt: Date.now(),
      };

      await sendPartyMessage(partyServerUrl, payload);
    },
    [
      closePeerConnection,
      partyServerUrl,
      refreshTransferProgress,
      sendLocalFileThroughChannel,
    ],
  );

  const announceLocalFileShare = useCallback(
    async (targetPeerId?: string) => {
      const roomId = joinedRoomRef.current;
      const share = activeLocalShareRef.current;
      if (!roomId || !share || !partyConnected) return;

      const payload: PartyMessage = {
        type: "p2p-file-announce",
        roomId,
        fromPeerId: peerIdRef.current,
        shareId: share.shareId,
        sourceHint: share.file.name,
        mimeType: share.file.type || "application/octet-stream",
        sizeBytes: share.file.size,
        sentAt: Date.now(),
        targetPeerId,
      };

      try {
        await sendPartyMessage(partyServerUrl, payload);
        if (!targetPeerId) {
          setPartyStatus("Room notified: P2P file available");
        }
      } catch {
        setPartyStatus("P2P announce failed");
      }
    },
    [partyConnected, partyServerUrl],
  );

  const sendSnapshotToPeer = useCallback(
    (targetPeerId: string) => {
      const video = videoRef.current;
      const roomId = joinedRoomRef.current;
      if (!video || !roomId) return;

      const payload: PartyMessage = {
        type: "sync-snapshot",
        roomId,
        fromPeerId: peerIdRef.current,
        targetPeerId,
        currentTime: video.currentTime,
        paused: video.paused,
        playbackRate: video.playbackRate,
        sentAt: Date.now(),
        sourceHint: sourceHintRef.current,
        sourceUrl: sharedSourceUrlRef.current || undefined,
      };

      void sendPartyMessage(partyServerUrl, payload).catch(() => {
        setPartyStatus("Sync message failed");
      });
    },
    [partyServerUrl],
  );

  const applyRemoteAction = useCallback(
    (message: Extract<PartyMessage, { type: "sync-action" }>) => {
      const video = videoRef.current;
      if (!video) return;

      suppressSyncRef.current = true;

      const networkLatency = Math.max(0, (Date.now() - message.sentAt) / 1000);
      const targetTime =
        message.action === "play"
          ? Math.max(0, message.currentTime + networkLatency)
          : Math.max(0, message.currentTime);

      if (Math.abs(video.currentTime - targetTime) > DRIFT_TOLERANCE_SECONDS) {
        video.currentTime = targetTime;
        setCurrentTime(targetTime);
      }

      if (message.action === "rate") {
        video.playbackRate = message.playbackRate;
        setPlaybackRate(message.playbackRate);
      }

      if (message.action === "play") {
        safePlay(video);
      }

      if (message.action === "pause") {
        video.pause();
      }

      if (message.action === "seek") {
        video.currentTime = targetTime;
        setCurrentTime(targetTime);
      }

      setTimeout(() => {
        suppressSyncRef.current = false;
      }, 160);
    },
    [],
  );

  const applyRemoteSnapshot = useCallback(
    (message: Extract<PartyMessage, { type: "sync-snapshot" }>) => {
      const video = videoRef.current;
      if (!video) return;

      const synchronizeState = (targetVideo: HTMLVideoElement) => {
        const targetTime = Math.max(0, message.currentTime);
        if (
          Math.abs(targetVideo.currentTime - targetTime) >
          DRIFT_TOLERANCE_SECONDS
        ) {
          targetVideo.currentTime = targetTime;
          setCurrentTime(targetTime);
        }

        targetVideo.playbackRate = message.playbackRate;
        setPlaybackRate(message.playbackRate);

        if (message.paused) {
          targetVideo.pause();
        } else {
          safePlay(targetVideo);
        }
      };

      suppressSyncRef.current = true;

      if (message.sourceUrl && message.sourceUrl !== sharedSourceUrlRef.current) {
        loadSharedSource(
          message.sourceUrl,
          message.sourceHint || message.sourceUrl,
          {
            currentTime: message.currentTime,
            paused: message.paused,
            playbackRate: message.playbackRate,
          },
        );
      } else {
        synchronizeState(video);
      }

      setTimeout(() => {
        suppressSyncRef.current = false;
      }, 160);
    },
    [loadSharedSource],
  );

  const appendIncomingChunk = useCallback(
    async (chunkPayload: ArrayBuffer | Blob) => {
      const incoming = incomingTransferRef.current;
      if (!incoming) return;

      const chunkBuffer =
        chunkPayload instanceof Blob
          ? new Uint8Array(await chunkPayload.arrayBuffer())
          : new Uint8Array(chunkPayload);

      const stableChunk = new Uint8Array(chunkBuffer.byteLength);
      stableChunk.set(chunkBuffer);
      incoming.chunks.push(stableChunk.buffer);
      incoming.receivedBytes += chunkBuffer.byteLength;

      const percent = incoming.sizeBytes
        ? Math.min(100, Math.round((incoming.receivedBytes / incoming.sizeBytes) * 100))
        : 0;
      setPartyStatus(`Receiving ${incoming.sourceHint} (${percent}%)`);
    },
    [],
  );

  const finishIncomingTransfer = useCallback(() => {
    const incoming = incomingTransferRef.current;
    if (!incoming) return;

    const blob = new Blob(incoming.chunks, {
      type: incoming.mimeType || "application/octet-stream",
    });

    clearCurrentVideoSource(true);
    pendingLocalFileRef.current = null;
    activeLocalShareRef.current = null;
    sharedSourceUrlRef.current = "";

    const objectUrl = URL.createObjectURL(blob);
    sourceObjectUrlRef.current = objectUrl;
    sourceHintRef.current = incoming.sourceHint;
    loadSource(objectUrl, incoming.sourceHint, detectSourceType(incoming.sourceHint));

    requestedShareIdsRef.current.add(incoming.shareId);
    incomingTransferRef.current = null;
    setPlayerNotice(`Loaded room video (P2P): ${incoming.sourceHint}`);
    setPartyStatus("P2P file received");
  }, [clearCurrentVideoSource, loadSource]);

  const configureReceiverChannel = useCallback(
    (fromPeerId: string, channel: RTCDataChannel) => {
      channel.binaryType = "arraybuffer";

      channel.onmessage = (event) => {
        const payload = event.data as string | ArrayBuffer | Blob;

        if (typeof payload === "string") {
          try {
            const parsed = JSON.parse(payload) as
              | {
                  type: "meta";
                  shareId: string;
                  sourceHint: string;
                  mimeType: string;
                  sizeBytes: number;
                }
              | { type: "end"; shareId: string };

            if (parsed.type === "meta") {
              p2pRetryCountRef.current.set(parsed.shareId, 0);
              incomingTransferRef.current = {
                shareId: parsed.shareId,
                fromPeerId,
                sourceHint: parsed.sourceHint,
                mimeType: parsed.mimeType,
                sizeBytes: parsed.sizeBytes,
                chunks: [],
                receivedBytes: 0,
              };
              setPartyStatus(`Receiving ${parsed.sourceHint} (P2P)...`);
              return;
            }

            if (parsed.type === "end") {
              finishIncomingTransfer();
            }
          } catch {
            // Ignore non-JSON control frames.
          }
          return;
        }

        void appendIncomingChunk(payload);
      };

      channel.onerror = () => {
        setPartyStatus("P2P receive channel error");
      };

      channel.onclose = () => {
        const incoming = incomingTransferRef.current;
        if (!incoming || incoming.fromPeerId !== fromPeerId) return;

        const transferComplete = incoming.receivedBytes >= incoming.sizeBytes;
        if (transferComplete) return;

        const retries = p2pRetryCountRef.current.get(incoming.shareId) ?? 0;
        if (retries >= MAX_P2P_RETRY) {
          setPartyStatus("P2P transfer failed after retries");
          incomingTransferRef.current = null;
          return;
        }

        p2pRetryCountRef.current.set(incoming.shareId, retries + 1);

        const roomId = joinedRoomRef.current;
        if (!roomId) return;

        const payload: PartyMessage = {
          type: "p2p-file-request",
          roomId,
          fromPeerId: peerIdRef.current,
          targetPeerId: fromPeerId,
          shareId: incoming.shareId,
          sentAt: Date.now(),
        };

        void sendPartyMessage(partyServerUrl, payload).catch(() => {
          setPartyStatus("P2P retry request failed");
        });
      };
    },
    [appendIncomingChunk, finishIncomingTransfer, partyServerUrl],
  );

  const handleWebRtcOffer = useCallback(
    async (message: Extract<PartyMessage, { type: "webrtc-offer" }>) => {
      if (message.targetPeerId !== peerIdRef.current) return;

      closePeerConnection(message.fromPeerId);
      const peerConnection = new RTCPeerConnection(WEBRTC_ICE_CONFIG);
      peerConnectionsRef.current.set(message.fromPeerId, peerConnection);

      peerConnection.onicecandidate = (event) => {
        if (!event.candidate) return;

        const roomId = joinedRoomRef.current;
        if (!roomId) return;

        const payload: PartyMessage = {
          type: "webrtc-ice",
          roomId,
          fromPeerId: peerIdRef.current,
          targetPeerId: message.fromPeerId,
          shareId: message.shareId,
          candidate: event.candidate.toJSON(),
          sentAt: Date.now(),
        };

        void sendPartyMessage(partyServerUrl, payload).catch(() => {
          setPartyStatus("P2P signal failed");
        });
      };

      peerConnection.onconnectionstatechange = () => {
        const state = peerConnection.connectionState;
        if (state === "failed" || state === "closed" || state === "disconnected") {
          closePeerConnection(message.fromPeerId);
        }
      };

      peerConnection.ondatachannel = (event) => {
        configureReceiverChannel(message.fromPeerId, event.channel);
      };

      await peerConnection.setRemoteDescription({
        type: "offer",
        sdp: message.sdp,
      });
      await flushPendingIceCandidates(message.fromPeerId);

      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);

      if (!peerConnection.localDescription?.sdp) return;

      const roomId = joinedRoomRef.current;
      if (!roomId) return;

      const payload: PartyMessage = {
        type: "webrtc-answer",
        roomId,
        fromPeerId: peerIdRef.current,
        targetPeerId: message.fromPeerId,
        shareId: message.shareId,
        sdp: peerConnection.localDescription.sdp,
        sentAt: Date.now(),
      };

      await sendPartyMessage(partyServerUrl, payload);
    },
    [
      closePeerConnection,
      configureReceiverChannel,
      flushPendingIceCandidates,
      partyServerUrl,
    ],
  );

  const handleWebRtcAnswer = useCallback(
    async (message: Extract<PartyMessage, { type: "webrtc-answer" }>) => {
      if (message.targetPeerId !== peerIdRef.current) return;

      const peerConnection = peerConnectionsRef.current.get(message.fromPeerId);
      if (!peerConnection) return;

      await peerConnection.setRemoteDescription({
        type: "answer",
        sdp: message.sdp,
      });
      await flushPendingIceCandidates(message.fromPeerId);
    },
    [flushPendingIceCandidates],
  );

  const handleWebRtcIce = useCallback(
    async (message: Extract<PartyMessage, { type: "webrtc-ice" }>) => {
      if (message.targetPeerId !== peerIdRef.current || !message.candidate) return;

      const peerConnection = peerConnectionsRef.current.get(message.fromPeerId);
      if (!peerConnection || !peerConnection.remoteDescription) {
        queueIceCandidate(message.fromPeerId, message.candidate);
        return;
      }

      try {
        await peerConnection.addIceCandidate(message.candidate);
      } catch {
        queueIceCandidate(message.fromPeerId, message.candidate);
      }
    },
    [queueIceCandidate],
  );

  const startVideoCallWithPeer = useCallback(
    async (targetPeerId: string) => {
      if (targetPeerId === peerIdRef.current) return;

      const roomId = joinedRoomRef.current;
      if (!roomId) return;

      const stream = await ensureLocalCallStream();
      closeCallPeerConnection(targetPeerId);
      const peerConnection = createCallConnection(targetPeerId);
      if (!peerConnection) return;

      for (const track of stream.getTracks()) {
        peerConnection.addTrack(track, stream);
      }

      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      if (!peerConnection.localDescription?.sdp) {
        throw new Error("call-offer-failed");
      }

      const payload: PartyMessage = {
        type: "call-offer",
        roomId,
        fromPeerId: peerIdRef.current,
        targetPeerId,
        sdp: peerConnection.localDescription.sdp,
        sentAt: Date.now(),
      };

      await sendPartyMessage(partyServerUrl, payload);
    },
    [
      closeCallPeerConnection,
      createCallConnection,
      ensureLocalCallStream,
      partyServerUrl,
    ],
  );

  const handleIncomingCallOffer = useCallback(
    async (message: Extract<PartyMessage, { type: "call-offer" }>) => {
      if (message.targetPeerId !== peerIdRef.current) return;

      const stream = await ensureLocalCallStream();
      closeCallPeerConnection(message.fromPeerId);
      const peerConnection = createCallConnection(message.fromPeerId);
      if (!peerConnection) return;

      for (const track of stream.getTracks()) {
        peerConnection.addTrack(track, stream);
      }

      await peerConnection.setRemoteDescription({
        type: "offer",
        sdp: message.sdp,
      });
      await flushPendingCallIceCandidates(message.fromPeerId);

      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);
      if (!peerConnection.localDescription?.sdp) return;

      const roomId = joinedRoomRef.current;
      if (!roomId) return;

      const payload: PartyMessage = {
        type: "call-answer",
        roomId,
        fromPeerId: peerIdRef.current,
        targetPeerId: message.fromPeerId,
        sdp: peerConnection.localDescription.sdp,
        sentAt: Date.now(),
      };

      await sendPartyMessage(partyServerUrl, payload);
      setCallStatus("Video call connected");
      setIsVideoCallActive(true);
    },
    [
      closeCallPeerConnection,
      createCallConnection,
      ensureLocalCallStream,
      flushPendingCallIceCandidates,
      partyServerUrl,
    ],
  );

  const handleIncomingCallAnswer = useCallback(
    async (message: Extract<PartyMessage, { type: "call-answer" }>) => {
      if (message.targetPeerId !== peerIdRef.current) return;

      const peerConnection = callPeerConnectionsRef.current.get(message.fromPeerId);
      if (!peerConnection) return;

      await peerConnection.setRemoteDescription({
        type: "answer",
        sdp: message.sdp,
      });
      await flushPendingCallIceCandidates(message.fromPeerId);
      setCallStatus("Video call connected");
      setIsVideoCallActive(true);
    },
    [flushPendingCallIceCandidates],
  );

  const handleIncomingCallIce = useCallback(
    async (message: Extract<PartyMessage, { type: "call-ice" }>) => {
      if (message.targetPeerId !== peerIdRef.current || !message.candidate) return;

      const peerConnection = callPeerConnectionsRef.current.get(message.fromPeerId);
      if (!peerConnection || !peerConnection.remoteDescription) {
        queueCallIceCandidate(message.fromPeerId, message.candidate);
        return;
      }

      try {
        await peerConnection.addIceCandidate(message.candidate);
      } catch {
        queueCallIceCandidate(message.fromPeerId, message.candidate);
      }
    },
    [queueCallIceCandidate],
  );

  const handlePartyMessage = useCallback(
    (message: PartyMessage) => {
      const activeRoom = joinedRoomRef.current;
      if (!activeRoom || message.roomId !== activeRoom) return;

      if (message.type === "presence") {
        setPartyPeers(message.peers);
        if (Array.isArray(message.participants)) {
          setLiveParticipants(message.participants);
          const hostId =
            message.hostPeerId ??
            message.participants.find((participant) => participant.isHost)?.peerId ??
            null;
          setHostPeerId(hostId);

          const me = message.participants.find(
            (participant) => participant.peerId === peerIdRef.current,
          );
          if (me) {
            setCanControlPlayback(me.canControlPlayback);
            setCanShareMedia(me.canShareMedia);
          }
        }
        return;
      }

      if (message.type === "sync-request") {
        if (message.requesterPeerId !== peerIdRef.current) {
          sendSnapshotToPeer(message.requesterPeerId);
          if (activeLocalShareRef.current) {
            void announceLocalFileShare(message.requesterPeerId);
          }
        }
        return;
      }

      if (message.type === "sync-snapshot") {
        if (
          message.targetPeerId === peerIdRef.current &&
          message.fromPeerId !== peerIdRef.current
        ) {
          applyRemoteSnapshot(message);
        }
        return;
      }

      if (
        message.type === "sync-heartbeat" &&
        message.fromPeerId !== peerIdRef.current
      ) {
        const video = videoRef.current;
        if (!video) return;

        suppressSyncRef.current = true;

        if (message.sourceUrl && message.sourceUrl !== sharedSourceUrlRef.current) {
          loadSharedSource(message.sourceUrl, message.sourceHint || message.sourceUrl, {
            currentTime: message.currentTime,
            paused: message.paused,
            playbackRate: message.playbackRate,
          });
        }

        const networkLatency = Math.max(0, (Date.now() - message.sentAt) / 1000);
        const targetTime = message.paused
          ? Math.max(0, message.currentTime)
          : Math.max(0, message.currentTime + networkLatency);

        if (
          Math.abs(video.currentTime - targetTime) >
          SMART_SYNC_DRIFT_THRESHOLD_SECONDS
        ) {
          video.currentTime = targetTime;
          setCurrentTime(targetTime);
        }

        video.playbackRate = message.playbackRate;
        setPlaybackRate(message.playbackRate);

        if (message.paused) {
          video.pause();
        } else {
          safePlay(video);
        }

        setTimeout(() => {
          suppressSyncRef.current = false;
        }, 120);
        return;
      }

      if (
        message.type === "chat-message" &&
        message.fromPeerId !== peerIdRef.current
      ) {
        const chatItem: ChatItem = {
          id: `${message.sentAt}-${message.fromPeerId}`,
          fromPeerId: message.fromPeerId,
          fromName: message.fromName,
          text: message.text,
          sentAt: message.sentAt,
        };
        setChatMessages((previous) => [...previous.slice(-59), chatItem]);
        return;
      }

      if (
        message.type === "reaction" &&
        message.fromPeerId !== peerIdRef.current
      ) {
        const reaction: ReactionItem = {
          id: `${message.sentAt}-${message.fromPeerId}`,
          fromName: message.fromName,
          emoji: message.emoji,
          sentAt: message.sentAt,
        };
        setReactionFeed((previous) => [...previous.slice(-8), reaction]);
        return;
      }

      if (message.type === "poll-create") {
        setActivePoll({
          pollId: message.pollId,
          question: message.question,
          options: message.options,
          votes: {},
          createdBy: message.fromPeerId,
        });
        return;
      }

      if (message.type === "poll-vote") {
        setActivePoll((current) => {
          if (!current || current.pollId !== message.pollId) return current;
          return {
            ...current,
            votes: {
              ...current.votes,
              [message.fromPeerId]: message.optionIndex,
            },
          };
        });
        return;
      }

      if (
        message.type === "host-command" &&
        message.fromPeerId !== peerIdRef.current
      ) {
        const video = videoRef.current;
        if (!video) return;

        if (message.command === "pause-all") {
          video.pause();
          return;
        }

        if (message.command === "play-all") {
          safePlay(video);
          return;
        }

        if (message.command === "sync-now") {
          const payload: PartyMessage = {
            type: "sync-request",
            roomId: activeRoom,
            requesterPeerId: peerIdRef.current,
          };
          void sendPartyMessage(partyServerUrl, payload);
          return;
        }
      }

      if (
        message.type === "p2p-file-announce" &&
        message.fromPeerId !== peerIdRef.current
      ) {
        if (message.targetPeerId && message.targetPeerId !== peerIdRef.current) {
          return;
        }

        if (!requestedShareIdsRef.current.has(message.shareId)) {
          requestedShareIdsRef.current.add(message.shareId);

          const payload: PartyMessage = {
            type: "p2p-file-request",
            roomId: activeRoom,
            fromPeerId: peerIdRef.current,
            targetPeerId: message.fromPeerId,
            shareId: message.shareId,
            sentAt: Date.now(),
          };

          void sendPartyMessage(partyServerUrl, payload).catch(() => {
            setPartyStatus("P2P request failed");
          });
          setPartyStatus(`Requesting ${message.sourceHint} from host...`);
        }
        return;
      }

      if (
        message.type === "p2p-file-request" &&
        message.targetPeerId === peerIdRef.current &&
        message.fromPeerId !== peerIdRef.current
      ) {
        void sendLocalFileToPeer(message.fromPeerId, message.shareId).catch(() => {
          setPartyStatus("P2P send failed");
        });
        return;
      }

      if (
        message.type === "webrtc-offer" &&
        message.targetPeerId === peerIdRef.current &&
        message.fromPeerId !== peerIdRef.current
      ) {
        void handleWebRtcOffer(message).catch(() => {
          setPartyStatus("P2P offer handling failed");
        });
        return;
      }

      if (
        message.type === "webrtc-answer" &&
        message.targetPeerId === peerIdRef.current &&
        message.fromPeerId !== peerIdRef.current
      ) {
        void handleWebRtcAnswer(message).catch(() => {
          setPartyStatus("P2P answer handling failed");
        });
        return;
      }

      if (
        message.type === "webrtc-ice" &&
        message.targetPeerId === peerIdRef.current &&
        message.fromPeerId !== peerIdRef.current
      ) {
        void handleWebRtcIce(message);
        return;
      }

      if (
        message.type === "call-offer" &&
        message.targetPeerId === peerIdRef.current &&
        message.fromPeerId !== peerIdRef.current
      ) {
        void handleIncomingCallOffer(message).catch(() => {
          setCallStatus("Incoming call failed");
        });
        return;
      }

      if (
        message.type === "call-answer" &&
        message.targetPeerId === peerIdRef.current &&
        message.fromPeerId !== peerIdRef.current
      ) {
        void handleIncomingCallAnswer(message).catch(() => {
          setCallStatus("Call answer failed");
        });
        return;
      }

      if (
        message.type === "call-ice" &&
        message.targetPeerId === peerIdRef.current &&
        message.fromPeerId !== peerIdRef.current
      ) {
        void handleIncomingCallIce(message);
        return;
      }

      if (
        message.type === "call-end" &&
        message.targetPeerId === peerIdRef.current &&
        message.fromPeerId !== peerIdRef.current
      ) {
        closeCallPeerConnection(message.fromPeerId);
        setCallStatus("Peer ended video call");
        if (
          callPeerConnectionsRef.current.size === 0 &&
          !localCallStreamRef.current
        ) {
          setIsVideoCallActive(false);
        }
        return;
      }

      if (
        message.type === "media-share" &&
        message.fromPeerId !== peerIdRef.current
      ) {
        activeLocalShareRef.current = null;
        pendingLocalFileRef.current = null;
        loadSharedSource(message.sourceUrl, message.sourceHint || message.sourceUrl);
        setPlayerNotice(`Loaded room video: ${message.sourceHint}`);
        return;
      }

      if (
        message.type === "sync-action" &&
        message.fromPeerId !== peerIdRef.current
      ) {
        applyRemoteAction(message);
      }
    },
    [
      announceLocalFileShare,
      applyRemoteAction,
      applyRemoteSnapshot,
      closeCallPeerConnection,
      handleWebRtcAnswer,
      handleWebRtcIce,
      handleWebRtcOffer,
      handleIncomingCallAnswer,
      handleIncomingCallIce,
      handleIncomingCallOffer,
      loadSharedSource,
      partyServerUrl,
      sendLocalFileToPeer,
      sendSnapshotToPeer,
    ],
  );

  const sendPartyAction = useCallback(
    (action: SyncAction) => {
      if (suppressSyncRef.current || !partyConnected || !canControlPlayback) return;

      const roomId = joinedRoomRef.current;
      const video = videoRef.current;
      if (!roomId || !video) return;

      const payload: PartyMessage = {
        type: "sync-action",
        roomId,
        fromPeerId: peerIdRef.current,
        action,
        currentTime: video.currentTime,
        playbackRate: video.playbackRate,
        sentAt: Date.now(),
        sourceHint: sourceHintRef.current,
        sourceUrl: sharedSourceUrlRef.current || undefined,
      };

      void sendPartyMessage(partyServerUrl, payload).catch(() => {
        setPartyStatus("Sync message failed");
      });
    },
    [canControlPlayback, partyConnected, partyServerUrl],
  );

  const sendSyncHeartbeat = useCallback(() => {
    if (!partyConnected || !isHost) return;
    const roomId = joinedRoomRef.current;
    const video = videoRef.current;
    if (!roomId || !video || !hasMediaLoaded) return;

    const payload: PartyMessage = {
      type: "sync-heartbeat",
      roomId,
      fromPeerId: peerIdRef.current,
      currentTime: video.currentTime,
      paused: video.paused,
      playbackRate: video.playbackRate,
      sentAt: Date.now(),
      sourceHint: sourceHintRef.current,
      sourceUrl: sharedSourceUrlRef.current || undefined,
    };

    void sendPartyMessage(partyServerUrl, payload).catch(() => {
      // Keep silent; transient heartbeat failures should not spam status.
    });
  }, [hasMediaLoaded, isHost, partyConnected, partyServerUrl]);

  const checkPartyServer = useCallback(async (serverUrl: string) => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 3000);

    try {
      const response = await fetch(
        `${serverUrl.replace(/\/+$/, "")}/health`,
        { signal: controller.signal },
      );
      return response.ok;
    } catch {
      return false;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, []);

  const sendChat = useCallback(async () => {
    const text = chatInput.trim();
    const roomId = joinedRoomRef.current;
    if (!roomId || !partyConnected || !text) return;

    const payload: PartyMessage = {
      type: "chat-message",
      roomId,
      fromPeerId: peerIdRef.current,
      fromName: partyName.trim() || "Guest",
      text,
      sentAt: Date.now(),
    };

    setChatMessages((previous) => [
      ...previous.slice(-59),
      {
        id: `${payload.sentAt}-${payload.fromPeerId}`,
        fromPeerId: payload.fromPeerId,
        fromName: payload.fromName,
        text,
        sentAt: payload.sentAt,
      },
    ]);
    setChatInput("");

    try {
      await sendPartyMessage(partyServerUrl, payload);
    } catch {
      setPartyStatus("Chat send failed");
    }
  }, [chatInput, partyConnected, partyName, partyServerUrl]);

  const sendReaction = useCallback(
    async (emoji: string) => {
      const roomId = joinedRoomRef.current;
      if (!roomId || !partyConnected) return;

      const payload: PartyMessage = {
        type: "reaction",
        roomId,
        fromPeerId: peerIdRef.current,
        fromName: partyName.trim() || "Guest",
        emoji,
        sentAt: Date.now(),
      };

      setReactionFeed((previous) => [
        ...previous.slice(-8),
        {
          id: `${payload.sentAt}-${payload.fromPeerId}`,
          fromName: payload.fromName,
          emoji,
          sentAt: payload.sentAt,
        },
      ]);

      try {
        await sendPartyMessage(partyServerUrl, payload);
      } catch {
        setPartyStatus("Reaction send failed");
      }
    },
    [partyConnected, partyName, partyServerUrl],
  );

  const createPoll = useCallback(async () => {
    const roomId = joinedRoomRef.current;
    if (!roomId || !partyConnected || !isHost) return;

    const question = pollQuestionInput.trim();
    const options = pollOptionsInput
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 5);

    if (!question || options.length < 2) {
      setPartyStatus("Poll needs question and at least 2 options");
      return;
    }

    const payload: PartyMessage = {
      type: "poll-create",
      roomId,
      fromPeerId: peerIdRef.current,
      pollId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      question,
      options,
      sentAt: Date.now(),
    };

    setActivePoll({
      pollId: payload.pollId,
      question,
      options,
      votes: {},
      createdBy: payload.fromPeerId,
    });
    setPollQuestionInput("");

    try {
      await sendPartyMessage(partyServerUrl, payload);
    } catch {
      setPartyStatus("Poll create failed");
    }
  }, [
    isHost,
    partyConnected,
    partyServerUrl,
    pollOptionsInput,
    pollQuestionInput,
  ]);

  const votePoll = useCallback(
    async (optionIndex: number) => {
      const roomId = joinedRoomRef.current;
      const poll = activePoll;
      if (!roomId || !partyConnected || !poll) return;

      const payload: PartyMessage = {
        type: "poll-vote",
        roomId,
        fromPeerId: peerIdRef.current,
        pollId: poll.pollId,
        optionIndex,
        sentAt: Date.now(),
      };

      setActivePoll((current) => {
        if (!current) return current;
        return {
          ...current,
          votes: {
            ...current.votes,
            [peerIdRef.current]: optionIndex,
          },
        };
      });

      try {
        await sendPartyMessage(partyServerUrl, payload);
      } catch {
        setPartyStatus("Poll vote failed");
      }
    },
    [activePoll, partyConnected, partyServerUrl],
  );

  const updateParticipantControlPermission = useCallback(
    async (targetPeerId: string, allowed: boolean) => {
      const roomId = joinedRoomRef.current;
      if (!roomId || !partyConnected || !isHost) return;

      const payload: PartyMessage = {
        type: "permission-update",
        roomId,
        fromPeerId: peerIdRef.current,
        targetPeerId,
        canControlPlayback: allowed,
        sentAt: Date.now(),
      };

      try {
        await sendPartyMessage(partyServerUrl, payload);
      } catch {
        setPartyStatus("Permission update failed");
      }
    },
    [isHost, partyConnected, partyServerUrl],
  );

  const sendHostCommand = useCallback(
    async (command: "pause-all" | "play-all" | "sync-now") => {
      const roomId = joinedRoomRef.current;
      if (!roomId || !partyConnected || !isHost) return;

      const payload: PartyMessage = {
        type: "host-command",
        roomId,
        fromPeerId: peerIdRef.current,
        command,
        sentAt: Date.now(),
      };

      try {
        await sendPartyMessage(partyServerUrl, payload);
        const video = videoRef.current;
        if (video && command === "pause-all") video.pause();
        if (video && command === "play-all") safePlay(video);
        if (command === "sync-now") {
          sendSyncHeartbeat();
        }
      } catch {
        setPartyStatus("Host command failed");
      }
    },
    [isHost, partyConnected, partyServerUrl, sendSyncHeartbeat],
  );

  const shareSourceWithRoom = useCallback(
    async (sourceUrl: string, sourceHint: string) => {
      const roomId = joinedRoomRef.current;
      if (!roomId || !partyConnected || !canShareMedia) return;

      const payload: PartyMessage = {
        type: "media-share",
        roomId,
        fromPeerId: peerIdRef.current,
        sourceHint,
        sourceUrl,
        sentAt: Date.now(),
      };

      try {
        await sendPartyMessage(partyServerUrl, payload);
      } catch {
        setPartyStatus("Media share failed");
      }
    },
    [canShareMedia, partyConnected, partyServerUrl],
  );

  const shareLocalFileWithRoom = useCallback(async () => {
    const roomId = joinedRoomRef.current;
    const activeShare = activeLocalShareRef.current;
    if (!roomId || !partyConnected || !activeShare || !canShareMedia) return;

    setPartyStatus(`P2P ready: ${activeShare.file.name}`);
    await announceLocalFileShare();
  }, [announceLocalFileShare, canShareMedia, partyConnected]);

  const startVideoCall = useCallback(async () => {
    if (!partyConnected) {
      setCallStatus("Join a room to start video call");
      return;
    }

    const targetPeerIds = liveParticipants
      .map((participant) => participant.peerId)
      .filter((peerId) => peerId !== peerIdRef.current);

    setIsCallBusy(true);
    try {
      await ensureLocalCallStream();
      if (targetPeerIds.length === 0) {
        setIsVideoCallActive(true);
        setCallStatus("Waiting for others to join the call");
        return;
      }

      const dialResults = await Promise.allSettled(
        targetPeerIds.map((targetPeerId) => startVideoCallWithPeer(targetPeerId)),
      );
      const connectedCount = dialResults.filter(
        (result) => result.status === "fulfilled",
      ).length;

      setIsVideoCallActive(true);
      if (connectedCount > 0) {
        setCallStatus(`Video call started (${connectedCount} peer${connectedCount > 1 ? "s" : ""})`);
      } else {
        setCallStatus("Could not connect to peers. Keep call on and retry when peers are ready.");
      }
    } catch {
      setCallStatus("Unable to access camera/microphone");
      stopLocalCallStream();
      setIsVideoCallActive(false);
    } finally {
      setIsCallBusy(false);
    }
  }, [
    ensureLocalCallStream,
    liveParticipants,
    partyConnected,
    startVideoCallWithPeer,
    stopLocalCallStream,
  ]);

  const stopVideoCall = useCallback(() => {
    for (const peerId of callPeerConnectionsRef.current.keys()) {
      notifyCallEnded(peerId);
      closeCallPeerConnection(peerId);
    }

    stopLocalCallStream();
    setIsVideoCallActive(false);
    setCallStatus("Video call ended");
  }, [closeCallPeerConnection, notifyCallEnded, stopLocalCallStream]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const updateTime = () => {
      if (Number.isFinite(video.currentTime)) {
        setCurrentTime(video.currentTime);
      }
    };

    const updateDuration = () => {
      if (Number.isFinite(video.duration)) {
        setDuration(video.duration);
      }
    };
    const updatePlaybackState = () => {
      setIsPlaying(!video.paused && !video.ended);
    };

    video.addEventListener("timeupdate", updateTime);
    video.addEventListener("loadedmetadata", updateDuration);
    video.addEventListener("durationchange", updateDuration);
    video.addEventListener("play", updatePlaybackState);
    video.addEventListener("pause", updatePlaybackState);
    video.addEventListener("ended", updatePlaybackState);

    return () => {
      video.removeEventListener("timeupdate", updateTime);
      video.removeEventListener("loadedmetadata", updateDuration);
      video.removeEventListener("durationchange", updateDuration);
      video.removeEventListener("play", updatePlaybackState);
      video.removeEventListener("pause", updatePlaybackState);
      video.removeEventListener("ended", updatePlaybackState);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPlay = () => sendPartyAction("play");
    const onPause = () => sendPartyAction("pause");
    const onSeeked = () => sendPartyAction("seek");
    const onRateChange = () => sendPartyAction("rate");

    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("ratechange", onRateChange);

    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("ratechange", onRateChange);
    };
  }, [sendPartyAction]);

  useEffect(() => {
    if (!partyConnected || !isHost || !hasMediaLoaded) return;

    heartbeatTimeoutRef.current = window.setInterval(() => {
      sendSyncHeartbeat();
    }, SYNC_HEARTBEAT_INTERVAL_MS) as unknown as number;

    return () => {
      if (heartbeatTimeoutRef.current) {
        window.clearInterval(heartbeatTimeoutRef.current);
        heartbeatTimeoutRef.current = null;
      }
    };
  }, [hasMediaLoaded, isHost, partyConnected, sendSyncHeartbeat]);

  useEffect(() => {
    if (!isVideoCallActive || !partyConnected || !localCallStreamRef.current) return;

    const activePeerIds = new Set(
      liveParticipants
        .map((participant) => participant.peerId)
        .filter((peerId) => peerId !== peerIdRef.current),
    );

    for (const peerId of callPeerConnectionsRef.current.keys()) {
      if (!activePeerIds.has(peerId)) {
        closeCallPeerConnection(peerId);
      }
    }

    for (const peerId of activePeerIds) {
      if (callPeerConnectionsRef.current.has(peerId)) continue;
      void startVideoCallWithPeer(peerId).catch(() => {
        setCallStatus(`Could not connect video call with ${peerId.slice(0, 6)}`);
      });
    }
  }, [
    closeCallPeerConnection,
    isVideoCallActive,
    liveParticipants,
    partyConnected,
    startVideoCallWithPeer,
  ]);

  useEffect(() => {
    if (!isVideoCallActive) return;

    const hasLocal = Boolean(localCallStream);
    const hasRemote = remoteCallTiles.length > 0;
    const hasPendingConnections = callPeerConnectionsRef.current.size > 0;

    if (!hasLocal && !hasRemote && !hasPendingConnections) {
      setIsVideoCallActive(false);
      setCallStatus("Call idle");
    }
  }, [isVideoCallActive, localCallStream, remoteCallTiles]);

  useEffect(() => {
    const allowedSections: PartySection[] = isSimpleMode
      ? ["room", "call", "participants"]
      : ["room", "participants", "call", "chat", "reactions", "poll"];

    if (!allowedSections.includes(activePartySection)) {
      setActivePartySection(allowedSections[0]);
    }
  }, [activePartySection, isSimpleMode]);

  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if (activeUtilityModal) return;

      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
          return;
        }
      }

      const video = videoRef.current;
      if (!video) return;

      if (event.key === " ") {
        if (partyConnected && !canControlPlayback) return;
        event.preventDefault();
        revealControls();
        togglePlayPause();
        return;
      }

      switch (event.key.toLowerCase()) {
        case "f":
          revealControls();
          void handleFullscreen();
          break;
        case "arrowleft":
          if (partyConnected && !canControlPlayback) break;
          revealControls();
          video.currentTime = Math.max(0, video.currentTime - keyboardSeekSeconds);
          setCurrentTime(video.currentTime);
          break;
        case "arrowright":
          if (partyConnected && !canControlPlayback) break;
          revealControls();
          video.currentTime = Math.max(0, video.currentTime + keyboardSeekSeconds);
          setCurrentTime(video.currentTime);
          break;
        case "m":
          revealControls();
          video.muted = !video.muted;
          setIsMuted(video.muted);
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [
    canControlPlayback,
    handleFullscreen,
    keyboardSeekSeconds,
    partyConnected,
    revealControls,
    togglePlayPause,
    activeUtilityModal,
  ]);

  useEffect(() => {
    if (!activeUtilityModal) return;

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setActiveUtilityModal(null);
      setIsDragOver(false);
    };

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [activeUtilityModal]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const fullscreenElement = document.fullscreenElement;
      if (!fullscreenElement) {
        setIsFullscreen(false);
        return;
      }

      const shell = playerShellRef.current;
      setIsFullscreen(Boolean(shell && fullscreenElement === shell));
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    if (!hasMediaLoaded || !isPlaying) {
      setAreControlsVisible(true);
      clearControlsHideTimeout();
      return;
    }

    setAreControlsVisible(true);
    scheduleControlsHide();

    return () => {
      clearControlsHideTimeout();
    };
  }, [
    clearControlsHideTimeout,
    hasMediaLoaded,
    isPlaying,
    scheduleControlsHide,
  ]);

  useEffect(() => {
    if (reactionFeed.length === 0) return;
    const timeout = window.setTimeout(() => {
      setReactionFeed((current) => current.slice(1));
    }, 4200);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [reactionFeed]);

  const handlePlayerPointerActivity = useCallback(() => {
    if (!hasMediaLoaded) return;
    revealControls();
  }, [hasMediaLoaded, revealControls]);

  useEffect(() => {
    return () => {
      leaveParty();
      clearCurrentVideoSource(true);

      if (singleTapTimeoutRef.current) {
        window.clearTimeout(singleTapTimeoutRef.current);
      }
      if (overlayNoticeTimeoutRef.current) {
        window.clearTimeout(overlayNoticeTimeoutRef.current);
      }
      if (controlsHideTimeoutRef.current) {
        window.clearTimeout(controlsHideTimeoutRef.current);
      }
      if (heartbeatTimeoutRef.current) {
        window.clearInterval(heartbeatTimeoutRef.current);
      }
    };
  }, [clearCurrentVideoSource, leaveParty]);

  const handlePlayPause = () => {
    if (partyConnected && !canControlPlayback) {
      setPartyStatus("Host locked playback controls");
      return;
    }
    revealControls();
    togglePlayPause();
  };

  const handleSelectedFile = (file: File) => {
    pendingLocalFileRef.current = file;
    sharedSourceUrlRef.current = "";
    requestedShareIdsRef.current.clear();
    activeLocalShareRef.current = {
      shareId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
      file,
    };
    clearCurrentVideoSource(true);
    const objectUrl = URL.createObjectURL(file);
    sourceObjectUrlRef.current = objectUrl;

    const sourceType = detectSourceType(file.name);
    sourceHintRef.current = file.name;
    loadSource(objectUrl, file.name, sourceType);

    if (partyConnected && canShareMedia) {
      void shareLocalFileWithRoom().catch(() => {
        setPartyStatus("P2P share setup failed");
      });
    } else if (partyConnected && !canShareMedia) {
      setPartyStatus("Host blocked media sharing for your account");
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    handleSelectedFile(file);
    event.target.value = "";
  };

  const handleSubtitleFileChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setSubtitleFileName(file.name);
    setPlayerNotice(
      "Subtitle file selected. Subtitle rendering UI is enabled in the next step.",
    );
    event.target.value = "";
  };

  const handleLoadUrl = () => {
    const sourceUrl = streamUrlInput.trim();
    if (!sourceUrl) {
      setPlayerNotice("Enter a valid URL before loading.");
      return;
    }

    clearCurrentVideoSource(true);
    pendingLocalFileRef.current = null;
    activeLocalShareRef.current = null;
    const normalizedSourceUrl = normalizeSharedSourceUrl(
      partyServerUrl,
      sourceUrl,
    );
    const roomId = joinedRoomRef.current;
    const resolvedSourceUrl = roomId
      ? authorizeMediaSourceUrl(partyServerUrl, roomId, normalizedSourceUrl)
      : normalizedSourceUrl;

    sharedSourceUrlRef.current = normalizedSourceUrl;
    const sourceType = detectSourceType(normalizedSourceUrl);
    sourceHintRef.current = normalizedSourceUrl;
    loadSource(resolvedSourceUrl, normalizedSourceUrl, sourceType);

    if (partyConnected && canShareMedia) {
      void shareSourceWithRoom(normalizedSourceUrl, normalizedSourceUrl);
    } else if (partyConnected && !canShareMedia) {
      setPartyStatus("Host blocked media sharing for your account");
    }
  };

  const handleClearSource = () => {
    clearCurrentVideoSource(true);
    sourceHintRef.current = "";
    sharedSourceUrlRef.current = "";
    pendingLocalFileRef.current = null;
    activeLocalShareRef.current = null;
    requestedShareIdsRef.current.clear();
    setFileName("");
    setPlayerNotice("");
  };

  const handleVolumeChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = Number(event.target.value);
    setVolume(value);

    if (!videoRef.current) return;

    videoRef.current.volume = value;
    if (value > 0 && videoRef.current.muted) {
      videoRef.current.muted = false;
      setIsMuted(false);
    }
  };

  const handleToggleMute = () => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const handleSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (partyConnected && !canControlPlayback) return;
    const video = videoRef.current;
    if (!video) return;

    const value = Number(event.target.value);
    video.currentTime = value;
    setCurrentTime(value);
  };

  const handleSpeedPresetChange = (
    event: React.ChangeEvent<HTMLSelectElement>,
  ) => {
    if (partyConnected && !canControlPlayback) return;
    const speed = Number(event.target.value);
    setPlaybackRate(speed);

    const video = videoRef.current;
    if (!video) return;

    video.playbackRate = speed;
  };

  const handleSkipBy = (seconds: number) => {
    if (partyConnected && !canControlPlayback) return;
    const video = videoRef.current;
    if (!video) return;

    const nextTime = Math.max(0, video.currentTime + seconds);
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handleTapZoneClick = () => {
    if (!hasMediaLoaded || (partyConnected && !canControlPlayback)) return;
    revealControls();

    if (singleTapTimeoutRef.current) {
      window.clearTimeout(singleTapTimeoutRef.current);
    }

    singleTapTimeoutRef.current = window.setTimeout(() => {
      togglePlayPause();
    }, 220);
  };

  const handleTapZoneDoubleClick = (seconds: number) => {
    if (!hasMediaLoaded || (partyConnected && !canControlPlayback)) return;
    revealControls();

    if (singleTapTimeoutRef.current) {
      window.clearTimeout(singleTapTimeoutRef.current);
      singleTapTimeoutRef.current = null;
    }

    handleSkipBy(seconds);
    showOverlayNotice(seconds > 0 ? `+${seconds}s` : `${seconds}s`);
  };

  const handleScreenshot = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) return;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const context = canvas.getContext("2d");
    if (!context) return;

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL("image/png");
    setScreenshots((previous) => [image, ...previous].slice(0, 12));

    const link = document.createElement("a");
    link.href = image;
    link.download = "screenshot.png";
    link.click();
  };

  const handlePiP = async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;

    await video.requestPictureInPicture();
  };

  const handleJoinParty = async () => {
    const roomId = partyRoomId.trim();
    const serverUrl = partyServerUrl.trim();
    const roomKey = partyRoomKey.trim();

    if (!roomId) {
      setPartyStatus("Enter a room id first");
      return;
    }

    if (!serverUrl) {
      setPartyStatus("Enter the party server URL");
      return;
    }

    const serverOnline = await checkPartyServer(serverUrl);
    if (!serverOnline) {
      setPartyStatus("Party service offline. Check /api/watch-party/health");
      return;
    }

    leaveParty();
    joinedRoomRef.current = roomId;
    setJoinedRoomId(roomId);
    setPartyStatus("Connecting...");

    try {
      partyCleanupRef.current = await openPartyStream({
        serverUrl,
        roomId,
        peerId: peerIdRef.current,
        sessionId: peerSessionIdRef.current,
        peerName: partyName.trim() || "Guest",
        roomKey: roomKey || undefined,
        onMessage: handlePartyMessage,
        onStatus: (status) => {
          setPartyConnected(status.connected);
          setPartyStatus(status.label);

          if (!status.connected) return;

          if (pendingLocalFileRef.current) {
            void shareLocalFileWithRoom().catch(() => {
              setPartyStatus("P2P share setup failed");
            });
            return;
          }

          if (sharedSourceUrlRef.current && sourceHintRef.current && canShareMedia) {
            void shareSourceWithRoom(
              sharedSourceUrlRef.current,
              sourceHintRef.current,
            );
          }
        },
      });
    } catch (error) {
      joinedRoomRef.current = null;
      setJoinedRoomId(null);
      setPartyConnected(false);
      const label =
        error instanceof Error && error.message
          ? error.message.replace(/-/g, " ")
          : "join failed";
      setPartyStatus(`Join failed: ${label}`);
    }
  };

  const handleCopyRoomId = async () => {
    const value = (joinedRoomId ?? partyRoomId).trim();
    if (!value) {
      setPartyStatus("No room id to copy");
      return;
    }

    if (!navigator.clipboard?.writeText) {
      setPartyStatus("Clipboard is not available");
      return;
    }

    try {
      await navigator.clipboard.writeText(value);
      setPartyStatus("Room id copied");
    } catch {
      setPartyStatus("Failed to copy room id");
    }
  };

  const handleDropZoneDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(true);
  };

  const handleDropZoneDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);

    const file = event.dataTransfer.files?.[0];
    if (!file) return;

    handleSelectedFile(file);
  };

  const closeUtilityModal = useCallback(() => {
    setActiveUtilityModal(null);
    setIsDragOver(false);
  }, []);

  const safeDuration = Number.isFinite(duration) ? duration : 0;
  const activeSourceType = fileName ? detectSourceType(fileName) : null;
  const pipEnabled =
    typeof document !== "undefined" && document.pictureInPictureEnabled;
  const shouldAutoHideControls = hasMediaLoaded && isPlaying && !areControlsVisible;
  const showCenterActionCluster = hasMediaLoaded && !isPlaying;
  const effectiveRoomId = joinedRoomId ?? partyRoomId.trim();
  const roomDisplayId = effectiveRoomId || "Enter room id";
  const maskedPasscode = partyRoomKey.trim()
    ? "•".repeat(Math.max(4, Math.min(8, partyRoomKey.trim().length)))
    : "••••";
  const canJoinRoom = Boolean(partyRoomId.trim());
  const isInRoom = Boolean(joinedRoomId);
  const controlsLocked = partyConnected && !canControlPlayback;
  const partyParticipants =
    liveParticipants.length > 0
      ? liveParticipants
      : [
          {
            peerId: peerIdRef.current,
            name: partyName.trim() || "Guest",
            isHost: true,
            canControlPlayback: true,
            canShareMedia: true,
          },
        ];
  const pollVoteCounts =
    activePoll?.options.map((_, index) =>
      Object.values(activePoll.votes).filter((vote) => vote === index).length,
    ) ?? [];
  const partyStatusClass = partyConnected
    ? "status-chip bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/40"
    : "status-chip bg-slate-700/70 text-slate-200 ring-1 ring-slate-500/60";
  const visiblePartySections: PartySection[] = isSimpleMode
    ? ["room", "call", "participants"]
    : ["room", "participants", "call", "chat", "reactions", "poll"];
  const partySectionLabel: Record<PartySection, string> = {
    room: "Room",
    participants: "People",
    call: "Call",
    chat: "Chat",
    reactions: "Reactions",
    poll: "Poll",
  };

  return (
    <div className="space-y-4 player-shell-page">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.92fr)_minmax(318px,0.88fr)]">
        <section className={`space-y-3 ${isMiniPlayerMode ? "max-w-[620px]" : ""}`}>
          <div className="glass-panel player-shell-card overflow-hidden rounded-[28px] p-3">
            <div className="mb-2 flex items-center justify-between px-1">
              <div className="inline-flex items-center gap-2 text-xs text-slate-300">
                <span className="h-2 w-2 rounded-full bg-cyan-300" />
                {activeSourceType ? formatSourceType(activeSourceType) : "No source"}
              </div>
              <div className="flex items-center gap-3">
                <div className="quick-tools-strip flex items-center gap-1.5">
                  <button
                    type="button"
                    className="quick-action-chip"
                    onClick={() => setActiveUtilityModal("load-video")}
                    title="Open Load Video"
                    aria-label="Open load video modal"
                  >
                    <LinkLoadIcon className="h-4 w-4" />
                    <span>Load</span>
                  </button>
                  <button
                    type="button"
                    className="quick-action-chip"
                    onClick={() => setActiveUtilityModal("subtitle")}
                    title="Open Subtitle Upload"
                    aria-label="Open subtitle upload modal"
                  >
                    <CaptionsIcon className="h-4 w-4" />
                    <span>Subtitle</span>
                  </button>
                  <button
                    type="button"
                    className="quick-action-chip"
                    onClick={() => setActiveUtilityModal("keyboard")}
                    title="Open Keyboard Shortcuts"
                    aria-label="Open keyboard shortcuts modal"
                  >
                    <KeyboardIcon className="h-4 w-4" />
                    <span>Keys</span>
                  </button>
                </div>
                <button
                  type="button"
                  className={`mode-pill ${isMiniPlayerMode ? "mode-pill-active" : ""}`}
                  onClick={() => setIsMiniPlayerMode((current) => !current)}
                >
                  {isMiniPlayerMode ? "Exit Mini" : "Mini"}
                </button>
              </div>
            </div>

            <div
              ref={playerShellRef}
              onMouseMove={handlePlayerPointerActivity}
              onMouseEnter={handlePlayerPointerActivity}
              onTouchStart={handlePlayerPointerActivity}
              onFocusCapture={handlePlayerPointerActivity}
              onMouseLeave={scheduleControlsHide}
              className="group media-frame relative overflow-hidden rounded-[22px] border border-slate-700/70 bg-black/95"
            >
              <div className="player-video-stage relative overflow-hidden">
                <video
                  ref={videoRef}
                  className="player-video aspect-video w-full bg-black object-contain"
                  crossOrigin="anonymous"
                />
                <canvas ref={canvasRef} className="hidden" />

                <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/60 to-transparent" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/75 to-transparent" />

                <div className="absolute inset-0 z-10 grid grid-cols-2">
                  <button
                    type="button"
                    onClick={handleTapZoneClick}
                    onDoubleClick={() => handleTapZoneDoubleClick(-jumpSeekSeconds)}
                    className="h-full w-full cursor-pointer bg-transparent"
                    aria-label="Tap to play or pause. Double click left for rewind."
                  />
                  <button
                    type="button"
                    onClick={handleTapZoneClick}
                    onDoubleClick={() => handleTapZoneDoubleClick(jumpSeekSeconds)}
                    className="h-full w-full cursor-pointer bg-transparent"
                    aria-label="Tap to play or pause. Double click right to forward."
                  />
                </div>

                {showCenterActionCluster && (
                  <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                    <div className="pointer-events-auto flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => handleSkipBy(-jumpSeekSeconds)}
                        className="player-action-tile h-16 w-16"
                        disabled={controlsLocked}
                        aria-label={`Back ${jumpSeekSeconds} seconds`}
                      >
                        <ReplayIcon className="h-7 w-7" />
                      </button>
                      <button
                        type="button"
                        onClick={handlePlayPause}
                        className="player-action-tile player-action-tile-main h-36 w-36"
                        disabled={controlsLocked}
                        aria-label="Play video"
                      >
                        <PlayIcon className="h-14 w-14" />
                        <span className="mt-2 text-2xl font-semibold tracking-wide">Play</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSkipBy(jumpSeekSeconds)}
                        className="player-action-tile h-16 w-16"
                        disabled={controlsLocked}
                        aria-label={`Forward ${jumpSeekSeconds} seconds`}
                      >
                        <ForwardIcon className="h-7 w-7" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
                  {overlayNotice && (
                    <div className="overlay-pill rounded-full border border-white/30 bg-black/65 px-5 py-2 text-sm font-semibold text-white shadow-[0_14px_28px_-18px_rgba(88,101,242,0.9)] backdrop-blur-md">
                      {overlayNotice}
                    </div>
                  )}
                </div>
              </div>

              <div
                className={`player-control-dock relative z-30 border-t border-slate-600/50 bg-slate-950/88 px-3 pb-3 pt-2 transition duration-300 ${
                  shouldAutoHideControls
                    ? "pointer-events-none translate-y-3 opacity-0"
                    : "pointer-events-auto translate-y-0 opacity-100"
                }`}
              >
                <input
                  type="range"
                  min={0}
                  max={safeDuration}
                  value={Math.min(currentTime, safeDuration)}
                  onChange={handleSeek}
                  className="player-progress h-2 w-full cursor-pointer"
                  disabled={safeDuration <= 0 || controlsLocked}
                />

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={handlePlayPause}
                      className="player-icon-button player-icon-button-emphasis rounded-full"
                      disabled={!hasMediaLoaded || controlsLocked}
                      title="Play/Pause (Space)"
                      aria-label="Play or pause video"
                    >
                      {isPlaying ? (
                        <PauseIcon className="player-icon" />
                      ) : (
                        <PlayIcon className="player-icon" />
                      )}
                    </button>

                    <button
                      onClick={() => handleSkipBy(-jumpSeekSeconds)}
                      className="player-icon-button"
                      disabled={!hasMediaLoaded || controlsLocked}
                      title={`Back ${jumpSeekSeconds} seconds`}
                      aria-label={`Back ${jumpSeekSeconds} seconds`}
                    >
                      <ReplayIcon className="player-icon" />
                    </button>

                    <button
                      onClick={() => handleSkipBy(jumpSeekSeconds)}
                      className="player-icon-button"
                      disabled={!hasMediaLoaded || controlsLocked}
                      title={`Forward ${jumpSeekSeconds} seconds`}
                      aria-label={`Forward ${jumpSeekSeconds} seconds`}
                    >
                      <ForwardIcon className="player-icon" />
                    </button>

                    <button
                      onClick={handleToggleMute}
                      className="player-icon-button"
                      disabled={!hasMediaLoaded}
                      title="Mute (M)"
                      aria-label="Toggle mute"
                    >
                      {isMuted || volume === 0 ? (
                        <VolumeMuteIcon className="player-icon" />
                      ) : volume < 0.5 ? (
                        <VolumeLowIcon className="player-icon" />
                      ) : (
                        <VolumeHighIcon className="player-icon" />
                      )}
                    </button>

                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.01"
                      onChange={handleVolumeChange}
                      value={volume}
                      className="h-1.5 w-20 cursor-pointer accent-indigo-300 md:w-28"
                      disabled={!hasMediaLoaded}
                      aria-label="Volume"
                    />
                  </div>

                  <div className="player-time-pill text-sm font-medium text-indigo-100">
                    {formatTime(currentTime)}{" "}
                    <span className="text-slate-400">/</span>{" "}
                    {formatTime(safeDuration)}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={playbackRate}
                      onChange={handleSpeedPresetChange}
                      className="input-shell h-9 w-20 py-1 text-xs md:w-24"
                      disabled={!hasMediaLoaded || controlsLocked}
                      aria-label="Playback speed"
                    >
                      <option value="0.5">0.5x</option>
                      <option value="0.75">0.75x</option>
                      <option value="1">1x</option>
                      <option value="1.25">1.25x</option>
                      <option value="1.5">1.5x</option>
                      <option value="2">2x</option>
                    </select>

                    <button
                      onClick={handlePiP}
                      className="player-icon-button"
                      disabled={!hasMediaLoaded || !pipEnabled}
                      title="Picture in picture"
                      aria-label="Picture in picture"
                    >
                      <PipIcon className="player-icon" />
                    </button>

                    <button
                      onClick={handleFullscreen}
                      className="player-icon-button"
                      disabled={!hasMediaLoaded}
                      title={
                        isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"
                      }
                      aria-label={
                        isFullscreen ? "Exit fullscreen" : "Fullscreen"
                      }
                    >
                      <FullscreenIcon className="player-icon" />
                    </button>

                    <button
                      onClick={handleScreenshot}
                      className="player-icon-button"
                      disabled={!hasMediaLoaded}
                      title="Take snapshot"
                      aria-label="Take snapshot"
                    >
                      <CameraIcon className="player-icon" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <aside className="glass-panel party-panel self-start rounded-[28px] p-4">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-[2rem] font-semibold leading-none text-white">Watch Party</h2>
            </div>
            <button
              type="button"
              className="player-icon-button h-8 w-8"
              aria-label="Party options"
            >
              <MoreIcon className="h-4 w-4" />
            </button>
          </div>

          <p className="mt-3 text-xs text-slate-400">
            Quick access: pick a section below.
          </p>
          <div className="party-section-tabs">
            {visiblePartySections.map((section) => (
              <button
                key={section}
                type="button"
                className={`party-section-tab ${
                  activePartySection === section ? "party-section-tab-active" : ""
                }`}
                onClick={() => setActivePartySection(section)}
              >
                {partySectionLabel[section]}
              </button>
            ))}
          </div>

          {activePartySection === "room" && (
            <>
              <div className="soft-divider mt-4 pt-4">
                <p className="section-title">Room Join</p>
                <div className="mt-3">
                  <div className="party-info-row">
                    <span>Room ID:</span>
                    <div className="flex items-center gap-2">
                      <strong className="text-slate-100">{roomDisplayId}</strong>
                      <button
                        type="button"
                        onClick={handleCopyRoomId}
                        className="player-icon-button h-7 w-7"
                        aria-label="Copy room id"
                        title="Copy room id"
                      >
                        <CopyIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="party-info-row mt-2">
                    <span>Passcode:</span>
                    <strong className="text-slate-100">{maskedPasscode}</strong>
                  </div>
                </div>
              </div>

              <div className="mt-4 grid gap-2">
                <button
                  onClick={handleJoinParty}
                  className="control-button-primary w-full"
                  disabled={!canJoinRoom || partyConnected}
                >
                  <span className="icon-label">
                    <UserPlusIcon className="action-icon" />
                    Join Room
                  </span>
                </button>
                <button
                  onClick={leaveParty}
                  className="control-button w-full"
                  disabled={!isInRoom}
                >
                  <span className="icon-label">
                    <LeaveIcon className="action-icon" />
                    Leave Room
                  </span>
                </button>
                <p className="text-xs text-slate-400">
                  {isInRoom ? "Connected" : "Not connected"} •{" "}
                  {partyConnected ? partyPeers : 0} peers
                </p>
              </div>

              {!isSimpleMode && (
                <div className="mt-3 grid gap-2">
                  <input
                    value={partyRoomId}
                    onChange={(event) => setPartyRoomId(event.target.value)}
                    placeholder="Room id"
                    className="input-shell"
                  />
                  <input
                    value={partyRoomKey}
                    onChange={(event) => setPartyRoomKey(event.target.value)}
                    placeholder="Room passcode (optional)"
                    className="input-shell"
                  />
                  <p className="text-xs text-slate-400">
                    Share room id and passcode with friends.
                  </p>
                </div>
              )}
            </>
          )}

          {activePartySection === "call" && (
            <div className="call-panel-shell mt-4 rounded-xl p-3">
              <div className="flex items-center justify-between">
                <p className="section-title">Video Call</p>
                <span
                  className={`status-chip ${
                    isVideoCallActive
                      ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/40"
                      : "bg-slate-700/70 text-slate-200 ring-1 ring-slate-500/60"
                  }`}
                >
                  {isVideoCallActive ? "Live" : "Off"}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="control-button-primary"
                  onClick={() => void startVideoCall()}
                  disabled={!partyConnected || isCallBusy || isVideoCallActive}
                >
                  <span className="icon-label">
                    <VideoCallIcon className="action-icon" />
                    Start Call
                  </span>
                </button>
                <button
                  type="button"
                  className="control-button"
                  onClick={stopVideoCall}
                  disabled={!isVideoCallActive}
                >
                  <span className="icon-label">
                    <VideoCallOffIcon className="action-icon" />
                    End Call
                  </span>
                </button>
              </div>

              <p className="mt-2 text-xs text-slate-400">{callStatus}</p>

              {localCallStream && (
                <div className="call-tile-shell mt-2 rounded-lg p-2">
                  <p className="text-[11px] uppercase tracking-[0.12em] text-slate-400">
                    You
                  </p>
                  <video
                    autoPlay
                    muted
                    playsInline
                    className="mt-1 aspect-video w-full rounded-md bg-black object-cover"
                    ref={(node) => {
                      attachStreamToVideo(node, localCallStream);
                    }}
                  />
                </div>
              )}

              {remoteCallTiles.length > 0 && (
                <div className="mt-2 grid grid-cols-1 gap-2">
                  {remoteCallTiles.map((tile) => {
                    const peerName =
                      liveParticipants.find(
                        (participant) => participant.peerId === tile.peerId,
                      )?.name ?? tile.peerId.slice(0, 8);
                    return (
                      <div key={tile.peerId} className="call-tile-shell rounded-lg p-2">
                        <p className="text-[11px] uppercase tracking-[0.12em] text-slate-400">
                          {peerName}
                        </p>
                        <video
                          autoPlay
                          playsInline
                          className="mt-1 aspect-video w-full rounded-md bg-black object-cover"
                          ref={(node) => {
                            attachStreamToVideo(node, tile.stream);
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activePartySection === "participants" && (
          <div className="mt-4 border-t border-slate-700/70 pt-4">
            {!isSimpleMode && (
              <div className="flex items-center justify-between">
                <span className={partyStatusClass}>
                  <span
                    className={`h-2 w-2 rounded-full ${
                      partyConnected ? "bg-emerald-300" : "bg-slate-400"
                    }`}
                  />
                  {partyStatus}
                </span>
                <span className="text-xs text-slate-400">
                  {partyConnected ? partyPeers : 0} peers
                </span>
              </div>
            )}

            {!isSimpleMode && transferProgress.length > 0 && (
              <div className="mt-2 space-y-1 rounded-lg border border-slate-700/70 bg-slate-900/40 p-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                  P2P Upload Progress
                </p>
                {transferProgress.map((progress) => {
                  const percent = progress.totalBytes
                    ? Math.min(100, Math.round((progress.sentBytes / progress.totalBytes) * 100))
                    : 0;
                  return (
                    <p key={progress.peerId} className="text-xs text-slate-300">
                      {progress.peerId.slice(0, 6)}: {percent}% ({progress.fileName})
                    </p>
                  );
                })}
              </div>
            )}

            <p className="section-title mt-3">Participants</p>
            <ul className="mt-3 space-y-2">
              {partyParticipants.map((participant) => {
                const badgeClass = participant.isHost
                  ? "bg-amber-300"
                  : "bg-emerald-400";
                const statusLabel = participant.isHost ? "host" : "member";
                const isMe = participant.peerId === peerIdRef.current;

                return (
                  <li
                    key={participant.peerId}
                    className="party-member-row flex items-center gap-3 rounded-xl px-2 py-1.5"
                  >
                    <div className="relative flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500/35 to-slate-500/35 text-sm font-semibold text-slate-100">
                      {participant.name.charAt(0).toUpperCase()}
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-slate-900 ${badgeClass}`}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-100">
                        {participant.name}
                        {participant.isHost ? " (Host)" : ""}
                        {isMe ? " (you)" : ""}
                      </p>
                      {!isSimpleMode && (
                        <p className="text-xs text-slate-400">
                          {statusLabel}
                          {!participant.canControlPlayback ? " • controls locked" : ""}
                          {!participant.canShareMedia ? " • no share" : ""}
                          {participant.isHost ? ` • ${participant.peerId.slice(0, 8)}` : ""}
                        </p>
                      )}
                    </div>
                    <span className={`party-role-pill ${participant.isHost ? "party-role-pill-host" : ""}`}>
                      {participant.isHost ? "Host" : "Member"}
                    </span>
                    {!isSimpleMode && isHost && !participant.isHost && (
                      <button
                        type="button"
                        className="control-button px-2 py-1 text-xs"
                        onClick={() =>
                          void updateParticipantControlPermission(
                            participant.peerId,
                            !participant.canControlPlayback,
                          )
                        }
                      >
                        {participant.canControlPlayback ? "Lock" : "Unlock"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
          )}

          {activePartySection === "participants" && controlsLocked && (
            <p className="mt-3 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              Host has locked your playback controls.
            </p>
          )}

          {!isSimpleMode && isHost && activePartySection === "participants" && (
            <div className="mt-4 border-t border-slate-700/70 pt-4">
              <p className="section-title">Host Controls</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="control-button"
                  onClick={() => void sendHostCommand("pause-all")}
                >
                  Pause All
                </button>
                <button
                  type="button"
                  className="control-button"
                  onClick={() => void sendHostCommand("play-all")}
                >
                  Play All
                </button>
                <button
                  type="button"
                  className="control-button"
                  onClick={() => void sendHostCommand("sync-now")}
                >
                  Sync Now
                </button>
              </div>
            </div>
          )}

          {!isSimpleMode && activePartySection === "reactions" && (
            <div className="mt-4 border-t border-slate-700/70 pt-4">
            <p className="section-title">Reactions</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {["😀", "🔥", "👏", "😭", "❤️"].map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="player-icon-button h-8 w-8 text-base"
                  onClick={() => void sendReaction(emoji)}
                  disabled={!partyConnected}
                >
                  {emoji}
                </button>
              ))}
            </div>
            {reactionFeed.length > 0 && (
              <div className="mt-2 space-y-1">
                {reactionFeed.slice(-3).map((reaction) => (
                  <p key={reaction.id} className="text-xs text-slate-300">
                    {reaction.fromName}: {reaction.emoji}
                  </p>
                ))}
              </div>
            )}
          </div>
          )}

          {!isSimpleMode && activePartySection === "chat" && (
            <div className="mt-4 border-t border-slate-700/70 pt-4">
            <p className="section-title">Chat</p>
            <div className="mt-2 max-h-32 space-y-1 overflow-y-auto rounded-lg border border-slate-700/70 bg-slate-900/45 p-2">
              {chatMessages.length === 0 ? (
                <p className="text-xs text-slate-400">No messages yet.</p>
              ) : (
                chatMessages.slice(-20).map((item) => (
                  <p key={item.id} className="text-xs text-slate-200">
                    <span className="font-semibold text-slate-100">{item.fromName}:</span>{" "}
                    {item.text}
                  </p>
                ))
              )}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                className="input-shell flex-1"
                value={chatInput}
                onChange={(event) => setChatInput(event.target.value)}
                placeholder="Send message"
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void sendChat();
                  }
                }}
              />
              <button
                type="button"
                className="control-button-primary"
                onClick={() => void sendChat()}
                disabled={!partyConnected || !chatInput.trim()}
              >
                Send
              </button>
            </div>
          </div>
          )}

          {!isSimpleMode && activePartySection === "poll" && (
            <div className="mt-4 border-t border-slate-700/70 pt-4">
            <p className="section-title">Poll</p>
            {isHost && (
              <div className="mt-2 space-y-2">
                <input
                  className="input-shell"
                  value={pollQuestionInput}
                  onChange={(event) => setPollQuestionInput(event.target.value)}
                  placeholder="Poll question"
                />
                <input
                  className="input-shell"
                  value={pollOptionsInput}
                  onChange={(event) => setPollOptionsInput(event.target.value)}
                  placeholder="Option1, Option2, Option3"
                />
                <button
                  type="button"
                  className="control-button"
                  onClick={() => void createPoll()}
                >
                  Create Poll
                </button>
              </div>
            )}

            {activePoll && (
              <div className="mt-2 space-y-2 rounded-lg border border-slate-700/70 bg-slate-900/50 p-2">
                <p className="text-sm font-semibold text-slate-100">{activePoll.question}</p>
                {activePoll.options.map((option, index) => (
                  <button
                    key={`${activePoll.pollId}-${index}`}
                    type="button"
                    className="control-button w-full justify-between"
                    onClick={() => void votePoll(index)}
                    disabled={!partyConnected}
                  >
                    {option} ({pollVoteCounts[index] ?? 0})
                  </button>
                ))}
              </div>
            )}
          </div>
          )}
        </aside>
      </div>

      <UtilityModal
        open={activeUtilityModal === "load-video"}
        title="Load Video"
        onClose={closeUtilityModal}
      >
        <div className="utility-card rounded-2xl p-4">
          <div className="mt-1 flex gap-2">
            <input
              value={streamUrlInput}
              onChange={(event) => setStreamUrlInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleLoadUrl();
                }
              }}
              placeholder="Enter video URL..."
              className="input-shell flex-1"
            />
            <button onClick={handleLoadUrl} className="control-button-primary min-w-24">
              <span className="icon-label">
                <LinkLoadIcon className="action-icon" />
                Load
              </span>
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,.m3u8,.mpd"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="control-button"
            >
              <span className="icon-label">
                <FolderOpenIcon className="action-icon" />
                Browse File
              </span>
            </button>
            <button
              type="button"
              onClick={handleClearSource}
              className="control-button"
              disabled={!hasMediaLoaded}
            >
              <span className="icon-label">
                <TrashIcon className="action-icon" />
                Clear
              </span>
            </button>
          </div>
        </div>
      </UtilityModal>

      <UtilityModal
        open={activeUtilityModal === "subtitle"}
        title="Subtitle Upload"
        onClose={closeUtilityModal}
      >
        <div
          onDragOver={handleDropZoneDragOver}
          onDragEnter={handleDropZoneDragOver}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDropZoneDrop}
          className={`utility-card rounded-2xl p-4 transition ${
            isDragOver ? "ring-2 ring-indigo-300/70" : ""
          }`}
        >
          <div className="subtitle-dropzone mt-1">Drag and Drop .srt/.vtt</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              ref={subtitleInputRef}
              type="file"
              accept=".srt,.vtt,text/vtt,application/x-subrip"
              onChange={handleSubtitleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => subtitleInputRef.current?.click()}
              className="control-button"
            >
              <span className="icon-label">
                <FolderOpenIcon className="action-icon" />
                Browse Files
              </span>
            </button>
            {subtitleFileName && (
              <span className="status-chip bg-emerald-500/12 text-emerald-200 ring-1 ring-emerald-400/40">
                {subtitleFileName}
              </span>
            )}
          </div>
        </div>
      </UtilityModal>

      <UtilityModal
        open={activeUtilityModal === "keyboard"}
        title="Keyboard Section"
        onClose={closeUtilityModal}
      >
        {!isSimpleMode && (
          <div className="grid gap-2 rounded-xl border border-slate-700/70 bg-slate-900/45 p-3 md:grid-cols-2">
            <label className="text-xs text-slate-300">
              Keyboard Arrow Seek (sec)
              <input
                type="number"
                min={1}
                max={60}
                value={keyboardSeekSeconds}
                onChange={(event) =>
                  setKeyboardSeekSeconds(
                    Math.min(60, Math.max(1, Number(event.target.value) || 1)),
                  )
                }
                className="input-shell mt-1 w-full"
              />
            </label>
            <label className="text-xs text-slate-300">
              Skip Button / Double-Tap (sec)
              <input
                type="number"
                min={1}
                max={120}
                value={jumpSeekSeconds}
                onChange={(event) =>
                  setJumpSeekSeconds(
                    Math.min(120, Math.max(1, Number(event.target.value) || 1)),
                  )
                }
                className="input-shell mt-1 w-full"
              />
            </label>
          </div>
        )}

        <div className="utility-card mt-3 rounded-2xl p-4">
          <div className="space-y-1.5">
            <div className="shortcut-row">
              <span className="shortcut-key">Space</span>
              <span className="text-xs text-slate-200">Play/Pause</span>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-key">← / →</span>
              <span className="text-xs text-slate-200">{keyboardSeekSeconds}s seek</span>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-key">J / L</span>
              <span className="text-xs text-slate-200">{jumpSeekSeconds}s jump</span>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-key">M / F</span>
              <span className="text-xs text-slate-200">Mute / Fullscreen</span>
            </div>
          </div>
        </div>
      </UtilityModal>

      <section className="glass-panel rounded-[24px] p-4">
        {playerNotice && (
          <p className="mt-3 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            {playerNotice}
          </p>
        )}

        {(!isSimpleMode || screenshots.length > 0) && (
          <div className="mt-4 rounded-xl border border-slate-700/70 bg-slate-900/55 p-3">
            <div className="flex items-center justify-between">
              <p className="section-title">Screenshot Gallery</p>
              <button
                type="button"
                className="control-button px-2 py-1 text-xs"
                disabled={screenshots.length === 0}
                onClick={() => setScreenshots([])}
              >
                Clear
              </button>
            </div>
            {screenshots.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">
                Use camera icon on player controls to capture screenshots.
              </p>
            ) : (
              <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
                {screenshots.map((shot, index) => (
                  <a
                    key={`${shot.slice(0, 24)}-${index}`}
                    href={shot}
                    download={`screenshot-${index + 1}.png`}
                    className="block overflow-hidden rounded-lg border border-slate-700/70 bg-slate-950/40"
                  >
                    <img
                      src={shot}
                      alt={`Screenshot ${index + 1}`}
                      className="h-20 w-full object-cover"
                    />
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "00:00";
  }

  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60)
    .toString()
    .padStart(2, "0");
  const secs = Math.floor(total % 60)
    .toString()
    .padStart(2, "0");

  return `${mins}:${secs}`;
}


