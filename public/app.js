let ws = null;
let myName = '';
let isPolite = false;
let lastCredentials = null;
let pingTimer = null;
let awaitingPong = false;
let reconnectTimer = null;
let lastChatTime = 0; // Time of the last chat message seen, sent on reconnect to get the missed ones
let chatToken = null; // Proves to the server that this page was in the room

// WebRTC state
let pc = null;
let localStream = null;
let screenStream = null;
let screenSenders = [];
let remoteScreenStreamId = null;
let remoteScreenLabel = '';
const remoteStreams = new Map();
let makingOffer = false;
let ignoreOffer = false;
let signalQueue = Promise.resolve();
let pendingCandidates = [];

const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const loginScreen = document.getElementById('login-screen');
const roomScreen = document.getElementById('room-screen');
const stageEl = document.getElementById('stage');
const loginForm = document.getElementById('login-form');
const loginSubmitBtn = loginForm.querySelector('button[type="submit"]');
const loginError = document.getElementById('login-error');
const onlineStatus = document.getElementById('online-status');
const connBadge = document.getElementById('conn-badge');
const messagesEl = document.getElementById('messages');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const noticeEl = document.getElementById('notice');

const localVideo = document.getElementById('local-video');
const remoteVideo = document.getElementById('remote-video');
const localLabel = document.getElementById('local-label');
const remoteLabel = document.getElementById('remote-label');

const screenBox = document.getElementById('screen-box');
const screenVideo = document.getElementById('screen-video');
const screenLabel = document.getElementById('screen-label');
const screenVolume = document.getElementById('screen-volume');
const volumeLabel = document.getElementById('volume-label');
const fullscreenBtn = document.getElementById('fullscreen-btn');

const startCallBtn = document.getElementById('start-call-btn');
const toggleMicBtn = document.getElementById('toggle-mic-btn');
const toggleCamBtn = document.getElementById('toggle-cam-btn');
const shareScreenBtn = document.getElementById('share-screen-btn');

const toggleChatBtn = document.getElementById('toggle-chat-btn');
const closeChatBtn = document.getElementById('close-chat-btn');
const mobileQuery = window.matchMedia('(max-width: 900px)');
let isChatOpen = !mobileQuery.matches;
let isChatAtBottom = true;
let noticeTimer = null;

function scrollChatToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
  isChatAtBottom = true;
}

messagesEl.addEventListener('scroll', () => {
  const distance = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
  isChatAtBottom = distance < 60;
});

function updateAppHeight() {
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty('--app-height', `${vh}px`);
  if (roomScreen.style.display === 'flex' && window.scrollY !== 0) {
    window.scrollTo(0, 0);
  }
  if (isChatOpen && isChatAtBottom) {
    scrollChatToBottom();
  }
}

updateAppHeight();

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', updateAppHeight);
  window.visualViewport.addEventListener('scroll', () => {
    if (roomScreen.style.display === 'flex' && window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
  });
}
window.addEventListener('resize', updateAppHeight);
window.addEventListener('orientationchange', updateAppHeight);

function setBtnMeta(btn, label) {
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.dataset.tooltip = label;
}

function setStartCallUI(active) {
  startCallBtn.classList.toggle('is-active', active);
  startCallBtn.disabled = active;
  setBtnMeta(startCallBtn, t(active ? 'call.active' : 'call.start'));
}

function setMicUI(enabled) {
  toggleMicBtn.classList.toggle('off', !enabled);
  setBtnMeta(toggleMicBtn, t(enabled ? 'mic.on' : 'mic.off'));
}

function setCamUI(enabled) {
  toggleCamBtn.classList.toggle('off', !enabled);
  setBtnMeta(toggleCamBtn, t(enabled ? 'cam.on' : 'cam.off'));
}

// A video element keeps its last frame when its video track goes away. Hiding it reveals the
// placeholder behind it, and its audio keeps playing.
function syncVideoVisibility(videoEl) {
  const hasVideo = videoEl.srcObject?.getVideoTracks().length > 0;
  videoEl.style.visibility = hasVideo ? '' : 'hidden';
}

function setShareUI(sharing) {
  shareScreenBtn.classList.toggle('off', sharing);
  shareScreenBtn.classList.toggle('share', !sharing);
  setBtnMeta(shareScreenBtn, t(sharing ? 'screen.stop' : 'screen.share'));
}

function setConnState(state, text) {
  connBadge.textContent = text;
  connBadge.dataset.state = state;
}

function setChatOpen(open) {
  isChatOpen = Boolean(open);
  roomScreen.classList.toggle('chat-open', isChatOpen);
  toggleChatBtn.classList.toggle('active', isChatOpen);
  toggleChatBtn.setAttribute('aria-expanded', String(isChatOpen));
  if (isChatOpen) {
    toggleChatBtn.classList.remove('has-unread');
    hideNotice();
    scrollChatToBottom();
  }
}

setChatOpen(isChatOpen);

toggleChatBtn.addEventListener('click', () => {
  setChatOpen(!isChatOpen);
});

closeChatBtn.addEventListener('click', () => {
  setChatOpen(false);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isChatOpen && mobileQuery.matches) {
    setChatOpen(false);
  }
});

const handleViewportChange = (e) => {
  if (e.matches && isChatOpen) {
    setChatOpen(false);
  }
};
if (mobileQuery.addEventListener) {
  mobileQuery.addEventListener('change', handleViewportChange);
} else if (mobileQuery.addListener) {
  mobileQuery.addListener(handleViewportChange);
}

function syncFullscreenUI(isFs) {
  fullscreenBtn.classList.toggle('is-fullscreen', Boolean(isFs));
  const label = t(isFs ? 'screen.exitFullscreen' : 'screen.enterFullscreen');
  fullscreenBtn.setAttribute('aria-label', label);
  fullscreenBtn.setAttribute('title', label);
}

document.addEventListener('fullscreenchange', () => {
  syncFullscreenUI(Boolean(document.fullscreenElement));
});

document.addEventListener('webkitfullscreenchange', () => {
  syncFullscreenUI(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
});

screenVideo.addEventListener('webkitbeginfullscreen', () => {
  syncFullscreenUI(true);
});

screenVideo.addEventListener('webkitendfullscreen', () => {
  syncFullscreenUI(false);
});

// Follows new messages only when the reader is at the bottom, so older ones can be read in peace
function appendToChat(el) {
  const follow = isChatAtBottom;
  messagesEl.appendChild(el);
  if (follow) scrollChatToBottom();
}

function addSystemMessage(text) {
  const div = document.createElement('div');
  div.className = 'msg-system';
  div.textContent = text;
  appendToChat(div);
}

function hideNotice() {
  clearTimeout(noticeTimer);
  noticeEl.hidden = true;
}

// For problems the user has to know about: stays visible even while the chat panel is closed
function showNotice(text) {
  addSystemMessage(text);
  if (isChatOpen) {
    scrollChatToBottom();
    return;
  }
  noticeEl.textContent = text;
  noticeEl.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(hideNotice, 12000);
}

noticeEl.addEventListener('click', hideNotice);

function addChatMessage(sender, text, timestamp) {
  const time = new Date(timestamp).toLocaleTimeString(navigator.language, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const wrap = document.createElement('div');
  wrap.className = 'msg' + (sender === myName ? ' mine' : '');

  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  meta.textContent = `${sender} • ${time}`;

  const body = document.createElement('div');
  body.textContent = text;

  wrap.appendChild(meta);
  wrap.appendChild(body);
  appendToChat(wrap);
  if (sender === myName) scrollChatToBottom();
}

function showScreenStage(stream, labelText, isOwnPreview) {
  if (screenVideo.srcObject !== stream) {
    screenVideo.srcObject = stream;
  }
  screenVideo.muted = isOwnPreview;
  screenLabel.textContent = labelText;
  screenVolume.style.display = isOwnPreview ? 'none' : 'inline-block';
  volumeLabel.style.display = isOwnPreview ? 'none' : 'inline-block';
  screenBox.style.display = 'block';
  stageEl.classList.add('has-screen');
}

function hideScreenStage() {
  screenVideo.srcObject = null;
  screenBox.style.display = 'none';
  stageEl.classList.remove('has-screen');
}

async function isRelayed(peer) {
  const stats = await peer.getStats();
  let pair = null;
  for (const report of stats.values()) {
    if (report.type === 'transport' && report.selectedCandidatePairId) {
      pair = stats.get(report.selectedCandidatePairId);
      break;
    }
    // Firefox flags the pair instead of exposing it on the transport
    if (report.type === 'candidate-pair' && report.selected) pair = report;
  }
  if (!pair) return false;
  return [pair.localCandidateId, pair.remoteCandidateId].some(
    (id) => stats.get(id)?.candidateType === 'relay'
  );
}

async function showConnectedState(peer) {
  setConnState('connected', t('conn.connected'));
  try {
    const relayed = await isRelayed(peer);
    if (peer !== pc || peer.connectionState !== 'connected') return;
    setConnState('connected', t(relayed ? 'conn.relayed' : 'conn.direct'));
  } catch (err) {
    console.warn('Failed to read the connection type:', err);
  }
}

function ensurePeerConnection() {
  if (pc) return pc;

  pc = new RTCPeerConnection(rtcConfig);

  pc.onicecandidate = ({ candidate }) => {
    if (candidate && ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'signal', candidate }));
    }
  };

  pc.ontrack = ({ track, streams }) => {
    const stream = streams[0] || new MediaStream([track]);
    remoteStreams.set(stream.id, stream);

    if (remoteScreenStreamId && stream.id === remoteScreenStreamId) {
      showScreenStage(stream, remoteScreenLabel || t('screen.remote'), false);
    } else {
      remoteVideo.srcObject = stream;
      syncVideoVisibility(remoteVideo);
      stream.onremovetrack = () => {
        if (remoteVideo.srcObject === stream) syncVideoVisibility(remoteVideo);
      };
      remoteLabel.textContent = t('video.remoteConnected');
    }
  };

  pc.onnegotiationneeded = async () => {
    try {
      makingOffer = true;
      await pc.setLocalDescription();
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'signal', description: pc.localDescription }));
      }
    } catch (err) {
      console.error('Failed to send offer:', err);
    } finally {
      makingOffer = false;
    }
  };

  pc.onconnectionstatechange = () => {
    if (!pc) return;
    if (pc.connectionState === 'connected') {
      showConnectedState(pc);
    } else if (pc.connectionState === 'connecting') {
      setConnState('connecting', t('conn.connecting'));
    } else if (pc.connectionState === 'disconnected') {
      setConnState('disconnected', t('conn.disconnected'));
    } else if (pc.connectionState === 'failed') {
      setConnState('disconnected', t('conn.disconnected'));
      if (typeof pc.restartIce === 'function') {
        pc.restartIce();
      }
    }
  };

  return pc;
}

function resetPeerConnection() {
  if (pc) {
    pc.close();
    pc = null;
  }
  screenSenders = [];
  pendingCandidates = [];
  remoteStreams.clear();
  remoteScreenStreamId = null;
  remoteScreenLabel = '';
  remoteVideo.srcObject = null;
  remoteLabel.textContent = t('video.remoteWaiting');
  setConnState('waiting', t('conn.waiting'));
  if (screenStream) {
    showScreenStage(screenStream, t('screen.own', myName), true);
  } else {
    hideScreenStage();
  }
}

async function applyVideoSenderLimits(sender, { maxBitrate, maxFramerate } = {}) {
  if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
    return;
  }
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    for (const encoding of params.encodings) {
      if (typeof maxBitrate === 'number') {
        encoding.maxBitrate = maxBitrate;
      }
      if (typeof maxFramerate === 'number') {
        encoding.maxFramerate = maxFramerate;
      }
    }
    await sender.setParameters(params);
  } catch (err) {
    console.warn('Failed to apply video sender limits:', err);
  }
}

function attachLocalTracks() {
  if (!localStream) return;
  ensurePeerConnection();
  const existingTracks = pc.getSenders().map((s) => s.track);
  for (const track of localStream.getTracks()) {
    if (!existingTracks.includes(track)) {
      const sender = pc.addTrack(track, localStream);
      if (track.kind === 'video') {
        applyVideoSenderLimits(sender, { maxBitrate: 500000, maxFramerate: 24 });
      }
    }
  }
}

function attachScreenTracks() {
  if (!screenStream) return;
  ensurePeerConnection();
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'screen-meta', streamId: screenStream.id, active: true }));
  }
  screenSenders = [];
  for (const track of screenStream.getTracks()) {
    if (track.kind === 'video' && 'contentHint' in track) {
      track.contentHint = 'motion';
    }
    const sender = pc.addTrack(track, screenStream);
    screenSenders.push(sender);
    if (track.kind === 'video') {
      applyVideoSenderLimits(sender, { maxBitrate: 3000000 });
    }
  }
}

// Signals sent while either WebSocket was down are lost, so replay the current state
async function resyncPeer() {
  if (!pc || !ws || ws.readyState !== 1) return;

  ws.send(
    JSON.stringify({
      type: 'screen-meta',
      streamId: screenStream ? screenStream.id : null,
      active: Boolean(screenStream),
    })
  );

  if (pc.signalingState === 'have-local-offer') {
    ws.send(JSON.stringify({ type: 'signal', description: pc.localDescription }));
  } else if (pc.remoteDescription && pc.connectionState !== 'connected') {
    pc.restartIce(); // ICE candidates may have been lost as well
  }
}

function enqueueResync() {
  signalQueue = signalQueue
    .then(resyncPeer)
    .catch((err) => console.error('Resync failed:', err));
}

function stopScreenShare() {
  if (!screenStream) return;
  const endedStreamId = screenStream.id;
  for (const sender of screenSenders) {
    if (pc) pc.removeTrack(sender);
  }
  screenSenders = [];
  for (const track of screenStream.getTracks()) {
    track.stop();
  }
  screenStream = null;
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'screen-meta', streamId: endedStreamId, active: false }));
  }
  if (remoteScreenStreamId && remoteStreams.has(remoteScreenStreamId)) {
    showScreenStage(
      remoteStreams.get(remoteScreenStreamId),
      remoteScreenLabel || t('screen.remote'),
      false
    );
  } else {
    hideScreenStage();
  }
  setShareUI(false);
}

async function handleSignal(msg) {
  ensurePeerConnection();
  try {
    if (msg.description) {
      // A replayed offer can be answered twice; the second answer is redundant
      if (msg.description.type === 'answer' && pc.signalingState === 'stable') return;

      const offerCollision =
        msg.description.type === 'offer' &&
        (makingOffer || pc.signalingState !== 'stable');

      ignoreOffer = !isPolite && offerCollision;
      if (ignoreOffer) return;

      await pc.setRemoteDescription(msg.description);

      while (pendingCandidates.length > 0) {
        const candidate = pendingCandidates.shift();
        try {
          await pc.addIceCandidate(candidate);
        } catch (err) {
          if (!ignoreOffer) throw err;
        }
      }

      if (msg.description.type === 'offer') {
        await pc.setLocalDescription();
        if (ws && ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'signal', description: pc.localDescription }));
        }
      }
    } else if (msg.candidate) {
      if (!pc.remoteDescription || !pc.remoteDescription.type) {
        if (!ignoreOffer) {
          pendingCandidates.push(msg.candidate);
        }
        return;
      }
      try {
        await pc.addIceCandidate(msg.candidate);
      } catch (err) {
        if (!ignoreOffer) throw err;
      }
    }
  } catch (err) {
    console.error('Failed to handle signal:', err);
  }
}

function enqueueSignal(msg) {
  signalQueue = signalQueue
    .then(() => handleSignal(msg))
    .catch((err) => console.error('Signal queue error:', err));
}

// Called when only the camera failed: the microphone works, or the camera was asked for on its own
function describeCameraError(err) {
  switch (err.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return t('media.camDenied');
    case 'NotReadableError':
    case 'AbortError':
      return t('media.camBusy');
    case 'NotFoundError':
      return t('media.camMissing');
    default:
      return t('media.camFailed', err.name);
  }
}

// Called once the microphone-only fallback has failed too, so err is about the microphone
function describeMediaError(err) {
  switch (err.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return t('media.denied');
    case 'NotReadableError':
    case 'AbortError':
      return t('media.micBusy');
    case 'NotFoundError':
      return t('media.micMissing');
    default:
      return t('media.failed', err.name);
  }
}

const MEDIA_CONSTRAINTS = {
  video: {
    width: { ideal: 640, max: 854 },
    height: { ideal: 360, max: 480 },
    frameRate: { ideal: 24, max: 24 },
    facingMode: 'user',
  },
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
};

function showLocalVideo() {
  localVideo.srcObject = localStream;
  syncVideoVisibility(localVideo);
}

// 'ended' means the device was unplugged or its permission was taken back
function watchLocalTrack(track) {
  track.addEventListener('ended', () => {
    localStream.removeTrack(track);
    const sender = pc?.getSenders().find((s) => s.track === track);
    if (sender) pc.removeTrack(sender);

    if (track.kind === 'video') {
      showLocalVideo();
      setCamUI(false);
      showNotice(t('media.camLost'));
    } else {
      setMicUI(false);
      showNotice(t('media.micLost'));
    }
  });
}

async function openDevice(kind) {
  try {
    return await navigator.mediaDevices.getUserMedia({ [kind]: MEDIA_CONSTRAINTS[kind] });
  } catch (err) {
    if (err.name !== 'OverconstrainedError') throw err;
    return navigator.mediaDevices.getUserMedia({ [kind]: true });
  }
}

// Turns the track on or off. Without a track (refused at first, or lost since) it asks for the
// device again, so nobody has to refresh the page and drop the call.
async function toggleLocalTrack(kind) {
  if (!localStream) return;
  const isVideo = kind === 'video';
  const setUI = isVideo ? setCamUI : setMicUI;

  const track = localStream.getTracks().find((item) => item.kind === kind);
  if (track) {
    track.enabled = !track.enabled;
    setUI(track.enabled);
    return;
  }

  const btn = isVideo ? toggleCamBtn : toggleMicBtn;
  btn.disabled = true; // One request at a time while the permission prompt is open
  try {
    const [newTrack] = (await openDevice(kind)).getTracks();
    localStream.addTrack(newTrack);
    watchLocalTrack(newTrack);
    attachLocalTracks();
    if (isVideo) showLocalVideo();
    setUI(true);
    hideNotice();
  } catch (err) {
    console.error(`Failed to reopen ${kind}:`, err);
    showNotice(isVideo ? describeCameraError(err) : describeMediaError(err));
  } finally {
    btn.disabled = false;
  }
}

startCallBtn.addEventListener('click', async () => {
  if (localStream) return;

  // Browsers hide mediaDevices entirely on insecure (http) pages
  if (!navigator.mediaDevices?.getUserMedia) {
    showNotice(t(window.isSecureContext ? 'media.unsupported' : 'media.insecure'));
    return;
  }

  // A second click while the prompt is open would open a second microphone that the mute button misses
  startCallBtn.disabled = true;
  try {
    localStream = await navigator.mediaDevices.getUserMedia(MEDIA_CONSTRAINTS);
  } catch {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    } catch (cameraErr) {
      try {
        localStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
        console.warn('Failed to open camera:', cameraErr);
        showNotice(describeCameraError(cameraErr));
      } catch (err) {
        console.error('Failed to open microphone:', err);
        showNotice(describeMediaError(err));
        startCallBtn.disabled = false;
        return;
      }
    }
  }

  localStream.getTracks().forEach(watchLocalTrack);
  showLocalVideo();
  attachLocalTracks();

  setStartCallUI(true);
  toggleMicBtn.disabled = false;
  toggleCamBtn.disabled = false;
  setMicUI(localStream.getAudioTracks().length > 0);
  setCamUI(localStream.getVideoTracks().length > 0);
});

toggleMicBtn.addEventListener('click', () => toggleLocalTrack('audio'));
toggleCamBtn.addEventListener('click', () => toggleLocalTrack('video'));

if (!navigator.mediaDevices?.getDisplayMedia) {
  shareScreenBtn.disabled = true;
  setBtnMeta(shareScreenBtn, t('screen.unsupported'));
}

shareScreenBtn.addEventListener('click', async () => {
  if (screenStream) {
    stopScreenShare();
    return;
  }

  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 } },
      audio: true,
    });
  } catch (err) {
    // NotAllowedError means the user cancelled the picker
    if (err.name !== 'NotAllowedError') {
      showNotice(t('screen.failed'));
    }
    return;
  }

  const screenVideoTrack = screenStream.getVideoTracks()[0];
  if (screenVideoTrack) {
    screenVideoTrack.onended = () => stopScreenShare();
  }

  showScreenStage(screenStream, t('screen.own', myName), true);
  attachScreenTracks();

  setShareUI(true);
});

screenVolume.addEventListener('input', (e) => {
  screenVideo.volume = Number(e.target.value);
});

fullscreenBtn.addEventListener('click', async () => {
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    if (typeof document.exitFullscreen === 'function') {
      document.exitFullscreen().catch(() => {});
    } else if (typeof document.webkitExitFullscreen === 'function') {
      document.webkitExitFullscreen();
    }
    return;
  }

  if (screenVideo.webkitDisplayingFullscreen && typeof screenVideo.webkitExitFullscreen === 'function') {
    screenVideo.webkitExitFullscreen();
    return;
  }

  const tryIOSFallback = () => {
    if (typeof screenVideo.webkitEnterFullscreen === 'function') {
      try {
        screenVideo.webkitEnterFullscreen();
      } catch {}
    }
  };

  if (typeof screenBox.requestFullscreen === 'function') {
    try {
      await screenBox.requestFullscreen();
    } catch {
      tryIOSFallback();
    }
  } else if (typeof screenBox.webkitRequestFullscreen === 'function') {
    try {
      await screenBox.webkitRequestFullscreen();
    } catch {
      tryIOSFallback();
    }
  } else {
    tryIOSFallback();
  }
});

function connectWebSocket(isReconnect = false) {
  if (!lastCredentials) {
    loginSubmitBtn.disabled = false;
    return;
  }

  clearInterval(pingTimer);
  pingTimer = null;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;

  if (ws) {
    const prevWs = ws;
    ws = null;
    try {
      prevWs.close();
    } catch {}
  }

  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(`${protocol}//${location.host}`);
  ws = socket;

  socket.addEventListener('open', () => {
    if (socket !== ws) return;

    socket.send(
      JSON.stringify({
        type: 'join',
        name: lastCredentials.name,
        password: lastCredentials.password,
        reconnect: isReconnect,
        lastChatTime: isReconnect ? lastChatTime : undefined,
        chatToken: isReconnect ? chatToken : undefined,
      })
    );

    clearInterval(pingTimer);
    awaitingPong = false;
    pingTimer = setInterval(() => {
      if (ws !== socket || socket.readyState !== 1) return;
      if (awaitingPong && roomScreen.style.display === 'flex') {
        // Half-open connection: the browser may take minutes to notice on its own
        onlineStatus.textContent = t('status.reconnecting');
        onlineStatus.classList.add('is-offline');
        connectWebSocket(true);
        return;
      }
      awaitingPong = true;
      socket.send(JSON.stringify({ type: 'ping' }));
    }, 20000);
  });

  socket.addEventListener('message', (event) => {
    if (event.currentTarget !== ws) return;

    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    if (msg.type === 'pong') {
      awaitingPong = false;
      return;
    }
    if (msg.type === 'error') {
      loginSubmitBtn.disabled = false;
      lastCredentials = null;
      if (roomScreen.style.display === 'flex') {
        showNotice(t(`error.${msg.code}`));
      } else {
        loginError.textContent = t(`error.${msg.code}`);
      }
      return;
    }
    if (msg.type === 'joined') {
      loginSubmitBtn.disabled = false;
      const wasInRoom = roomScreen.style.display === 'flex';
      myName = msg.name;
      isPolite = msg.polite;
      chatToken = msg.chatToken;
      if (Array.isArray(msg.iceServers) && msg.iceServers.length) {
        rtcConfig.iceServers = msg.iceServers;
      }
      onlineStatus.classList.remove('is-offline');
      if (msg.reconnected) {
        enqueueResync();
        return;
      }
      if (wasInRoom) {
        resetPeerConnection();
        if (localStream || screenStream) {
          attachLocalTracks();
          attachScreenTracks();
        }
        return;
      }
      if (msg.turnEnabled) {
        addSystemMessage(t('system.turnActive'));
      }
      localLabel.textContent = t('video.youNamed', myName);
      loginScreen.style.display = 'none';
      roomScreen.style.display = 'flex';
      setChatOpen(!mobileQuery.matches);
      if (!mobileQuery.matches && isChatOpen) {
        chatInput.focus();
      }
      return;
    }
    if (msg.type === 'presence') {
      onlineStatus.textContent = t('status.online', msg.count);
      return;
    }
    if (msg.type === 'system') {
      addSystemMessage(t(`system.${msg.event}`, msg.name));
      return;
    }
    if (msg.type === 'chat') {
      lastChatTime = msg.time;
      addChatMessage(msg.sender, msg.text, msg.time);
      if (!isChatOpen) {
        toggleChatBtn.classList.add('has-unread');
      }
      return;
    }
    if (msg.type === 'peer-joined') {
      resetPeerConnection();
      if (localStream || screenStream) {
        attachLocalTracks();
        attachScreenTracks();
      }
      return;
    }
    if (msg.type === 'peer-reconnected') {
      enqueueResync();
      return;
    }
    if (msg.type === 'peer-left') {
      resetPeerConnection();
      return;
    }
    if (msg.type === 'screen-meta') {
      if (msg.active) {
        if (remoteScreenStreamId && remoteScreenStreamId !== msg.streamId) {
          remoteStreams.delete(remoteScreenStreamId);
        }
        remoteScreenStreamId = msg.streamId;
        remoteScreenLabel = t('screen.shared', msg.sharer);
        const existing = remoteStreams.get(msg.streamId);
        if (existing) {
          showScreenStage(existing, remoteScreenLabel, false);
        } else if (!screenStream) {
          screenLabel.textContent = remoteScreenLabel;
        }
      } else {
        const endedStreamId = msg.streamId || remoteScreenStreamId;
        if (endedStreamId) {
          remoteStreams.delete(endedStreamId);
        }
        remoteScreenStreamId = null;
        remoteScreenLabel = '';
        if (screenStream) {
          showScreenStage(screenStream, t('screen.own', myName), true);
        } else {
          hideScreenStage();
        }
      }
      return;
    }
    if (msg.type === 'signal') {
      enqueueSignal(msg);
    }
  });

  socket.addEventListener('close', (event) => {
    if (event.currentTarget !== ws) return;

    clearInterval(pingTimer);
    pingTimer = null;
    loginSubmitBtn.disabled = false;

    if (event.code === 4000) {
      lastCredentials = null;
      resetPeerConnection();
      if (roomScreen.style.display === 'flex') {
        showNotice(t('system.sessionReplaced'));
        onlineStatus.textContent = t('status.offline');
        onlineStatus.classList.add('is-offline');
      } else {
        loginError.textContent = t('error.session-replaced');
      }
      return;
    }

    if (lastCredentials && roomScreen.style.display === 'flex') {
      onlineStatus.textContent = t('status.reconnecting');
      onlineStatus.classList.add('is-offline');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => connectWebSocket(true), 2000);
    } else if (roomScreen.style.display === 'flex') {
      showNotice(t('system.serverLost'));
      onlineStatus.textContent = t('status.offline');
      onlineStatus.classList.add('is-offline');
    } else if (lastCredentials && !loginError.textContent) {
      lastCredentials = null;
      loginError.textContent = t('error.unreachable');
    }
  });
}

// Refreshing or closing the page ends its media. Without this, the other side would keep looking at
// the last frame until the server's grace period runs out.
window.addEventListener('pagehide', () => {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'leaving' }));
  ws.close();
});

loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (loginSubmitBtn.disabled) return;
  loginError.textContent = '';

  const name = document.getElementById('name-input').value.trim();
  const password = document.getElementById('pass-input').value;
  if (!name || !password) return;

  loginSubmitBtn.disabled = true;
  lastCredentials = { name, password };
  connectWebSocket(false);
});

chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text || !ws || ws.readyState !== 1) return;

  ws.send(JSON.stringify({ type: 'chat', text }));
  chatInput.value = '';
});
