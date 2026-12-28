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
const MAX_CHAT_HISTORY = 100;

const DEFAULT_STUN = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

// Active connections: ws -> { name, nameKey, polite, joining, wasPresent, needsReset, chatToken }
// wasPresent: the peer already knows this user, so a drop while joining must still be announced
// needsReset: the peer's session changed while this user was away, so a silent resume is impossible
const clients = new Map();
// Disconnected users within grace window: nameKey -> { timer, name, polite, needsReset, chatToken }
const pendingLeaves = new Map();
// Failed join attempts per IP: ip -> { count, resetAt }
const failedJoinAttempts = new Map();
// Recent chat messages, so a user who drops can catch up. Cleared as soon as the room is empty.
const chatHistory = [];
let lastChatTime = 0;
// Random token -> time of the join it was issued for. A returning page proves with its token that it
// was in the room; without one the server hands out no earlier messages.
const chatTokens = new Map();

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

function clearChatIfRoomEmpty() {
  if (clients.size === 0 && pendingLeaves.size === 0) {
    chatHistory.length = 0;
    chatTokens.clear();
  }
}

// Once someone new takes the place of a user who left, that user must not get the new pair's messages
function forgetAbsentChatTokens() {
  const present = new Set([...clients.values(), ...pendingLeaves.values()].map((info) => info.chatToken));
  for (const token of chatTokens.keys()) {
    if (!present.has(token)) chatTokens.delete(token);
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
        ws.send(JSON.stringify({ type: 'error', code: 'rate-limited' }));
        return ws.close();
      }

      const name = asText(msg.name).trim().slice(0, 24);
      const nameKey = name.toLowerCase();
      const password = asText(msg.password);

      if (!name) {
        ws.send(JSON.stringify({ type: 'error', code: 'name-required' }));
        return ws.close();
      }
      if (!isValidPassword(password)) {
        recordFailedAttempt(clientIp);
        ws.send(JSON.stringify({ type: 'error', code: 'wrong-password' }));
        return ws.close();
      }

      failedJoinAttempts.delete(clientIp);

      let polite;
      let isSilentReconnect = false;
      let wasPresent = false;
      let needsReset = false;
      let displacedToken = null;

      // Replace any lingering socket registered under the same name
      for (const [oldWs, oldInfo] of clients.entries()) {
        if (oldInfo.nameKey === nameKey) {
          clients.delete(oldWs);
          polite = oldInfo.polite;
          wasPresent = !oldInfo.joining || oldInfo.wasPresent;
          needsReset = oldInfo.needsReset;
          displacedToken = oldInfo.chatToken;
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
        displacedToken = pending.chatToken;
        isSilentReconnect = Boolean(msg.reconnect);
      }

      // Enforce strict 2-participant room capacity synchronously
      if (clients.size + pendingLeaves.size >= MAX_USERS) {
        ws.send(JSON.stringify({ type: 'error', code: 'room-full' }));
        return ws.close();
      }

      const takesNewSlot = polite === undefined;
      if (takesNewSlot) {
        const other = Array.from(clients.values())[0] || Array.from(pendingLeaves.values())[0];
        polite = other ? !other.polite : true;
      } else {
        const activeOther = Array.from(clients.values())[0];
        if (activeOther && polite === activeOther.polite) {
          polite = !activeOther.polite;
        }
      }

      // Reserve the participant slot before awaiting external TURN API
      const participant = { name, nameKey, polite, joining: true, wasPresent, needsReset, chatToken: null };
      const isKnownPage = chatTokens.has(asText(msg.chatToken));
      if (isKnownPage) participant.chatToken = msg.chatToken;
      clients.set(ws, participant);
      if (takesNewSlot) {
        forgetAbsentChatTokens();
      } else if (displacedToken !== participant.chatToken) {
        chatTokens.delete(displacedToken); // A name proves nothing: only the token's own page may keep it
      }

      const { iceServers, turnEnabled } = await getIceServers();

      // Abort if the socket closed or was replaced while awaiting TURN credentials.
      // The 'close' handler releases the slot.
      if (ws.readyState !== 1 || clients.get(ws) !== participant) return;

      participant.joining = false;
      if (participant.needsReset) {
        isSilentReconnect = false;
        participant.needsReset = false; // This join is the reset; later drops may resume silently
      }
      if (!isKnownPage) {
        participant.chatToken = crypto.randomUUID();
        chatTokens.set(participant.chatToken, lastChatTime);
      }

      ws.send(
        JSON.stringify({
          type: 'joined',
          name,
          polite,
          iceServers,
          turnEnabled,
          reconnected: isSilentReconnect,
          chatToken: participant.chatToken,
        })
      );

      // Resend what a returning page missed, but never anything from before it first joined
      if (isKnownPage && typeof msg.lastChatTime === 'number') {
        const since = Math.max(chatTokens.get(participant.chatToken), msg.lastChatTime);
        for (const chat of chatHistory) {
          if (chat.time > since) ws.send(JSON.stringify(chat));
        }
      }

      if (isSilentReconnect) {
        // Signals relayed while this user was away were lost; ask the peer to resend
        sendToOther(ws, { type: 'peer-reconnected' });
      } else {
        markAbsentUsersForReset();
        sendToOther(ws, { type: 'peer-joined', name });
        broadcast({ type: 'system', event: 'joined', name });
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

      // Strictly increasing, so clients can use the time of the last message they saw as a cursor
      lastChatTime = Math.max(Date.now(), lastChatTime + 1);
      const chat = { type: 'chat', sender: sender.name, text, time: lastChatTime };
      chatHistory.push(chat);
      if (chatHistory.length > MAX_CHAT_HISTORY) chatHistory.shift();
      broadcast(chat);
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
      return;
    }

    // 5) The page is closing, so its media is gone for good: let the peer clear it at once.
    // The slot stays reserved for the grace period, but coming back takes a full rejoin.
    if (msg.type === 'leaving') {
      sender.needsReset = true;
      sendToOther(ws, { type: 'peer-left' });
    }
  });

  ws.on('close', () => {
    clearTimeout(joinTimer);
    const leaving = clients.get(ws);
    if (!leaving) return;

    clients.delete(ws);
    if (leaving.joining && !leaving.wasPresent) {
      clearChatIfRoomEmpty();
      return;
    }

    const existingPending = pendingLeaves.get(leaving.nameKey);
    if (existingPending) {
      clearTimeout(existingPending.timer);
    }

    const timer = setTimeout(() => {
      pendingLeaves.delete(leaving.nameKey);
      clearChatIfRoomEmpty();
      markAbsentUsersForReset();
      sendToOther(ws, { type: 'peer-left' });
      broadcast({ type: 'system', event: 'left', name: leaving.name });
      broadcastPresence();
    }, GRACE_MS);

    pendingLeaves.set(leaving.nameKey, {
      timer,
      name: leaving.name,
      polite: leaving.polite,
      needsReset: leaving.needsReset,
      chatToken: leaving.chatToken,
    });
  });
});

server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
