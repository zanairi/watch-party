# Private Watch Party (WebRTC + Docker + Cloudflare Tunnel)

A lightweight, self-hosted, two-person watch party web application featuring password-gated access, real-time text chat, voice/video calling, and simultaneous screen sharing with audio—designed for zero monthly hosting cost, with no accounts and no stored data.

> The user interface follows the browser language: Turkish for Turkish browsers, English for everyone else. Code and documentation are in English.

## Screenshots

![Desktop view: a shared movie screen, two webcam feeds, call controls, and the chat panel](docs/screenshots/desktop.jpg)

| Sign in | Watching on a phone | Split-view chat |
| :---: | :---: | :---: |
| <img src="docs/screenshots/mobile-login.png" width="250" alt="Mobile sign-in screen asking for a name and the room password"> | <img src="docs/screenshots/mobile-room.png" width="250" alt="Mobile room with the shared screen above both webcam feeds"> | <img src="docs/screenshots/mobile-chat.png" width="250" alt="Mobile split view with the shared screen on top and the chat below"> |

<sub>Captured from the running app with two connected browsers. The movie scene and webcam feeds are illustrated placeholders.</sub>

## Architecture

```mermaid
flowchart LR
  A["Client A (Browser)"] <-->|"WSS Signaling & Chat"| T["Cloudflare Tunnel (HTTPS)"]
  B["Client B (Browser)"] <-->|"WSS Signaling & Chat"| T
  T <-->|"Docker Internal Network"| S["Node.js Server (Express + ws)"]
  S -.->|"24h Ephemeral TURN Credentials"| CF["Cloudflare Realtime TURN API"]
  A <-->|"Encrypted WebRTC Media (P2P / TURN)"| B
```

- **Control Plane (Signaling & Chat):** Runs inside a lightweight Node.js (`Express` + `ws`) Docker container exposed via a `cloudflared` tunnel over HTTPS/WSS—no router port forwarding or VPS required.
- **Media Plane (Video, Voice & Screen Share):** Streams directly between browsers via encrypted peer-to-peer **WebRTC**, bypassing the Node.js server completely once signaling finishes.

## Key Features

- **Password-Gated 2-User Room:** Enforces a strict 2-participant cap with fail-fast environment password validation and ephemeral in-memory state (no database or stored chat logs).
- **Simultaneous Multi-Stream WebRTC:** Streams webcam/microphone (`getUserMedia`) and tab/system audio screen sharing (`getDisplayMedia`) concurrently on the same `RTCPeerConnection` without replacing the camera feed.
- **Perfect Negotiation:** Assigns deterministic `polite` / `impolite` peer roles so simultaneous camera toggles, refreshes, and mid-call screen shares negotiate cleanly without offer collisions.
- **CGNAT Traversal via Dynamic TURN:** Fetches short-lived (24h TTL) Cloudflare Realtime TURN credentials server-side only after room authentication, keeping API tokens strictly out of client code.
- **Resilient Connection Lifecycle:** Combines 20-second server-side native `ws.ping()` heartbeats, a 10-second disconnect grace period, ghost-socket deduplication (`isAlive` + same-name session replacement), and WebSocket auto-reconnect decoupled from active WebRTC media streams. After a reconnect, both peers replay pending offers and screen-share state, and the server resends the chat messages missed during the drop from a small in-memory buffer that is cleared when the room empties.
- **Mobile & iOS Safari Optimization:** Engineered for low thermal load and seamless mobile UX—disables live-video `backdrop-filter` compositing on touch devices, caps webcam encoding (480p / 24fps / 500 kbps) while keeping screen sharing crisp (30fps / 3 Mbps, `contentHint = 'motion'`), and implements Split-View mobile chat, `visualViewport` keyboard handling, `16px` anti-zoom inputs, `safe-area` insets, and `webkitEnterFullscreen` fallback.

## AI Assistance and Manual Testing

I built this project with AI assistance (Claude Code) and used it as leverage, mainly for the things I did not know I was missing.

- **What the AI did:** helped write the code, prepared the latest checklist of test cases from the code, found the causes of the bugs, wrote the fixes, and checked each fix before I tested it again.
- **What I did by hand:** ran the tests myself on a Windows PC (Opera), an Android phone (Chrome), and an iPhone, wrote down what I saw, and repeated the failed cases after the fixes. The results below come from these manual tests, not from automated or AI-run ones.

The first three problems in the table came up in my own testing before that checklist existed. In the latest round I ran 20 of the 21 planned cases; six showed a problem, and all six passed when I repeated them after the fixes.

| Problem found | Cause | Fix |
| --- | --- | --- |
| Calls dropped by themselves after 5–10 minutes, or when switching to another tab | The app ended the WebRTC call whenever the signaling WebSocket closed | Added heartbeats, automatic reconnect, and a 10-second grace period; the call now keeps running while the WebSocket reconnects |
| iPhone overheated and the page stuttered | Blur effects were drawn over live video, and the camera had no resolution, frame rate, or bitrate limit | Removed the blur on touch devices and capped the camera at 480p / 24 fps / 500 kbps |
| When the camera and microphone could not be opened, the message was the same whatever the reason | The code never looked at the type of the error | Separate messages for denied, busy, missing, unsupported, and insecure-page cases |
| A blocked camera was reported as "busy or not found" | The microphone-only fallback ignored why the camera had failed | The message now follows the actual camera error |
| On phones, error messages went unnoticed | They were written only to the chat panel, which is closed by default on small screens | Errors now also appear on the main screen while the chat is closed |
| After allowing the camera mid-call, it stayed off until a page refresh | Joining without a camera disabled the camera button for the rest of the call | The button now asks for the camera again and adds it to the running call |
| Chat messages sent while the other person was offline were lost | The server only forwarded messages to users connected at that moment | The server keeps the last 100 messages in memory while the room is in use and resends the missed ones |
| The last frame of a shared screen stayed on the other side after the sharer refreshed | The other side was told only after the 10-second reconnect grace period ran out | The closing page now announces that it is leaving, so the frame is cleared at once |
| Reading older chat messages was interrupted by every new one | The chat always scrolled to the bottom | It now scrolls only if the reader is already at the bottom |

These cases passed on the first try:

- **Network:** switching from Wi-Fi to mobile data mid-call (back in about 10 seconds without a refresh), calls between two different networks, and a server restart during a call
- **Screen sharing:** both people sharing at once, leaving full screen on iPhone, and sharing system audio without echo
- **Access and security:** a third person is refused, a second sign-in with the same name replaces the first, 10 wrong passwords within a minute block further attempts until that minute is over, HTML in chat is shown as plain text, and `.env` and `server.js` cannot be opened from the browser

Not tested yet: a full two-hour film.

## Tech Stack

- **Backend:** Node.js 24, Express, `ws` (WebSocket)
- **Frontend:** Vanilla HTML, CSS, JavaScript, WebRTC API
- **Infrastructure & Networking:** Docker, Docker Compose, Cloudflare Tunnel (`cloudflared`), Google STUN, Cloudflare Realtime TURN

## Quick Start

1. **Clone the repository:**
   ```bash
   git clone https://github.com/zanairi/watch-party.git
   cd watch-party
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set a strong `ROOM_PASSWORD` (and optional Cloudflare TURN credentials for strict NAT/CGNAT networks):
   ```bash
   cp .env.example .env
   ```
   The server refuses to start while `ROOM_PASSWORD` is empty or still set to the example placeholder.

3. **Start the application and HTTPS tunnel:**
   ```bash
   docker compose up --build -d
   ```

4. **Retrieve your live HTTPS link:**
   ```bash
   docker logs watch-party-tunnel
   ```
   Open the generated `https://*.trycloudflare.com` URL in Chrome, Edge, or Safari. *(For sharing tab/system audio, use Chrome or Edge on desktop.)*

5. **Shut down cleanly:**
   ```bash
   docker compose down
   ```

## Security & Privacy Notes

- Secrets (`ROOM_PASSWORD`, `CF_TURN_KEY_ID`, `CF_TURN_API_TOKEN`) live strictly in `.env`, which is excluded via `.gitignore`.
- No database is used; room membership and messages exist only in memory for the duration of the session.
- Media streams are encrypted between the two browsers via WebRTC (DTLS/SRTP); a TURN relay only sees encrypted packets.
- Chat and signaling use HTTPS/WSS but are not end-to-end encrypted: they are readable by the Cloudflare Tunnel and by the self-hosted server.
