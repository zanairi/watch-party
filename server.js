const crypto = require('crypto');
const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  maxPayload: 64 * 1024, // 64 KB max frame size
});

const PORT = process.env.PORT || 3000;
const ROOM_PASSWORD = (process.env.ROOM_PASSWORD || '').trim();
if (!ROOM_PASSWORD) {
  console.error('ERROR: ROOM_PASSWORD environment variable is required. See .env.example.');
  process.exit(1);
}
if (ROOM_PASSWORD === 'replace_with_a_strong_random_password') {
  console.error('ERROR: ROOM_PASSWORD still has the public .env.example placeholder. Set your own password.');
  process.exit(1);
}
const ROOM_PASSWORD_HASH = crypto.createHash('sha256').update(ROOM_PASSWORD, 'utf8').digest();

const CF_TURN_KEY_ID = (process.env.CF_TURN_KEY_ID || '').trim();
const CF_TURN_API_TOKEN = (process.env.CF_TURN_API_TOKEN || '').trim();
const MAX_USERS = 2;
const GRACE_MS = 10000; // 10-second disconnect grace period
const HEARTBEAT_MS = 20000;
const JOIN_TIMEOUT_MS = 15000; // Drop sockets that never authenticate
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const MAX_FAILED_ATTEMPTS = 10;

const DEFAULT_STUN = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

// Active connections: ws -> { name, nameKey, polite, joining, wasPresent, needsReset }
// wasPresent: the peer already knows this user, so a drop while joining must still be announced
// needsReset: the peer's session changed while this user was away, so a silent resume is impossible
const clients = new Map();
// Disconnected users within grace window: nameKey -> { timer, name, polite, needsReset }
const pendingLeaves = new Map();
// Failed join attempts per IP: ip -> { count, resetAt }
const failedJoinAttempts = new Map();

function isValidPassword(candidate) {
  const candidateHash = crypto.createHash('sha256').update(String(candidate), 'utf8').digest();
  return crypto.timingSafeEqual(candidateHash, ROOM_PASSWORD_HASH);
}

// Non-string client values become '' so String() coercion can never throw
function asText(value) {
  return typeof value === 'string' ? value : '';
}

function getClientIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return cfIp.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const entry = failedJoinAttempts.get(ip);
  if (!entry) return false;
  if (Date.now() >= entry.resetAt) {
    failedJoinAttempts.delete(ip);
    return false;
  }
  return entry.count >= MAX_FAILED_ATTEMPTS;
}

function recordFailedAttempt(ip) {
  const now = Date.now();
  const entry = failedJoinAttempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    failedJoinAttempts.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function getActiveUsers() {
  const users = [];
  for (const info of clients.values()) {
    if (!info.joining) {
      users.push(info.name);
    }
  }
  return users;
}

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.json({ status: 'ok', online: getActiveUsers().length });
});

// Probe client connections every 20s and sweep expired rate-limit records
setInterval(() => {
  for (const clientWs of wss.clients) {
    if (clientWs.isAlive === false) {
      clientWs.terminate();
      continue;
    }
    clientWs.isAlive = false;
    clientWs.ping();
  }

  const now = Date.now();
  for (const [ip, entry] of failedJoinAttempts.entries()) {
    if (now >= entry.resetAt) {
      failedJoinAttempts.delete(ip);
    }
  }
}, HEARTBEAT_MS);

async function getIceServers() {
  if (!CF_TURN_KEY_ID || !CF_TURN_API_TOKEN) {
    return { iceServers: DEFAULT_STUN, turnEnabled: false };
  }

  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${CF_TURN_KEY_ID}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CF_TURN_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: 86400 }),
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!res.ok) throw new Error(`TURN HTTP ${res.status}`);
    const data = await res.json();
    const cfServers = Array.isArray(data.iceServers)
      ? data.iceServers
      : data.iceServers
      ? [data.iceServers]
      : [];

    if (!cfServers.length) throw new Error('Empty ICE server response');
    return { iceServers: [...DEFAULT_STUN, ...cfServers], turnEnabled: true };
  } catch (err) {
    console.error('Failed to fetch Cloudflare TURN credentials, falling back to STUN:', err.message);
    return { iceServers: DEFAULT_STUN, turnEnabled: false };
  }
}

function broadcast(payload) {
  const data = JSON.stringify(payload);
  for (const [clientWs, info] of clients.entries()) {
    if (!info.joining && clientWs.readyState === 1) {
      clientWs.send(data);
    }
  }
}

function sendToOther(senderWs, payload) {
  const data = JSON.stringify(payload);
  for (const [clientWs, info] of clients.entries()) {
    if (clientWs !== senderWs && !info.joining && clientWs.readyState === 1) {
      clientWs.send(data);
    }
  }
}

// Users who are away or mid-join miss peer-joined/peer-left; make them do a full rejoin
function markAbsentUsersForReset() {
  for (const pending of pendingLeaves.values()) {
    pending.needsReset = true;
  }
  for (const info of clients.values()) {
    if (info.joining) info.needsReset = true;
  }
}

function broadcastPresence() {
  const users = getActiveUsers();
  broadcast({ type: 'presence', count: users.length, users });
}

wss.on('error', (err) => {
  console.error('WebSocket server error:', err.message);
});

wss.on('connection', (ws, req) => {
  ws.on('error', (err) => {
    console.warn('WebSocket client error:', err.message);
  });

  const clientIp = getClientIp(req);
  ws.isAlive = true;

  const joinTimer = setTimeout(() => {
    if (!clients.has(ws)) ws.terminate();
  }, JOIN_TIMEOUT_MS);

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', async (raw) => {
    ws.isAlive = true;

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    // Valid JSON may still be null or a primitive
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ping') {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'pong' }));
      return;
    }

    // 1) Room authentication, ghost session replacement, and slot reservation
    if (msg.type === 'join') {
      if (clients.has(ws)) return;

      if (isRateLimited(clientIp)) {
        ws.send(
          JSON.stringify({
            type: 'error',
            message: 'Çok fazla başarısız deneme. Lütfen 1 dakika bekleyin.',
          })
        );
        return ws.close();
      }

      const name = asText(msg.name).trim().slice(0, 24);
      const nameKey = name.toLowerCase();
      const password = asText(msg.password);

      if (!name) {
        ws.send(JSON.stringify({ type: 'error', message: 'Lütfen bir isim yaz.' }));
        return ws.close();
      }
      if (!isValidPassword(password)) {
        recordFailedAttempt(clientIp);
        ws.send(JSON.stringify({ type: 'error', message: 'Oda şifresi hatalı.' }));
        return ws.close();
      }

      failedJoinAttempts.delete(clientIp);

      let polite;
      let isSilentReconnect = false;
      let wasPresent = false;
      let needsReset = false;

      // Replace any lingering socket registered under the same name
      for (const [oldWs, oldInfo] of clients.entries()) {
        if (oldInfo.nameKey === nameKey) {
          clients.delete(oldWs);
          polite = oldInfo.polite;
          wasPresent = !oldInfo.joining || oldInfo.wasPresent;
          needsReset = oldInfo.needsReset;
          isSilentReconnect = Boolean(msg.reconnect);
          try {
            oldWs.close(4000, 'Session replaced');
          } catch {}
          setTimeout(() => {
            if (oldWs.readyState !== 3) {
              oldWs.terminate();
            }
          }, 1000).unref();
          break;
        }
      }

      // Reclaim slot if the same user is within the 10-second reconnect grace period
      if (pendingLeaves.has(nameKey)) {
        const pending = pendingLeaves.get(nameKey);
        clearTimeout(pending.timer);
        pendingLeaves.delete(nameKey);
        polite = pending.polite;
        wasPresent = true;
        needsReset = pending.needsReset;
        isSilentReconnect = Boolean(msg.reconnect);
      }

      // Enforce strict 2-participant room capacity synchronously
      if (clients.size + pendingLeaves.size >= MAX_USERS) {
        ws.send(JSON.stringify({ type: 'error', message: 'Oda dolu (en fazla 2 kişi).' }));
        return ws.close();
      }

      if (polite === undefined) {
        const other = Array.from(clients.values())[0] || Array.from(pendingLeaves.values())[0];
        polite = other ? !other.polite : true;
      } else {
        const activeOther = Array.from(clients.values())[0];
        if (activeOther && polite === activeOther.polite) {
          polite = !activeOther.polite;
        }
      }

      // Reserve the participant slot before awaiting external TURN API
      const participant = { name, nameKey, polite, joining: true, wasPresent, needsReset };
      clients.set(ws, participant);

      const { iceServers, turnEnabled } = await getIceServers();

      // Abort if the socket closed or was replaced while awaiting TURN credentials.
      // The 'close' handler releases the slot.
      if (ws.readyState !== 1 || clients.get(ws) !== participant) return;

      participant.joining = false;
      if (participant.needsReset) isSilentReconnect = false;

      ws.send(
        JSON.stringify({
          type: 'joined',
          name,
          polite,
          iceServers,
          turnEnabled,
          reconnected: isSilentReconnect,
        })
      );

      if (isSilentReconnect) {
        // Signals relayed while this user was away were lost; ask the peer to resend
        sendToOther(ws, { type: 'peer-reconnected' });
      } else {
        markAbsentUsersForReset();
        sendToOther(ws, { type: 'peer-joined', name });
        broadcast({ type: 'system', text: `${name} odaya katıldı.` });
      }
      broadcastPresence();
      return;
    }

    const sender = clients.get(ws);
    if (!sender || sender.joining) return;

    // 2) Real-time text chat message
    if (msg.type === 'chat') {
      const text = asText(msg.text).trim().slice(0, 1000);
      if (!text) return;

      broadcast({ type: 'chat', sender: sender.name, text, time: Date.now() });
      return;
    }

    // 3) WebRTC signaling envelope (SDP & ICE candidates)
    if (msg.type === 'signal') {
      sendToOther(ws, {
        type: 'signal',
        description: msg.description || null,
        candidate: msg.candidate || null,
      });
      return;
    }

    // 4) Screen-sharing stream metadata
    if (msg.type === 'screen-meta') {
      sendToOther(ws, {
        type: 'screen-meta',
        streamId: msg.streamId || null,
        active: Boolean(msg.active),
        sharer: sender.name,
      });
    }
  });

  ws.on('close', () => {
    clearTimeout(joinTimer);
    const leaving = clients.get(ws);
    if (!leaving) return;

    clients.delete(ws);
    if (leaving.joining && !leaving.wasPresent) return;

    const existingPending = pendingLeaves.get(leaving.nameKey);
    if (existingPending) {
      clearTimeout(existingPending.timer);
    }

    const timer = setTimeout(() => {
      pendingLeaves.delete(leaving.nameKey);
      markAbsentUsersForReset();
      sendToOther(ws, { type: 'peer-left' });
      broadcast({ type: 'system', text: `${leaving.name} odadan ayrıldı.` });
      broadcastPresence();
    }, GRACE_MS);

    pendingLeaves.set(leaving.nameKey, {
      timer,
      name: leaving.name,
      polite: leaving.polite,
      needsReset: leaving.needsReset,
    });
  });
});

server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
