const express = require('express');
const cors = require('cors');
const QRCode = require('qrcode');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const app = express();
app.use(cors());
app.use(express.json());

let sock;
let latestQR = null;
let connectionStatus = 'disconnected';

async function startWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    auth: state,
    printQRInTerminal: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      latestQR = await QRCode.toDataURL(qr);
      connectionStatus = 'connecting';
    }
    if (connection === 'open') {
      connectionStatus = 'connected';
      latestQR = null;
    }
    if (connection === 'close') {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      connectionStatus = 'disconnected';
      if (shouldReconnect) startWhatsApp();
    }
  });
}

startWhatsApp();

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', whatsapp: connectionStatus });
});

app.get('/api/wa/qr', (req, res) => {
  if (connectionStatus === 'connected') {
    return res.json({ connected: true, message: 'WhatsApp sudah terhubung.' });
  }
  if (!latestQR) {
    return res.status(202).json({ connected: false, message: 'QR Code sedang disiapkan, klik lagi 5 detik lagi.' });
  }
  res.json({ connected: false, qrImage: latestQR });
});

app.post('/api/wa/pairing', async (req, res) => {
  try {
    const { phoneNumber } = req.body;
    const cleanNumber = String(phoneNumber || '').replace(/[^0-9]/g, '');
    if (!cleanNumber) return res.status(400).json({ error: 'Nomor HP wajib diisi' });
    const code = await sock.requestPairingCode(cleanNumber);
    res.json({ success: true, pairingCode: code });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/wa/send', async (req, res) => {
  try {
    if (connectionStatus !== 'connected') {
      return res.status(503).json({ error: 'WhatsApp belum terhubung ke server.' });
    }
    const { target, message } = req.body;
    if (!target || !message) return res.status(400).json({ error: 'Target dan pesan wajib diisi.' });

    let jid = target.trim();
    if (!jid.includes('@g.us') && !jid.includes('@s.whatsapp.net')) {
      jid = jid.replace(/[^0-9]/g, '') + '@s.whatsapp.net';
    }

    await sock.sendMessage(jid, { text: message });
    res.json({ success: true, message: 'Pesan berhasil dikirim.' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server berjalan di port ${PORT}`));
