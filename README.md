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
- **Resilient Connection Lifecycle:** Combines 20-second server-side native `ws.ping()` heartbeats, a 10-second disconnect grace period, ghost-socket deduplication (`isAlive` + same-name session replacement), and WebSocket auto-reconnect decoupled from active WebRTC media streams. After a reconnect, both peers replay pending offers and screen-share state, so signals lost during the drop are recovered.
- **Mobile & iOS Safari Optimization:** Engineered for low thermal load and seamless mobile UX—disables live-video `backdrop-filter` compositing on touch devices, caps webcam encoding (480p / 24fps / 500 kbps) while keeping screen sharing crisp (30fps / 3 Mbps, `contentHint = 'motion'`), and implements Split-View mobile chat, `visualViewport` keyboard handling, `16px` anti-zoom inputs, `safe-area` insets, and `webkitEnterFullscreen` fallback.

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
