// UI language follows the browser: Turkish for Turkish browsers, English for everyone else
const LANG = /^tr(-|$)/i.test(navigator.language) ? 'tr' : 'en';

const STRINGS = {
  en: {
    'login.eyebrow': 'Private Cinema',
    'login.subtitle': 'Enter your name and the room password to join this private screening room for two.',
    'login.name': 'Your Name',
    'login.namePlaceholder': 'e.g. Alex',
    'login.password': 'Room Password',
    'login.passwordPlaceholder': 'Password',
    'login.submit': 'Enter Room',

    'conn.waiting': 'WebRTC: Waiting',
    'conn.connecting': 'WebRTC: Connecting...',
    'conn.connected': 'WebRTC: Connected',
    'conn.direct': 'WebRTC: Connected (Direct)',
    'conn.relayed': 'WebRTC: Connected (TURN)',
    'conn.disconnected': 'WebRTC: Disconnected',

    'screen.stage': 'Screen Share Stage',
    'screen.title': 'Screen Share',
    'screen.volume': 'Volume',
    'screen.volumeSlider': 'Screen share volume',
    'screen.enterFullscreen': 'Full Screen',
    'screen.exitFullscreen': 'Exit Full Screen',
    'screen.own': 'You are sharing your screen',
    'screen.shared': (name) => `${name} is sharing their screen`,
    'screen.remote': "Guest's Screen",
    'screen.share': 'Share Screen',
    'screen.stop': 'Stop Sharing',
    'screen.unsupported': 'This device does not support screen sharing',
    'screen.failed': 'Could not start screen sharing.',

    'video.cameras': 'Cameras',
    'video.you': 'You',
    'video.youNamed': (name) => `${name} (You)`,
    'video.remoteWaiting': 'Guest (Waiting)',
    'video.remoteConnected': 'Guest (Connected)',

    'controls.label': 'Room Controls',
    'call.start': 'Turn On Mic and Camera',
    'call.active': 'Call Active',
    'mic.on': 'Microphone: On',
    'mic.off': 'Microphone: Off',
    'mic.mute': 'Mute Microphone',
    'cam.on': 'Camera: On',
    'cam.off': 'Camera: Off',
    'cam.turnOff': 'Turn Off Camera',

    'media.denied':
      'Camera and microphone access was not granted. Allow both in the site settings of your browser and in the browser permissions of your device settings.',
    'media.micBusy': 'Could not start the microphone. Another app may be using it; close that app and try again.',
    'media.micMissing': 'No microphone was found on this device.',
    'media.failed': (errorName) => `Could not open the camera and microphone (${errorName}).`,
    'media.unsupported':
      'This browser does not support camera and microphone access. Open the site in Chrome, Edge, or Safari.',
    'media.insecure':
      'The camera and microphone are blocked because the connection is not secure. Open the address that starts with https://.',
    'media.camDenied':
      'Camera access was not granted, so you joined with the microphone only. Allow the camera in the site settings of your browser and in the browser permissions of your device settings, then press the camera button.',
    'media.camBusy':
      'Could not start the camera, so you joined with the microphone only. Another app may be using it; close that app and press the camera button.',
    'media.camMissing': 'No camera was found on this device, so you joined with the microphone only.',
    'media.camFailed': (errorName) =>
      `Could not open the camera (${errorName}), so you joined with the microphone only.`,
    'media.camLost': 'The camera was disconnected. Press the camera button to turn it back on.',
    'media.micLost': 'The microphone was disconnected. Press the microphone button to turn it back on.',

    'chat.title': 'Chat',
    'chat.panel': 'Chat Panel',
    'chat.toggle': 'Open/Close Chat',
    'chat.close': 'Close Chat',
    'chat.placeholder': 'Type a message...',
    'chat.send': 'Send',

    'status.online': (count) => `${count}/2 Online`,
    'status.reconnecting': 'Reconnecting...',
    'status.offline': 'Offline',

    'system.joined': (name) => `${name} joined the room.`,
    'system.left': (name) => `${name} left the room.`,
    'system.turnActive': 'Cloudflare TURN relay fallback is active.',
    'system.sessionReplaced': 'Disconnected because this name signed in from another tab.',
    'system.serverLost': 'Lost the connection to the server. Refresh the page to join again.',

    // Codes sent by server.js as { type: 'error', code }
    'error.rate-limited': 'Too many failed attempts. Please wait 1 minute.',
    'error.name-required': 'Please enter a name.',
    'error.wrong-password': 'Wrong room password.',
    'error.room-full': 'The room is full (2 people maximum).',
    'error.session-replaced': 'This name signed in from another tab.',
    'error.unreachable': 'Could not reach the server. Please try again.',
  },

  tr: {
    'login.eyebrow': 'Özel Sinema',
    'login.subtitle': 'İki kişilik özel salona katılmak için adını ve oda şifresini gir.',
    'login.name': 'Adın',
    'login.namePlaceholder': 'Örn: Ali',
    'login.password': 'Oda Şifresi',
    'login.passwordPlaceholder': 'Şifre',
    'login.submit': 'Salona Gir',

    'conn.waiting': 'WebRTC: Bekleniyor',
    'conn.connecting': 'WebRTC: Bağlanıyor...',
    'conn.connected': 'WebRTC: Bağlı',
    'conn.direct': 'WebRTC: Doğrudan Bağlı',
    'conn.relayed': 'WebRTC: TURN ile Bağlı',
    'conn.disconnected': 'WebRTC: Bağlantı Koptu',

    'screen.stage': 'Ekran Paylaşımı Sahnesi',
    'screen.title': 'Ekran Paylaşımı',
    'screen.volume': 'Ses seviyesi',
    'screen.volumeSlider': 'Ekran paylaşımı sesi',
    'screen.enterFullscreen': 'Tam Ekran',
    'screen.exitFullscreen': 'Tam Ekrandan Çık',
    'screen.own': (name) => `${name} ekranını paylaşıyor (Sen)`,
    'screen.shared': (name) => `${name} ekranını paylaşıyor`,
    'screen.remote': 'Karşı Tarafın Ekranı',
    'screen.share': 'Ekran Paylaş',
    'screen.stop': 'Paylaşımı Durdur',
    'screen.unsupported': 'Bu cihaz ekran paylaşımını desteklemiyor',
    'screen.failed': 'Ekran paylaşımı başlatılamadı.',

    'video.cameras': 'Kameralar',
    'video.you': 'Sen',
    'video.youNamed': (name) => `${name} (Sen)`,
    'video.remoteWaiting': 'Karşı Taraf (Bekleniyor)',
    'video.remoteConnected': 'Karşı Taraf (Bağlı)',

    'controls.label': 'Salon Kontrolleri',
    'call.start': 'Ses ve Kamerayı Aç',
    'call.active': 'Görüşme Aktif',
    'mic.on': 'Mikrofon: Açık',
    'mic.off': 'Mikrofon: Kapalı',
    'mic.mute': 'Mikrofonu Kapat',
    'cam.on': 'Kamera: Açık',
    'cam.off': 'Kamera: Kapalı',
    'cam.turnOff': 'Kamerayı Kapat',

    'media.denied':
      'Kamera ve mikrofon izni verilmedi. Hem tarayıcının site ayarlarından hem de cihaz ayarlarındaki tarayıcı izinlerinden kamera ve mikrofona izin ver.',
    'media.micBusy': 'Mikrofon başlatılamadı. Başka bir uygulama kullanıyor olabilir; onu kapatıp tekrar dene.',
    'media.micMissing': 'Bu cihazda mikrofon bulunamadı.',
    'media.failed': (errorName) => `Kamera ve mikrofon açılamadı (${errorName}).`,
    'media.unsupported':
      'Bu tarayıcı kamera ve mikrofonu desteklemiyor. Siteyi Chrome, Edge veya Safari ile aç.',
    'media.insecure':
      'Bağlantı güvenli olmadığı için kamera ve mikrofon açılamıyor. Siteyi https:// ile başlayan adresten aç.',
    'media.camDenied':
      'Kamera izni verilmediği için sadece mikrofonla bağlanıldı. Hem tarayıcının site ayarlarından hem de cihaz ayarlarındaki tarayıcı izinlerinden kameraya izin ver, sonra kamera düğmesine bas.',
    'media.camBusy':
      'Kamera başlatılamadığı için sadece mikrofonla bağlanıldı. Başka bir uygulama kullanıyor olabilir; onu kapatıp kamera düğmesine bas.',
    'media.camMissing': 'Bu cihazda kamera bulunamadığı için sadece mikrofonla bağlanıldı.',
    'media.camFailed': (errorName) => `Kamera açılamadığı için sadece mikrofonla bağlanıldı (${errorName}).`,
    'media.camLost': 'Kamera bağlantısı kesildi. Yeniden açmak için kamera düğmesine bas.',
    'media.micLost': 'Mikrofon bağlantısı kesildi. Yeniden açmak için mikrofon düğmesine bas.',

    'chat.title': 'Sohbet',
    'chat.panel': 'Sohbet Paneli',
    'chat.toggle': 'Sohbeti Aç/Kapat',
    'chat.close': 'Sohbeti Kapat',
    'chat.placeholder': 'Mesaj yaz...',
    'chat.send': 'Gönder',

    'status.online': (count) => `${count}/2 Çevrimiçi`,
    'status.reconnecting': 'Yeniden bağlanıyor...',
    'status.offline': 'Bağlantı Yok',

    'system.joined': (name) => `${name} odaya katıldı.`,
    'system.left': (name) => `${name} odadan ayrıldı.`,
    'system.turnActive': 'Cloudflare TURN yedek kuryesi aktif.',
    'system.sessionReplaced': 'Bu isimle başka bir sekmeden giriş yapıldığı için bağlantı kapatıldı.',
    'system.serverLost': 'Sunucu bağlantısı kesildi. Sayfayı yenileyip tekrar girebilirsin.',

    'error.rate-limited': 'Çok fazla başarısız deneme. Lütfen 1 dakika bekleyin.',
    'error.name-required': 'Lütfen bir isim yaz.',
    'error.wrong-password': 'Oda şifresi hatalı.',
    'error.room-full': 'Oda dolu (en fazla 2 kişi).',
    'error.session-replaced': 'Bu isimle başka bir sekmeden giriş yapıldı.',
    'error.unreachable': 'Sunucuya bağlanılamadı. Lütfen tekrar dene.',
  },
};

function t(key, ...args) {
  const value = STRINGS[LANG][key] ?? key;
  return typeof value === 'function' ? value(...args) : value;
}

// index.html ships the English text. data-i18n replaces the text content and
// data-i18n-attr="attribute:key ..." replaces attributes.
document.documentElement.lang = LANG;
for (const el of document.querySelectorAll('[data-i18n]')) {
  el.textContent = t(el.dataset.i18n);
}
for (const el of document.querySelectorAll('[data-i18n-attr]')) {
  for (const pair of el.dataset.i18nAttr.split(' ')) {
    const [attr, key] = pair.split(':');
    el.setAttribute(attr, t(key));
  }
}
