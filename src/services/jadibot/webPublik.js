/**
 * Web jadibot untuk umum: masuk dengan OTP WhatsApp, lalu menautkan dan mengatur bot sendiri.
 * Memakai manager dan order yang sama dengan !jadibot, jadi keduanya selalu sinkron.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db, { flushDatabase } from '../../db.js';
import { formatRupiah, loadMenuImage } from '../../helpers.js';
import { getAccess } from '../aksesBot.js';
import { runInScope } from '../scope.js';
import { renderQrPng } from '../qrImage.js';
import { PROOF_MAX_BYTES, saveProof, sendProofToOwners, sniffProof } from './bukti.js';
import { SELF_STOP, keyFromJid } from './manager.js';
import { brandFor, cleanBotName, isTrialRecord, setBotName } from './merekBot.js';
import { autoPaymentReady, createJbOrder, findJbPlan, isValidJbNumber, jbPlans } from './payment.js';
import { FEATURE_GROUPS } from '../../plugins/menu.js';
import { createAdminWeb, planName, readNews, redeemVoucher } from './webAdmin.js';
import { WebError } from './webError.js';
import { createGroupWeb } from './webGrup.js';
import { readUse } from './statistikBot.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MINUTE = 60_000;
const SESSION_MS = 12 * 60 * MINUTE;
const OTP_MS = 5 * MINUTE;
const OTP_TRIES = 5;
const MAX_SESSIONS = 1000;
const MAX_BOTS = 5;
const JSON_MAX_BYTES = 8 * 1024;
const COOKIE = 'jb_web';
const FILES = new Map([
  ['/f500.woff2', ['assets/fonts/poppins-latin-500-normal.woff2', 'font/woff2']],
  ['/f700.woff2', ['assets/fonts/poppins-latin-700-normal.woff2', 'font/woff2']],
  ['/judul.woff2', ['assets/fonts/dela-gothic-one-latin-400-normal.woff2', 'font/woff2']],
  ['/gaya.css', ['src/web/gaya.css', 'text/css; charset=utf-8']],
  ['/app.js', ['src/web/app.js', 'text/javascript; charset=utf-8']],
  ['/landing.js', ['src/web/landing.js', 'text/javascript; charset=utf-8']],
  ['/gerak.js', ['src/web/gerak.js', 'text/javascript; charset=utf-8']],
  ['/alat.js', ['src/web/alat.js', 'text/javascript; charset=utf-8']]
]);
const readAsset = (file) => fs.readFileSync(path.join(ROOT, file));
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const ORDER_STATUS = { PAID: 'Lunas', PENDING: 'Menunggu', REJECTED: 'Ditolak', CANCELED: 'Dibatalkan', EXPIRED: 'Kedaluwarsa' };

/** Paling banyak `max` kali per `windowMs` untuk tiap kunci. */
function createLimiter(max, windowMs) {
  const hits = new Map();
  return (key, at) => {
    if (hits.size > 5000) for (const [name, entry] of hits) if (entry.until <= at) hits.delete(name);
    const entry = hits.get(key);
    if (!entry || entry.until <= at) {
      hits.set(key, { count: 1, until: at + windowMs });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
}

const URL_KEY = 'jadibot.webUrl';
/** Alamat web untuk dibagikan: dari pengaturan, atau alamat HTTPS terakhir yang dipakai owner masuk. */
export const webUrl = () => config.jadibot.web.url || runInScope(null, () => db.getSetting(URL_KEY)) || '';

/** Proxy di mesin yang sama: loopback, jaringan Docker, atau IP server panel itu sendiri. */
function isLocalProxy(address) {
  const ip = address.replace('::ffff:', '');
  return ip === '::1' || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(ip) || (Boolean(ip) && ip === process.env.SERVER_IP);
}

const sha = (value) => crypto.createHash('sha256').update(value).digest();

async function readBody(req, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new WebError('Data yang dikirim terlalu besar.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Port yang sama dengan webhook pembayaran: satu server melayani keduanya. */
export function sharesWebhookPort(cfg = config) {
  return Boolean(cfg.jadibot.web.enabled && cfg.payment.webhook?.enabled && cfg.jadibot.web.port === cfg.payment.webhook.port);
}

export function createWebHandler({ manager, getSock = () => null, logger = null, now = () => Date.now(), web = config.jadibot.web } = {}) {
  const sessions = new Map(); // hash cookie -> { number, until }
  const otps = new Map(); // nomor -> { hash, until, tries, nextAt }
  const otpPerNumber = createLimiter(5, 60 * MINUTE);
  const otpPerIp = createLimiter(8, 60 * MINUTE);
  // Terlalu banyak pesan ke nomor baru bisa membuat bot utama diblokir WhatsApp.
  const otpTotal = createLimiter(30, 10 * MINUTE);
  const loginPerIp = createLimiter(30, 10 * MINUTE);
  const startPerNumber = createLimiter(12, 60 * MINUTE);
  const voucherPerNumber = createLimiter(10, 60 * MINUTE);
  const invoicePerNumber = createLimiter(10, 60 * MINUTE);
  const qrCache = new Map(); // id order -> gambar QRIS
  const changePerNumber = createLimiter(60, 10 * MINUTE);

  function clientIp(req) {
    const ip = String(req.socket?.remoteAddress || '');
    // Proxy menambahkan alamat asli di urutan terakhir; isi sebelumnya bisa dipalsukan pengunjung.
    if (web.trustProxy || isLocalProxy(ip)) return String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || ip;
    return ip;
  }

  const sessionKey = (req) => {
    const match = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{48})(?:;|$)`));
    return match ? sha(match[1]).toString('hex') : '';
  };

  function ensureOpen(number) {
    const { banned, maintenance } = getAccess();
    // Owner tetap bisa masuk, sama seperti di chat.
    if (config.owner.numbers.includes(number)) return;
    if (number && Object.values(banned).some((entry) => entry.ids.includes(number))) throw new WebError('Nomor ini tidak bisa memakai bot.', 403);
    if (maintenance) throw new WebError('Bot sedang dalam perbaikan. Coba lagi nanti.', 503);
  }

  // ---------- Masuk ----------
  async function requestOtp({ nomor }, ip) {
    const at = now();
    const number = isValidJbNumber(nomor);
    if (!number) throw new WebError('Nomor tidak valid. Contoh: 081234567890.');
    ensureOpen(number);
    const wait = (otps.get(number)?.nextAt || 0) - at;
    if (wait > 0) throw new WebError(`Kode baru saja dikirim. Minta lagi dalam ${Math.ceil(wait / 1000)} detik.`, 429);
    if (!otpPerIp(ip, at) || !otpPerNumber(number, at) || !otpTotal('semua', at)) throw new WebError('Terlalu banyak permintaan kode. Coba lagi nanti.', 429);
    const sock = getSock?.();
    if (!sock) throw new WebError('Bot utama belum tersambung ke WhatsApp. Coba lagi sebentar.', 503);
    if (typeof sock.onWhatsApp === 'function') {
      const found = await sock.onWhatsApp(number).catch(() => null);
      if (Array.isArray(found) && !found.some((item) => item.exists)) throw new WebError('Nomor ini tidak terdaftar di WhatsApp.');
    }
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    if (otps.size > 1000) for (const [key, entry] of otps) if (entry.until <= at) otps.delete(key);
    otps.set(number, { hash: sha(code), until: at + OTP_MS, tries: 0, nextAt: at + MINUTE });
    const sent = await manager.notifyUser(
      number,
      `🔐 Kode masuk web jadibot *${config.bot.name}*: *${code}*\n\nBerlaku 5 menit. Jangan berikan kode ini kepada siapa pun. Abaikan pesan ini bila bukan kamu yang meminta.`
    );
    if (!sent) {
      otps.delete(number);
      throw new WebError('Kode gagal dikirim. Coba lagi sebentar.', 503);
    }
    return { nomor: number };
  }

  function login({ nomor, kode }, ip) {
    const at = now();
    if (!loginPerIp(ip, at)) throw new WebError('Terlalu banyak percobaan. Coba lagi nanti.', 429);
    const number = isValidJbNumber(nomor);
    const entry = number && otps.get(number);
    if (!entry || entry.until <= at) throw new WebError('Kode sudah kedaluwarsa. Minta kode baru.', 401);
    entry.tries += 1;
    const matched = crypto.timingSafeEqual(entry.hash, sha(String(kode || '').replace(/\D/g, '')));
    if (!matched) {
      // nextAt tetap disimpan agar kode salah tidak bisa dipakai untuk memancing kode baru.
      if (entry.tries >= OTP_TRIES) entry.until = 0;
      throw new WebError(entry.until ? 'Kode salah. Periksa lagi pesan dari bot.' : 'Kode salah terlalu sering. Minta kode baru.', 401);
    }
    otps.delete(number);
    ensureOpen(number);
    for (const [key, session] of sessions) if (session.until <= at) sessions.delete(key);
    if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
    const sid = crypto.randomBytes(24).toString('hex');
    sessions.set(sha(sid).toString('hex'), { number, until: at + SESSION_MS });
    return { sid, nomor: number };
  }

  // ---------- Bot milik pengunjung ----------
  const ownerOf = (record) => keyFromJid(record.ownerJid) || keyFromJid(record.ownerNumber) || record.key;
  const ownBots = (number) => db.listJbInstances().filter((record) => ownerOf(record) === number);
  const isActive = (record) => Boolean(record) && ['ACTIVE', 'TRIAL'].includes(record.status) && Number(record.expiresAt || 0) > now();
  const isPaused = (record) => record.status === 'STOPPED_OWNER' && record.stopReason === SELF_STOP && Number(record.expiresAt || 0) > now();

  function ownBot(number, value) {
    const target = isValidJbNumber(value);
    const record = target && ownBots(number).find((item) => item.key === target || item.number === target);
    if (!record) throw new WebError('Bot tidak ditemukan di akun ini.', 404);
    return record;
  }

  // Tagihan yang ditampilkan: bukti yang sedang diperiksa lebih dulu, lalu yang terbaru.
  const pendingOrder = (record) => {
    const open = db
      .listJbOrders()
      .filter((item) => item.number === (record.number || record.key) && item.type === 'bot' && item.status === 'PENDING' && item.gatewayVia !== 'instance' && (item.method === 'manual' || item.invoice));
    return open.findLast((item) => item.proofPath) || open.at(-1);
  };

  const safeLink = (value) => (/^https:\/\//.test(value || '') ? value : '');

  /** Gambar QRIS. Diambil server supaya halaman tidak perlu memuat apa pun dari situs lain. */
  async function paymentQr(item) {
    const cached = qrCache.get(item.id);
    if (cached) return cached;
    const { qrLink, paymentLink } = item.invoice;
    let image = null;
    if (safeLink(qrLink)) {
      const res = await fetch(qrLink, { signal: AbortSignal.timeout(10_000) });
      if (res.ok && Number(res.headers.get('content-length') || 0) <= PROOF_MAX_BYTES) image = Buffer.from(await res.arrayBuffer());
      if (!image || !sniffProof(image)) throw new WebError('QRIS gagal dimuat. Buka halaman pembayaran atau coba lagi.', 502);
    } else if (paymentLink) image = renderQrPng(paymentLink, { width: 512 });
    if (!image) throw new WebError('QRIS tidak tersedia.', 404);
    if (qrCache.size >= 50) qrCache.delete(qrCache.keys().next().value);
    qrCache.set(item.id, image);
    return image;
  }

  function describe(record) {
    const number = record.number || record.key;
    const inst = manager.sockets.get(record.key);
    const active = isActive(record);
    const linked = Boolean(manager.hasLinkedSession(number));
    const order = pendingOrder(record);
    let status = 'belum';
    if (active) status = inst?.ready ? 'aktif' : linked ? 'menyambung' : 'belum-tertaut';
    else if (inst?.ready) status = 'pilih-paket';
    else if (isPaused(record)) status = 'berhenti';
    else if (record.status === 'STOPPED_OWNER' && Number(record.expiresAt || 0) > now()) status = 'dihentikan';
    else if (record.status === 'EXPIRED' || record.expiresAt) status = 'habis';
    let linking = null;
    if (inst && !inst.ready) {
      const codeValid = inst.mode === 'pairing' && inst.pairing.code && inst.pairing.expiresAt > now();
      linking = {
        mode: inst.mode,
        kode: codeValid ? inst.pairing.code.match(/.{1,4}/g).join('-') : '',
        sampai: codeValid ? inst.pairing.expiresAt : 0,
        // Berubah setiap WhatsApp mengganti QR, supaya halaman memuat gambar baru.
        qr: inst.mode === 'qr' && inst.qr.last ? sha(inst.qr.last).toString('hex').slice(0, 12) : ''
      };
      status = active && inst.mode === 'restore' ? 'menyambung' : 'menautkan';
    }
    return {
      nomor: number,
      nama: brandFor(record).botName,
      watermark: brandFor(record).footer,
      trial: isTrialRecord(record),
      status,
      paket: isTrialRecord(record) ? 'Trial' : planName(record.plan),
      pilihan: record.pendingPlan || '',
      sampai: Number(record.expiresAt || 0),
      prefix: record.prefix || config.jadibot.prefix,
      tautan: linking,
      tunggu: Math.max(0, Number(record.cooldownUntil || 0) - now()),
      pakai: readUse(number, now()),
      bolehTrial: !active && manager.trialEligibleFor(record.ownerJid || number, number),
      order: order ? { id: order.id, paket: findJbPlan(order.paket)?.nama || order.paket, harga: formatRupiah(order.harga), otomatis: order.method === 'auto', link: safeLink(order.invoice?.paymentLink), bukti: Boolean(order.proofPath) } : null
    };
  }

  /** Nomor yang boleh dipakai akun ini: miliknya, atau belum dimiliki siapa pun. */
  function claimable(number, value) {
    const target = isValidJbNumber(value || number);
    if (!target) throw new WebError('Nomor bot tidak valid. Contoh: 081234567890.');
    if (target === keyFromJid(String(getSock?.()?.user?.id || '').split(':')[0])) throw new WebError('Nomor ini dipakai bot utama.');
    const existing = db.getJbInstance(target);
    if (existing && ownerOf(existing) !== number) throw new WebError('Nomor bot ini milik akun lain.', 403);
    if (!existing && ownBots(number).length >= MAX_BOTS) throw new WebError(`Satu akun paling banyak ${MAX_BOTS} nomor bot.`);
    return { target, existing };
  }

  async function startBot(number, { nomor, cara, paket, nama }) {
    const { target, existing } = claimable(number, nomor);
    const name = String(nama || '').trim();
    if (name && !cleanBotName(name)) throw new WebError('Nama bot harus 2 sampai 30 karakter dan berisi huruf atau angka.');
    const active = isActive(existing);
    if (active && manager.hasLinkedSession(target)) throw new WebError('Bot ini masih aktif dan sudah tertaut.');
    if (existing && isPaused(existing)) throw new WebError('Paket bot ini masih berjalan. Tekan Nyalakan.');
    if (existing?.status === 'STOPPED_OWNER' && Number(existing.expiresAt || 0) > now()) throw new WebError('Bot ini dihentikan owner. Hubungi owner untuk menyalakannya.', 403);
    const plan = active ? existing.plan : paket === 'trial' ? 'trial' : findJbPlan(paket)?.id;
    if (!plan) throw new WebError('Pilih paketnya dulu.');
    const userJid = existing?.ownerJid || `${number}@s.whatsapp.net`;
    if (!active && plan === 'trial' && !manager.trialEligibleFor(userJid, target)) throw new WebError('Trial gratis sudah pernah dipakai. Pilih paket berbayar.');
    if (!startPerNumber(number, now())) throw new WebError('Terlalu banyak percobaan menautkan. Coba lagi dalam satu jam.', 429);

    const inst = manager.sockets.get(target);
    if (inst?.ready) {
      // Nomor sudah tertaut, tinggal paketnya.
      if (name) setBotName(existing, name);
      if (plan === 'trial') {
        const trial = await manager.startTrial({ ownerJid: userJid, number: target });
        if (!trial.ok) throw new WebError(trial.error);
      } else db.setJbInstance(target, { pendingPlan: plan });
      return;
    }
    const start = cara === 'qr' ? manager.startQr : manager.startPairing;
    const result = await start({ userJid, number: target, plan, viaWeb: true });
    if (!result.ok) {
      if (result.error === 'COOLDOWN') throw new WebError(`Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(result.retryInMs / MINUTE)} menit.`, 429);
      throw new WebError(result.error === 'IN_PROGRESS' ? 'Penautan nomor ini sedang berjalan. Batalkan dulu untuk mengulang.' : result.error);
    }
    if (name) setBotName(db.getJbInstance(target), name);
  }

  const groups = createGroupWeb({ manager, ownBot });
  const admin = createAdminWeb({ manager, now });

  const check = (result) => {
    if (!result.ok) throw new WebError(result.error);
  };

  async function order(record, { paket, metode }) {
    const method = metode === 'auto' ? 'auto' : 'manual';
    const plan = findJbPlan(paket);
    if (!plan) throw new WebError('Paket tidak tersedia.');
    const open = pendingOrder(record);
    if (open?.proofPath) throw new WebError('Bukti pembayaran sebelumnya masih diperiksa owner.');
    const fresh = method === 'manual' || now() - Number(open?.createdAt || 0) < 10 * MINUTE;
    if (open && fresh && open.method === method && open.paket === plan.id && Number(open.harga) === Number(plan.harga)) return;
    if (method === 'auto' && !invoicePerNumber(ownerOf(record), now())) throw new WebError('Terlalu banyak tagihan dibuat. Coba lagi dalam satu jam.', 429);
    // Tagihan QRIS tidak dibatalkan: bila terlanjur dibayar, paketnya tetap harus aktif.
    if (open?.method === 'manual') db.updateJbOrder(open.id, { status: 'CANCELED', canceledAt: now() });
    check(await createJbOrder({ ownerJid: record.ownerJid || `${record.key}@s.whatsapp.net`, number: record.number || record.key, planId: plan.id, method }));
    flushDatabase();
  }

  async function uploadProof(number, req, url) {
    const record = ownBot(number, url.searchParams.get('nomor'));
    const open = pendingOrder(record);
    if (open?.method !== 'manual') throw new WebError('Tidak ada tagihan yang menunggu pembayaran.');
    const buffer = await readBody(req, PROOF_MAX_BYTES);
    const mimetype = sniffProof(buffer);
    if (!mimetype) throw new WebError('Kirim foto JPG, PNG, atau WEBP.');
    const sock = getSock?.();
    if (!sock) throw new WebError('Bot utama belum tersambung ke WhatsApp. Coba lagi sebentar.', 503);
    saveProof(open, { buffer, type: 'image', mimetype });
    const sent = await sendProofToOwners(open, { buffer, type: 'image', mimetype, prefix: config.bot.prefix, sock, numbers: config.owner.numbers || [] });
    if (!sent) logger?.warn?.({ orderId: open.id }, 'jadibot web: bukti tersimpan tetapi tidak ada owner yang menerima');
  }

  const actions = {
    mulai: (number, body) => startBot(number, body),
    nama: (number, body) => check(setBotName(ownBot(number, body.nomor), body.nama)),
    batal: async (number, body) => {
      const record = ownBot(number, body.nomor);
      if (!manager.sockets.has(record.key) || manager.sockets.get(record.key).ready) return;
      // Paket yang sudah dibayar tidak boleh ikut berubah status.
      if (isActive(record)) await manager.cancelLinking(record.key);
      else check(await manager.stopInstance(record.key, { byOwner: false, reason: 'Penautan dibatalkan', silent: true }));
    },
    hentikan: async (number, body) => {
      const record = ownBot(number, body.nomor);
      if (!isActive(record)) throw new WebError('Bot ini tidak sedang aktif.');
      check(await manager.stopInstance(record.key, { byOwner: false, reason: SELF_STOP, silent: true }));
    },
    nyalakan: async (number, body) => {
      const record = ownBot(number, body.nomor);
      if (!isPaused(record)) throw new WebError('Bot ini tidak bisa dinyalakan dari sini.');
      check(await manager.activate({ ownerJid: record.ownerJid, number: record.number || record.key, days: 0, plan: record.plan }));
    },
    pesan: (number, body) => order(ownBot(number, body.nomor), body),
    voucher: async (number, { nomor, kode }) => {
      if (!voucherPerNumber(number, now())) throw new WebError('Terlalu banyak percobaan voucher. Coba lagi dalam satu jam.', 429);
      const { target, existing } = claimable(number, nomor);
      if (existing?.status === 'STOPPED_OWNER' && !isPaused(existing) && Number(existing.expiresAt || 0) > now()) throw new WebError('Bot ini dihentikan owner.', 403);
      await redeemVoucher({ manager, account: number, ownerJid: existing?.ownerJid || `${number}@s.whatsapp.net`, number: target, code: kode, now: now() });
    },
    'keluar-semua': (number) => {
      for (const [key, session] of sessions) if (session.number === number) sessions.delete(key);
    }
  };

  const publicMenus = () =>
    FEATURE_GROUPS.filter((group) => !group.ownerOnly && group.key !== 'donate' && group.commands.length).map((group) => ({
      nama: group.title.replace(/^[^\p{L}]+/u, '').replace(/^Menu /, ''),
      ket: group.description,
      perintah: group.commands.map(({ cmd, desc }) => ({ cmd, desc: desc.replace(/: *!.*$/, '') }))
    }));

  const info = () => ({
    nama: config.bot.name,
    footer: brandFor(null).footer,
    otomatis: autoPaymentReady(),
    trialJam: config.jadibot.trialHours,
    paket: jbPlans().map((plan) => ({ id: plan.id, nama: plan.nama.replace(/\s*\(.*\)$/, ''), harga: formatRupiah(plan.harga) })),
    // Teks bawaan ditulis untuk chat; di web buktinya dikirim lewat tombol.
    // Jumlah perintah asli dari daftar menu, tanpa menu khusus owner.
    menu: publicMenus().map(({ nama, perintah }) => ({ nama, jumlah: perintah.length })),
    // Beberapa perintah dari tiap menu untuk pita berjalan.
    contoh: publicMenus().flatMap(({ perintah }) => perintah.slice(0, 2).map(({ cmd }) => cmd)),
    maksBot: MAX_BOTS,
    caraBayar: config.jadibot.manualInstructions.replace(/ di chat ini/gi, ' lewat tombol di bawah')
  });
  const bills = (number) =>
    db
      .listJbOrders()
      .filter((item) => keyFromJid(item.ownerJid) === number)
      .slice(-30)
      .reverse()
      .map((item) => ({ id: item.id, nomor: item.number, paket: item.type === 'store' ? 'Add-on Store' : findJbPlan(item.paket)?.nama || item.paket, harga: formatRupiah(item.harga), cara: item.method === 'auto' ? 'QRIS' : 'Transfer', status: ORDER_STATUS[item.status] || item.status, at: Number(item.createdAt || 0) }));

  const state = (number) => ({ nomor: number, sekarang: now(), admin: admin.isAdmin(number), pengumuman: readNews(), tagihan: bills(number), bot: ownBots(number).sort((a, b) => a.key.localeCompare(b.key)).map(describe) });

  return async function handle(req, res) {
    const send = (status, body, type = 'application/json; charset=utf-8', headers = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers });
      res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const route = url.pathname;
      if (req.method === 'GET') {
        if (route === '/') {
          const data = info();
          const page = readAsset('src/web/index.html').toString('utf8');
          // Fungsi pengganti dipakai supaya tanda $ di nama bot tidak ditafsirkan.
          const html = page.replaceAll('{{nama}}', () => escapeHtml(data.nama)).replace('{{info}}', () => JSON.stringify(data).replace(/</g, '\\u003c'));
          return send(200, html, 'text/html; charset=utf-8', {
            'Content-Security-Policy': "default-src 'none'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
          });
        }
        const cache = { 'Cache-Control': 'public, max-age=86400' };
        if (FILES.has(route)) {
          const [file, type] = FILES.get(route);
          // Kode halaman berubah bersama update bot, jadi hanya font yang disimpan browser.
          return send(200, readAsset(file), type, type === 'font/woff2' ? cache : {});
        }
        if (route === '/api/perintah') return send(200, publicMenus());
        if (route === '/gambar' || route === '/gambar2') {
          const image = loadMenuImage(route === '/gambar2' ? 'game' : '');
          return image ? send(200, image, sniffProof(image) || 'application/octet-stream', cache) : send(404, '', 'text/plain');
        }
      }
      const key = sessionKey(req);
      const session = sessions.get(key);
      const number = session && session.until > now() ? session.number : '';
      if (req.method === 'GET' && route === '/api/bot') return number ? send(200, state(number)) : send(401, { error: 'Silakan masuk.' });
      if (req.method === 'GET' && route === '/api/qr' && number) {
        const inst = manager.sockets.get(ownBot(number, url.searchParams.get('nomor')).key);
        if (!inst?.qr.last || inst.ready || inst.mode !== 'qr') throw new WebError('QR belum tersedia.', 404);
        return send(200, renderQrPng(inst.qr.last, { width: 512 }), 'image/png');
      }
      if (req.method === 'GET' && number && route.startsWith('/api/grup')) {
        const nomor = url.searchParams.get('nomor');
        return send(200, route === '/api/grup' ? await groups.list(number, nomor) : await groups.detail(number, { nomor, grup: url.searchParams.get('grup') }));
      }
      if (req.method === 'GET' && number && route === '/api/admin') return send(200, admin.overview(number));
      if (req.method === 'GET' && number && route === '/api/admin/bukti') {
        const { image, type } = admin.proof(number, url.searchParams.get('id') || '');
        return send(200, image, type);
      }
      if (req.method === 'GET' && route === '/api/qris' && number) {
        const open = pendingOrder(ownBot(number, url.searchParams.get('nomor')));
        if (open?.method !== 'auto') throw new WebError('Tidak ada tagihan QRIS.', 404);
        const image = await paymentQr(open);
        return send(200, image, sniffProof(image));
      }
      if (req.method !== 'POST' || !route.startsWith('/api/')) throw new WebError('Halaman tidak ditemukan.', 404);
      // Header khusus tidak bisa dikirim situs lain tanpa izin CORS, yang tidak pernah diberikan.
      if (req.headers['x-jadibot-web'] !== '1') throw new WebError('Permintaan ditolak.', 403);

      if (route === '/api/bukti') {
        if (!number) throw new WebError('Silakan masuk.', 401);
        ensureOpen(number);
        if (!changePerNumber(number, now())) throw new WebError('Terlalu banyak permintaan. Coba lagi nanti.', 429);
        await uploadProof(number, req, url);
        return send(200, state(number));
      }
      let body;
      try {
        body = JSON.parse((await readBody(req, JSON_MAX_BYTES)).toString('utf8') || '{}');
      } catch (error) {
        if (error instanceof WebError) throw error;
      }
      if (!body || typeof body !== 'object') throw new WebError('Permintaan tidak valid.');

      const secure = req.socket?.encrypted || String(req.headers['x-forwarded-proto'] || '').startsWith('https') ? '; Secure' : '';
      const cookie = (value, age) => ({ 'Set-Cookie': `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure}` });
      if (route === '/api/otp') return send(200, await requestOtp(body, clientIp(req)));
      if (route === '/api/masuk') {
        const { sid, nomor } = login(body, clientIp(req));
        // Hanya owner yang dipercaya, karena header Host bisa diisi siapa saja.
        const host = String(req.headers.host || '');
        if (secure && config.owner.numbers.includes(nomor) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) db.setSetting(URL_KEY, `https://${host.toLowerCase()}`);
        return send(200, state(nomor), undefined, cookie(sid, SESSION_MS / 1000));
      }
      if (route === '/api/keluar') {
        sessions.delete(key);
        return send(200, {}, undefined, cookie('', 0));
      }
      const name = route.slice('/api/'.length);
      if (number && (name === 'grup-fitur' || name === 'grup-simpan' || name.startsWith('admin/'))) {
        if (!admin.isAdmin(number)) ensureOpen(number);
        if (!changePerNumber(number, now())) throw new WebError('Terlalu banyak permintaan. Coba lagi nanti.', 429);
        if (name === 'grup-fitur') return send(200, await groups.toggle(number, body));
        if (name === 'grup-simpan') return send(200, await groups.save(number, body));
        return send(200, await admin.run(number, name.slice('admin/'.length), body));
      }
      if (!Object.hasOwn(actions, name)) throw new WebError('Halaman tidak ditemukan.', 404);
      if (!number) throw new WebError('Silakan masuk.', 401);
      ensureOpen(number);
      if (!changePerNumber(number, now())) throw new WebError('Terlalu banyak permintaan. Coba lagi nanti.', 429);
      await actions[name](number, body);
      return send(200, state(number));
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (error instanceof WebError) return send(error.status, { error: error.message }, undefined, error.status === 413 ? { Connection: 'close' } : {});
      logger?.error?.({ error: error?.message }, 'jadibot web: permintaan gagal');
      return send(500, { error: 'Terjadi kesalahan. Coba lagi.' });
    }
  };
}

export function startWebServer({ handler, logger = null, cfg = config }) {
  const { web } = cfg.jadibot;
  if (!handler || !web.port || sharesWebhookPort(cfg)) return null;
  const server = http.createServer(handler);
  server.on('error', (error) => logger?.error?.({ error: error.message, port: web.port }, 'Web jadibot gagal dijalankan'));
  server.listen(web.port, web.host, () => logger?.info?.({ alamat: webUrl() || `http://localhost:${web.port}` }, 'Web jadibot aktif'));
  server.unref?.();
  return server;
}
