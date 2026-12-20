const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3000;
const ROOM_PASSWORD = process.env.ROOM_PASSWORD || 'bizim-gizli-sifre-2026';
const CF_TURN_KEY_ID = (process.env.CF_TURN_KEY_ID || '').trim();
const CF_TURN_API_TOKEN = (process.env.CF_TURN_API_TOKEN || '').trim();
const MAX_USERS = 2;
const GRACE_MS = 10000; // 10 saniye anlık kopma hoşgörüsü

const DEFAULT_STUN = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

// Aktif kullanıcılar: ws -> { name, nameKey, polite }
const clients = new Map();
// Anlık kopup geri dönmesi beklenenler: nameKey -> { timer, name, polite }
const pendingLeaves = new Map();

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.json({ status: 'ok', online: clients.size });
});

// Her 20 saniyede bir nabız yokla; cevap vermeyen hayalet bağlantıyı temizle
setInterval(() => {
  for (const clientWs of wss.clients) {
    if (clientWs.isAlive === false) {
      clientWs.terminate();
      continue;
    }
    clientWs.isAlive = false;
    clientWs.ping();
  }
}, 20000);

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

    if (!cfServers.length) throw new Error('Boş ICE yanıtı');
    return { iceServers: [...DEFAULT_STUN, ...cfServers], turnEnabled: true };
  } catch (err) {
    console.error('Cloudflare TURN alınamadı, STUN ile devam ediliyor:', err.message);
    return { iceServers: DEFAULT_STUN, turnEnabled: false };
  }
}

function broadcast(payload) {
  const data = JSON.stringify(payload);
  for (const clientWs of clients.keys()) {
    if (clientWs.readyState === 1) {
      clientWs.send(data);
    }
  }
}

function sendToOther(senderWs, payload) {
  const data = JSON.stringify(payload);
  for (const clientWs of clients.keys()) {
    if (clientWs !== senderWs && clientWs.readyState === 1) {
      clientWs.send(data);
    }
  }
}

function broadcastPresence() {
  const users = Array.from(clients.values()).map((u) => u.name);
  broadcast({ type: 'presence', count: users.length, users });
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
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

    if (msg.type === 'ping') {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'pong' }));
      return;
    }

    // 1) Odaya giriş, hayalet oturum temizliği ve şifre kontrolü
    if (msg.type === 'join') {
      const name = String(msg.name || '').trim().slice(0, 24);
      const nameKey = name.toLowerCase();
      const password = String(msg.password || '');

      if (!name) {
        ws.send(JSON.stringify({ type: 'error', message: 'Lütfen bir isim yaz.' }));
        return ws.close();
      }
      if (password !== ROOM_PASSWORD) {
        ws.send(JSON.stringify({ type: 'error', message: 'Oda şifresi hatalı.' }));
        return ws.close();
      }

      let polite;
      let isSilentReconnect = false;

      // Aynı isimle içeride kalmış eski hayalet bağlantı varsa anında temizle
      for (const [oldWs, oldInfo] of clients.entries()) {
        if (oldInfo.nameKey === nameKey) {
          clients.delete(oldWs);
          oldWs.terminate();
          polite = oldInfo.polite;
          isSilentReconnect = Boolean(msg.reconnect);
          break;
        }
      }

      // Aynı isim 10 saniyelik bekleme listesindeyse geri al
      if (pendingLeaves.has(nameKey)) {
        const pending = pendingLeaves.get(nameKey);
        clearTimeout(pending.timer);
        pendingLeaves.delete(nameKey);
        polite = pending.polite;
        isSilentReconnect = Boolean(msg.reconnect);
      }

      // Gerçek kontenjan kontrolü (en fazla 2 farklı kişi)
      if (clients.size + pendingLeaves.size >= MAX_USERS) {
        ws.send(JSON.stringify({ type: 'error', message: 'Oda dolu (en fazla 2 kişi).' }));
        return ws.close();
      }

      if (polite === undefined) {
        const existing = Array.from(clients.values())[0];
        polite = existing ? !existing.polite : true;
      }

      const { iceServers, turnEnabled } = await getIceServers();
      clients.set(ws, { name, nameKey, polite });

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

      if (!isSilentReconnect) {
        sendToOther(ws, { type: 'peer-joined', name });
        broadcast({ type: 'system', text: `${name} odaya katıldı.` });
      }
      broadcastPresence();
      return;
    }

    const sender = clients.get(ws);
    if (!sender) return;

    // 2) Anlık yazılı sohbet mesajı
    if (msg.type === 'chat') {
      const text = String(msg.text || '').trim().slice(0, 1000);
      if (!text) return;

      const time = new Date().toLocaleTimeString('tr-TR', {
        hour: '2-digit',
        minute: '2-digit',
      });

      broadcast({ type: 'chat', sender: sender.name, text, time });
      return;
    }

    // 3) WebRTC sinyalleşme zarfları
    if (msg.type === 'signal') {
      sendToOther(ws, {
        type: 'signal',
        description: msg.description || null,
        candidate: msg.candidate || null,
      });
      return;
    }

    // 4) Ekran paylaşımı akış etiketi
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
    const leaving = clients.get(ws);
    if (!leaving) return;

    clients.delete(ws);

    const timer = setTimeout(() => {
      pendingLeaves.delete(leaving.nameKey);
      sendToOther(ws, { type: 'peer-left' });
      broadcast({ type: 'system', text: `${leaving.name} odadan ayrıldı.` });
      broadcastPresence();
    }, GRACE_MS);

    pendingLeaves.set(leaving.nameKey, {
      timer,
      name: leaving.name,
      polite: leaving.polite,
    });
  });
});

server.listen(PORT, () => {
  console.log(`Sunucu http://localhost:${PORT} adresinde çalışıyor.`);
});
