# VibeCast Room

Browser-based video player and watch-party app built with Next.js, React, and TypeScript.

## Features

- Play local video files
- Load remote video URLs
- Stream HLS (`.m3u8`) with `hls.js` fallback
- Stream DASH (`.mpd`) with `dashjs`
- Playback controls: play/pause, seek, volume, mute, playback speed, fullscreen, PiP
- Subtitle upload (`.srt`, `.vtt`)
- Screenshot capture and gallery
- Keyboard shortcuts (`Space`, `F`, `M`, arrow keys, `J`, `L`)
- Watch party rooms with presence and host/member roles
- Host controls (`Pause All`, `Play All`, `Sync Now`)
- Permission controls (lock playback control, media sharing)
- Chat, emoji reactions, and polls
- In-room video call (WebRTC camera + microphone)
- Smart sync heartbeat/drift correction
- WebRTC peer-to-peer media transfer with progress tracking
- Optional room passcode protection

## Tech Stack

- Next.js 16 App Router
- React 19
- TypeScript
- Tailwind CSS
- `hls.js` and `dashjs`
- SSE + WebRTC for watch-party signaling and media exchange

## Getting Started

1. Install dependencies:

```bash
npm install
```

2. Start development server:

```bash
npm run dev
```

3. Open:

```text
http://localhost:3000
```

## Available Scripts

- `npm run dev` - Start Next.js in development mode
- `npm run build` - Build for production
- `npm run start` - Start production server (after build)
- `npm run lint` - Run ESLint
- `npm run party:server` - Run standalone watch-party server (`watch-party/server.mjs`)

## Environment Variables

Create `.env.local` for client/server configuration.

### App + Party Client

- `NEXT_PUBLIC_PARTY_SERVER_URL` (default: `/api/watch-party`)
- `NEXT_PUBLIC_TURN_URL`
- `NEXT_PUBLIC_TURN_USERNAME`
- `NEXT_PUBLIC_TURN_CREDENTIAL`
- `WATCH_PARTY_ALLOWED_ORIGINS` (comma-separated allowed browser origins for CORS, optional)

### Standalone Watch-Party Server (`npm run party:server`)

- `PORT` (default: `8787`)
- `MEDIA_DIR` (default: `watch-party/uploads`)

## Watch-Party Backend Options

### 1) Built-in Next.js API (recommended)

Uses routes under `src/app/api/watch-party/*`.
This is the default and supports the current room, permission, chat, reaction, poll, and media upload flows.

### 2) Standalone Node server

Run with `npm run party:server`, then set:

```bash
NEXT_PUBLIC_PARTY_SERVER_URL=http://localhost:8787
```

The standalone server is useful for separate deployment and upload streaming, but its message handling is more limited than the in-app Next.js API routes.

## Messaging Protocol (Advanced)

`watch-party` uses a secure 3-step flow:

1. `POST /api/watch-party/join` issues `streamToken` + `accessToken`
2. `GET /api/watch-party/events?roomId=...&peerId=...&streamToken=...` opens SSE stream
3. `POST /api/watch-party/message` uses `X-WatchParty-Token: <accessToken>`

Media routes are also protected:

- `POST /api/watch-party/upload` requires `X-WatchParty-Token`
- `GET /api/watch-party/media/:id?roomId=...&accessToken=...` requires tokenized access

Base message envelope:

```json
{
  "type": "sync-action",
  "roomId": "vcast-abc123",
  "fromPeerId": "peer-1"
}
```

### Message Groups

- Playback sync: `sync-action`, `sync-snapshot`, `sync-heartbeat`, `sync-request`
- Media share/transfer: `media-share`, `p2p-file-announce`, `p2p-file-request`, `webrtc-offer`, `webrtc-answer`, `webrtc-ice`
- Video call signaling: `call-offer`, `call-answer`, `call-ice`, `call-end`
- Social: `chat-message`, `reaction`, `poll-create`, `poll-vote`
- Permissions/admin: `permission-update`, `host-command`
- Presence: `presence` (server broadcast)

### Server-side Rules

- Sender identity is server-bound to access token (client `fromPeerId` is overwritten)
- Host-only message types: `permission-update`, `host-command`, `poll-create`
- Playback control permission required: `sync-action`, `sync-snapshot`, `sync-heartbeat`
- Media share permission required: `p2p-file-announce`, `media-share`
- Room key is exchanged via `POST /join` body (not URL query)
- Basic in-memory request rate limiting is enabled for join/events/message/upload/media
- Invalid envelope or unsupported type returns `4xx` with JSON error

### Example Messages

```json
{
  "type": "chat-message",
  "roomId": "vcast-abc123",
  "fromPeerId": "peer-7",
  "fromName": "Guest-a1b2",
  "text": "Start in 10s",
  "sentAt": 1774910400000
}
```

```json
{
  "type": "host-command",
  "roomId": "vcast-abc123",
  "fromPeerId": "peer-host",
  "command": "sync-now",
  "sentAt": 1774910405000
}
```

## Project Structure

- `src/app/page.tsx` - Main route entry
- `src/components/VideoPlayer.tsx` - Player UI and watch-party logic
- `src/lib/watchPartyClient.ts` - Party client stream/message helpers
- `src/lib/server/watchPartyStore.ts` - In-memory room, host, permission, and media state
- `src/app/api/watch-party/*` - SSE, message, upload, media, and health endpoints
- `watch-party/server.mjs` - Optional standalone signaling/upload server

## Notes

- Browser codec support depends on the user's browser. Not all formats supported by desktop media players are playable in-browser.
- Legacy Vite placeholder files still exist (`vite.config.ts`, `src/main.tsx`), but the app runs on Next.js.
