const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3000;
const ROOM_PASSWORD = process.env.ROOM_PASSWORD || 'bizim-gizli-sifre-2026';
const MAX_USERS = 2;

// Odaya kabul edilmiş kullanıcılar: ws -> { name, polite }
const clients = new Map();

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.json({ status: 'ok', online: clients.size });
});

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
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    // 1) Odaya giriş ve şifre kontrolü
    if (msg.type === 'join') {
      const name = String(msg.name || '').trim().slice(0, 24);
      const password = String(msg.password || '');

      if (!name) {
        ws.send(JSON.stringify({ type: 'error', message: 'Lütfen bir isim yaz.' }));
        return ws.close();
      }
      if (password !== ROOM_PASSWORD) {
        ws.send(JSON.stringify({ type: 'error', message: 'Oda şifresi hatalı.' }));
        return ws.close();
      }
      if (clients.size >= MAX_USERS) {
        ws.send(JSON.stringify({ type: 'error', message: 'Oda dolu (en fazla 2 kişi).' }));
        return ws.close();
      }

      const existing = Array.from(clients.values())[0];
      const polite = existing ? !existing.polite : true;

      clients.set(ws, { name, polite });
      ws.send(JSON.stringify({ type: 'joined', name, polite }));
      sendToOther(ws, { type: 'peer-joined', name });
      broadcast({ type: 'system', text: `${name} odaya katıldı.` });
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

    // 3) WebRTC sinyalleşme zarfları (offer, answer, ice)
    if (msg.type === 'signal') {
      sendToOther(ws, {
        type: 'signal',
        description: msg.description || null,
        candidate: msg.candidate || null,
      });
      return;
    }

    // 4) Ekran paylaşımı akış etiketi (hangi akış ekran, hangisi kamera?)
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
    if (leaving) {
      clients.delete(ws);
      sendToOther(ws, { type: 'peer-left' });
      broadcast({ type: 'system', text: `${leaving.name} odadan ayrıldı.` });
      broadcastPresence();
    }
  });
});

server.listen(PORT, () => {
  console.log(`Sunucu http://localhost:${PORT} adresinde çalışıyor.`);
});
