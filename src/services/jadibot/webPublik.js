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
import { FITUR_BARU } from '../../pembaruan.js';
import { getAccess } from '../aksesBot.js';
import { MAIN_BOT, runInScope } from '../scope.js';
import { TEMA, sampleChampions } from '../kartuJuara.js';
import { createLogos } from '../logoProduk.js';
import { TEMP_PATH, readTemp } from '../mediaSementara.js';
import { hasCustomIcon, iconVersion, isIconRoute, readIcon, saveIcon } from '../ikonWeb.js';
import { renderQrPng } from '../qrImage.js';
import { TURNSTILE_ORIGIN, passesTurnstile, turnstileSiteKey } from '../turnstile.js';
import { CASAKU_WEBHOOK_PATH, receiveCasaku } from '../casaku.js';
import { WEBHOOK_PATH, receiveWebhook } from '../webhookPesanan.js';
import { PROOF_MAX_BYTES, saveProof, sendProofToOwners, sniffProof } from './bukti.js';
import { mainPhone, mainRecord, ownsMain, showsMain } from './botUtama.js';
import { SELF_STOP, keyFromJid } from './manager.js';
import { brandFor, cleanBotName, isTrialRecord, setBotName } from './merekBot.js';
import { autoPaymentReady, createJbOrder, findJbPlan, isValidJbNumber, jbPlans, jbStoreAddon } from './payment.js';
import { FEATURE_GROUPS } from '../../plugins/menu.js';
import { createAdminWeb, planName, readNews, redeemVoucher } from './webAdmin.js';
import { SESSION_MS, createAccounts, googleReady } from './webAkun.js';
import { createBotWeb } from './webBot.js';
import { WebError } from './webError.js';
import { createGroupWeb } from './webGrup.js';
import { createSecurity } from './webKeamanan.js';
import { createTopupWeb, topupReady } from './webTopup.js';
import { URL_KEY, webUrl } from './alamatWeb.js';
import { readUse, usedToday } from './statistikBot.js';

export { webUrl };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MINUTE = 60_000;
const OTP_MS = 5 * MINUTE;
const OTP_TRIES = 5;
const MAX_BOTS = 5;
const JSON_MAX_BYTES = 128 * 1024;
const BACKUP_MAX_BYTES = 4 * 1024 * 1024;
const MEDIA_MAX_BYTES = 7 * 1024 * 1024;
const WEBHOOK_MAX_BYTES = 1024 * 1024;
const LOGO_MAX_BYTES = 1024 * 1024;
const NEW_FEATURE_MS = 30 * 24 * 60 * MINUTE;
const COOKIE = 'jb_web';
const STATE_COOKIE = 'jb_google';
const WEB_DIR = path.join(ROOT, 'src/web');
const FILES = new Map([
  ['/kanit.woff2', ['assets/fonts/kanit-latin-700-italic.woff2', 'font/woff2']],
  ['/onest-500.woff2', ['assets/fonts/onest-latin-500-normal.woff2', 'font/woff2']],
  ['/onest-700.woff2', ['assets/fonts/onest-latin-700-normal.woff2', 'font/woff2']],
  // Hanya berkas yang ada di src/web saat bot dinyalakan yang bisa diminta.
  ...fs.readdirSync(WEB_DIR, { recursive: true }).map((name) => String(name).replaceAll('\\', '/')).filter((name) => /\.(js|css)$/.test(name))
    .map((name) => [`/${name}`, [`src/web/${name}`, name.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8']])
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


/** Proxy di mesin yang sama: loopback, jaringan Docker, atau IP server panel itu sendiri. */
function isLocalProxy(address) {
  const ip = address.replace('::ffff:', '');
  return ip === '::1' || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(ip) || (Boolean(ip) && ip === process.env.SERVER_IP);
}

const viaHttps = (req) => Boolean(req.socket?.encrypted) || String(req.headers['x-forwarded-proto'] || '').startsWith('https');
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

export function createWebHandler({ manager, getSock = () => null, logger = null, now = () => Date.now(), web = config.jadibot.web, fetcher, logos = createLogos({ logger }), prepareLogos = false } = {}) {
  const accounts = createAccounts({ now, logger, fetcher });
  const security = createSecurity({ now, accounts, logger, fetcher, notify: (number, text) => manager.notifyUser(number, text) });
  const tickets = new Map(); // tiket langkah kedua -> { akun, until }
  const otps = new Map(); // nomor -> { hash, until, tries, nextAt }
  const otpPerNumber = createLimiter(5, 60 * MINUTE);
  const otpPerIp = createLimiter(8, 60 * MINUTE);
  // Terlalu banyak pesan ke nomor baru bisa membuat bot utama diblokir WhatsApp.
  const otpTotal = createLimiter(30, 10 * MINUTE);
  const loginPerIp = createLimiter(30, 10 * MINUTE);
  const humanPerIp = createLimiter(40, 10 * MINUTE);
  const passwordPerName = createLimiter(8, 10 * MINUTE);
  const apiPerAccount = createLimiter(20, MINUTE);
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

  async function mustBeHuman(body, ip) {
    if (!turnstileSiteKey()) return;
    if (!body.manusia) throw new WebError('Selesaikan dulu verifikasi "Saya manusia". Bila kotaknya tidak tampil, muat ulang halaman.', 403);
    if (!humanPerIp(ip, now())) throw new WebError('Terlalu banyak percobaan. Coba lagi nanti.', 429);
    if (!(await passesTurnstile(body.manusia))) throw new WebError('Verifikasi "Saya manusia" gagal atau kedaluwarsa. Coba lagi.', 403);
  }

  const sessionId = (req) => String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{48})(?:;|$)`))?.[1] || '';

  function ensureOpen(number) {
    const { banned, maintenance } = getAccess();
    // Owner tetap bisa masuk, sama seperti di chat.
    if (config.owner.numbers.includes(number)) return;
    if (number && Object.values(banned).some((entry) => entry.ids.includes(number))) throw new WebError('Nomor ini tidak bisa memakai bot.', 403);
    if (maintenance) throw new WebError('Bot sedang dalam perbaikan. Coba lagi nanti.', 503);
  }

  // ---------- Masuk ----------
  /** Kode WhatsApp hanya untuk akun yang sudah ada. Owner selalu bisa masuk, juga setelah data kosong. */
  function mustExist(number, ip = '') {
    if (config.owner.numbers.includes(number) || accounts.byNumber(number)) return;
    // Dibatasi supaya halaman ini tidak dipakai untuk mencari nomor siapa saja yang punya akun.
    if (ip && !otpPerIp(ip, now())) throw new WebError('Terlalu banyak permintaan kode. Coba lagi nanti.', 429);
    throw new WebError('Nomor ini belum punya akun. Silakan daftar dulu.', 404);
  }

  async function requestOtp({ nomor, untuk = '' }, ip) {
    const at = now();
    const number = isValidJbNumber(nomor);
    if (!number) throw new WebError('Nomor tidak valid. Contoh: 081234567890.');
    ensureOpen(number);
    if (untuk === 'masuk') mustExist(number, ip);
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
      `🔐 Kode masuk web *${web.brand}*: *${code}*\n\nBerlaku 5 menit. Jangan berikan kode ini kepada siapa pun. Abaikan pesan ini bila bukan kamu yang meminta.`
    );
    if (!sent) {
      otps.delete(number);
      throw new WebError('Kode gagal dikirim. Coba lagi sebentar.', 503);
    }
    return { nomor: number };
  }

  /** Nomor yang terbukti dimiliki pengunjung lewat kode OTP. */
  function verifyOtp(body, ip) {
    try {
      return matchOtp(body, ip);
    } catch (error) {
      if (error.status === 401) security.failed('kode-salah', isValidJbNumber(body.nomor) || body.nomor, ip);
      throw error;
    }
  }

  /** Kata sandi sudah benar, tetapi akunnya memakai dua langkah: kirim kode dan berikan tiket sekali pakai. */
  async function secondStep(account, ip) {
    try {
      await requestOtp({ nomor: account.nomor }, ip);
    } catch (error) {
      // Kode yang baru saja dikirim masih bisa dipakai.
      if (!(otps.get(account.nomor)?.until > now())) throw error;
    }
    for (const [key, item] of tickets) if (item.until <= now()) tickets.delete(key);
    if (tickets.size > 1000) tickets.delete(tickets.keys().next().value);
    const tiket = crypto.randomBytes(24).toString('hex');
    tickets.set(tiket, { akun: account.id, until: now() + OTP_MS });
    return { perluKode: true, tiket, nomor: account.nomor.replace(/^(\d{4})\d+(\d{3})$/, '$1****$2') };
  }

  function matchOtp({ nomor, kode }, ip) {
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
    return number;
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

  // Bot utama hanya untuk halaman pengaturan. Paket, tagihan, dan kendali tetap memakai ownBot.
  const anyBot = (number, value) => (ownsMain(number, value, getSock?.()) ? mainRecord() : ownBot(number, value));
  const instanceOf = (record) => (record.utama ? { ready: Boolean(getSock?.()), socket: getSock?.() } : manager.sockets.get(record.key));
  function describeMain() {
    const sock = getSock?.();
    const { botName, footer } = brandFor(null);
    return {
      nomor: MAIN_BOT, utama: true, telepon: mainPhone(sock), nama: botName, watermark: footer, trial: false, status: sock ? 'aktif' : 'menyambung', paket: 'Bot utama', pilihan: '', sampai: 0,
      prefix: config.bot.prefix, tautan: null, tunggu: 0, pakai: readUse(MAIN_BOT, now()), toko: 0, hariIni: usedToday(MAIN_BOT, now()), bolehTrial: false, order: null
    };
  }

  // Tagihan yang ditampilkan: bukti yang sedang diperiksa lebih dulu, lalu yang terbaru.
  const pendingOrder = (record) => {
    const open = db
      .listJbOrders()
      .filter((item) => item.number === (record.number || record.key) && item.status === 'PENDING' && item.gatewayVia !== 'instance' && (item.method === 'manual' || (item.invoice && !(item.invoice.sampai > 0 && item.invoice.sampai < now()))));
    return open.findLast((item) => item.proofPath) || open.at(-1);
  };

  const safeLink = (value) => (/^https:\/\//.test(value || '') ? value : '');

  /** Gambar QRIS. Diambil server supaya halaman tidak perlu memuat apa pun dari situs lain. */
  async function paymentQr(item) {
    const cached = qrCache.get(item.id);
    if (cached) return cached;
    const { qrLink, paymentLink, qrString } = item.invoice;
    let image = null;
    if (qrString) image = renderQrPng(qrString, { width: 512 });
    else if (safeLink(qrLink)) {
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
      telepon: number,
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
      toko: Number(record.storeExpiresAt || 0) > now() && record.storeActive ? Number(record.storeExpiresAt) : 0,
      hariIni: usedToday(number, now()),
      bolehTrial: !active && manager.trialEligibleFor(record.ownerJid || number, number),
      order: order ? { id: order.id, paket: order.type === 'store' ? 'Add-on Store' : findJbPlan(order.paket)?.nama || order.paket, jenis: order.type, harga: formatRupiah(order.harga), otomatis: order.method === 'auto', link: safeLink(order.invoice?.paymentLink), bukti: Boolean(order.proofPath) } : null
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

  const groups = createGroupWeb({ ownBot: anyBot, instanceOf });
  const bots = createBotWeb({ manager, ownBot: anyBot, instanceOf, groups, now, fetcher });
  const admin = createAdminWeb({ manager, accounts, now, security, getSock: () => getSock?.(), logger });

  const topup = createTopupWeb({ now, logger, allowInvoice: (number) => invoicePerNumber(number, now()), qrImage: paymentQr, logos });

  const check = (result) => {
    if (!result.ok) throw new WebError(result.error);
  };

  async function order(record, { paket, metode }) {
    if (paket === 'store') return orderStore(record, metode);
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

  /** Add-on Store memakai alur bayar yang sama dengan paket. */
  async function orderStore(record, metode) {
    const open = pendingOrder(record);
    if (open?.proofPath) throw new WebError('Bukti pembayaran sebelumnya masih diperiksa owner.');
    if (!invoicePerNumber(ownerOf(record), now())) throw new WebError('Terlalu banyak tagihan dibuat. Coba lagi dalam satu jam.', 429);
    if (open?.method === 'manual') db.updateJbOrder(open.id, { status: 'CANCELED', canceledAt: now() });
    check(await createJbOrder({ type: 'store', ownerJid: record.ownerJid || `${record.key}@s.whatsapp.net`, number: record.number || record.key, method: metode === 'auto' ? 'auto' : 'manual' }));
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
    restart: (number, body) => bots.control.restart(ownBot(number, body.nomor)),
    putuskan: (number, body) => bots.control.putuskan(ownBot(number, body.nomor)),
    'hapus-bot': (number, body) => bots.control['hapus-bot'](ownBot(number, body.nomor))
  };

  const publicMenus = () =>
    FEATURE_GROUPS.filter((group) => !group.ownerOnly && group.key !== 'donate' && group.commands.length).map((group) => ({
      nama: group.title.replace(/^[^\p{L}]+/u, '').replace(/^Menu /, ''),
      ket: group.description,
      perintah: group.commands.map(({ cmd, desc }) => ({ cmd, desc: desc.replace(/: *!.*$/, '') }))
    }));

  const info = () => ({
    brand: web.brand,
    nama: config.bot.name,
    footer: brandFor(null).footer,
    google: googleReady(),
    turnstile: turnstileSiteKey(),
    ikonSendiri: hasCustomIcon(),
    kuota: config.jadibot.kuotaHarian,
    addon: { harga: formatRupiah(jbStoreAddon().harga), hari: jbStoreAddon().hari },
    otomatis: autoPaymentReady(),
    topup: topupReady(),
    trialJam: config.jadibot.trialHours,
    paket: jbPlans().map((plan) => ({ id: plan.id, nama: plan.nama.replace(/\s*\(.*\)$/, ''), harga: formatRupiah(plan.harga) })),
    // Jumlah perintah asli dari daftar menu, tanpa menu khusus owner.
    menu: publicMenus().map(({ nama, perintah }) => ({ nama, jumlah: perintah.length })),
    maksBot: MAX_BOTS,
    tema: Object.entries(TEMA).map(([id, { nama }]) => ({ id, nama })),
    // Teks bawaan ditulis untuk chat; di web buktinya dikirim lewat tombol.
    caraBayar: config.jadibot.manualInstructions.replace(/ di chat ini/gi, ' lewat tombol di bawah')
  });
  /** Isi {{kunci}} di sebuah halaman. Pengganti berupa fungsi supaya tanda $ di nama tidak ditafsirkan. */
  const fill = (file, values) => readAsset(file).toString('utf8').replace(/\{\{(\w+)\}\}/g, (all, key) => values[key]);
  function panelPage() {
    const data = info();
    return fill('src/web/index.html', { brand: escapeHtml(data.brand), ikon: iconVersion(), info: JSON.stringify(data).replace(/</g, '\\u003c') });
  }
  /** Halaman depan. Yang sudah masuk langsung diantar ke dashboard. */
  function frontPage(signedIn) {
    const data = info();
    return fill('src/web/depan.html', {
      brand: escapeHtml(data.brand),
      ikon: iconVersion(),
      alamat: escapeHtml(webUrl()),
      nama: escapeHtml(data.nama),
      trial: data.trialJam,
      jumlah: data.menu.reduce((sum, menu) => sum + menu.jumlah, 0),
      harga: data.paket.map((plan) => `\n        <li><span>${escapeHtml(plan.nama)}</span><b>${escapeHtml(plan.harga)}</b></li>`).join(''),
      tujuan: signedIn ? 'beranda' : 'masuk',
      login: signedIn ? 'Dashboard' : 'Login',
      ucapan: signedIn ? 'Selamat datang lagi!' : 'Cepat log in!',
      buat: signedIn ? 'buat' : 'masuk/daftar',
      daftar: signedIn ? '' : '<a class="daftar" href="/app#/masuk/daftar" data-ucap="Ayo daftar dulu!">Daftar</a>'
    });
  }

  const bills = (number) =>
    db
      .listJbOrders()
      .filter((item) => keyFromJid(item.ownerJid) === number)
      .slice(-30)
      .reverse()
      .map((item) => ({ id: item.id, nomor: item.number, paket: item.type === 'store' ? 'Add-on Store' : findJbPlan(item.paket)?.nama || item.paket, harga: formatRupiah(item.harga), cara: item.method === 'auto' ? 'QRIS' : 'Transfer', status: ORDER_STATUS[item.status] || item.status, at: Number(item.createdAt || 0) }));

  const engineReady = () => Boolean(getSock?.());
  const state = (account) => {
    const number = account.nomor;
    const base = { akun: accounts.describe(account), nomor: number, sekarang: now(), admin: accounts.roleOf(account) !== 'user', mesin: engineReady(), kabar: notices() };
    // Akun Google baru belum punya nomor, jadi belum punya bot.
    return number ? { ...base, tagihan: bills(number), bot: [...(showsMain(number) ? [describeMain()] : []), ...ownBots(number).sort((a, b) => a.key.localeCompare(b.key)).map(describe)] } : { ...base, tagihan: [], bot: [] };
  };

  const maskNumber = (value) => String(value).replace(/^(\d{4})\d+(\d{4})$/, '$1****$2');
  function directory() {
    const at = now();
    return db.listJbInstances().filter((record) => Number(record.expiresAt || 0) > at).map((record) => ({
      nomor: maskNumber(record.number || record.key), nama: brandFor(record).botName, menyala: Boolean(manager.sockets.get(record.key)?.ready), perintah: readUse(record.number || record.key, at).harian.at(-1).jumlah
    })).sort((a, b) => Number(b.menyala) - Number(a.menyala) || b.perintah - a.perintah);
  }

  const samples = new Map();
  /** Pratinjau tema hanya digambar sekali. */
  const themeSample = (tema) => samples.get(tema) || samples.set(tema, sampleChampions(tema)).get(tema);

  /** Isi lonceng: maintenance yang sedang aktif, pengumuman owner, dan fitur baru 30 hari terakhir. */
  function notices() {
    const { maintenance, fitur, menu } = getAccess();
    const news = readNews();
    const closed = [...menu.map((key) => `Menu ${key}`), ...fitur.map((key) => `Fitur ${key}`)];
    const item = (jenis, judul, isi, at = 0) => ({ id: `${jenis}:${crypto.createHash('sha1').update(`${judul}|${isi}|${at}`).digest('hex').slice(0, 12)}`, jenis, judul, isi, at });
    return [
      ...(maintenance ? [item('maintenance', 'Bot sedang maintenance', maintenance)] : []),
      ...(closed.length ? [item('maintenance', 'Sebagian fitur sedang maintenance', `${closed.join(', ')}. Yang lain tetap bisa dipakai.`)] : []),
      ...(news ? [item('pengumuman', 'Pengumuman', news.teks, news.at)] : []),
      ...FITUR_BARU.toReversed().map((entry) => ({ id: `fitur:${entry.id}`, jenis: 'fitur', judul: entry.judul, isi: entry.isi, at: Date.parse(`${entry.tanggal}T12:00:00+07:00`) })).filter((entry) => now() - entry.at < NEW_FEATURE_MS)
    ];
  }

  /** Alamat dasar untuk kembali dari Google. Google hanya menerima alamat yang sudah didaftarkan. */
  const baseUrl = (req, secure) => webUrl() || (secure && /^[a-z0-9.-]+$/i.test(req.headers.host || '') ? `https://${req.headers.host}` : '');

  // ---------- API publik dengan token ----------
  async function publicApi(req, route, send) {
    const account = accounts.byToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    if (!account?.nomor) return send(401, { ok: false, message: 'Token API tidak valid.' });
    if (!apiPerAccount(account.id, now())) return send(429, { ok: false, message: 'Batas 20 permintaan per menit terlewati.' });
    try {
      ensureOpen(account.nomor);
      if (req.method === 'GET' && route === '/api/v1/bot') {
        return send(200, { ok: true, data: [...(showsMain(account.nomor) ? [describeMain()] : []), ...ownBots(account.nomor).map(describe)].map(({ telepon: nomor, nama, status, paket, sampai }) => ({ nomor, nama, status, paket, sampai })) });
      }
      if (req.method === 'POST' && route === '/api/v1/kirim') {
        const body = JSON.parse((await readBody(req, JSON_MAX_BYTES)).toString('utf8') || '{}');
        return send(200, { ok: true, data: await bots.send(account.nomor, body || {}) });
      }
      return send(404, { ok: false, message: 'Endpoint tidak ada.' });
    } catch (error) {
      if (error instanceof SyntaxError) return send(400, { ok: false, message: 'Isi permintaan harus JSON.' });
      if (error instanceof WebError) return send(error.status, { ok: false, message: error.message });
      logger?.error?.({ error: error?.message }, 'jadibot web: API gagal');
      return send(500, { ok: false, message: 'Terjadi kesalahan. Coba lagi.' });
    }
  }

  // Logo diambil lebih dulu supaya sudah ada saat pembeli pertama datang.
  if (prepareLogos) setTimeout(() => void topup.catalog().catch(() => {}), MINUTE).unref();

  return async function handle(req, res) {
    const send = (status, body, type = 'application/json; charset=utf-8', headers = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...(viaHttps(req) ? { 'Strict-Transport-Security': 'max-age=15552000' } : {}), ...headers });
      res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const route = url.pathname;
      const query = Object.fromEntries(url.searchParams);
      const secure = viaHttps(req) ? '; Secure' : '';
      const cookie = (value, age) => `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure}`;
      if (route.startsWith('/api/v1/')) return await publicApi(req, route, send);
      if (req.method === 'GET') {
        if (route === '/' || route === '/app') {
          const html = route === '/' ? frontPage(Boolean(accounts.session(sessionId(req)))) : panelPage();
          // Hanya panel yang memakai Turnstile. Cloudflare perlu tahu domain asalnya, tanpa alamat lengkapnya.
          const outside = route === '/app' ? ` ${TURNSTILE_ORIGIN}` : '';
          return send(200, html, 'text/html; charset=utf-8', {
            ...(outside ? { 'Referrer-Policy': 'strict-origin' } : {}),
            'Content-Security-Policy': `default-src 'none'; img-src 'self' blob:; font-src 'self'; manifest-src 'self'; connect-src 'self'; style-src 'self'; script-src 'self'${outside}; frame-src ${outside.trim() || "'none'"}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
          });
        }
        const cache = { 'Cache-Control': 'public, max-age=86400' };
        if (isIconRoute(route)) return send(200, readIcon(route), 'image/png', cache);
        if (route === '/manifest.webmanifest') {
          const icon = (size) => ({ src: `/ikon-${size}.png?v=${iconVersion()}`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' });
          return send(200, JSON.stringify({ name: web.brand, short_name: web.brand, start_url: '/app', scope: '/', display: 'standalone', background_color: '#1d1640', theme_color: '#1d1640', icons: [icon(192), icon(512)] }), 'application/manifest+json; charset=utf-8');
        }
        if (FILES.has(route)) {
          const [file, type] = FILES.get(route);
          // Kode halaman berubah bersama update bot, jadi hanya font yang disimpan browser.
          return send(200, readAsset(file), type, type === 'font/woff2' ? cache : {});
        }
        if (route === '/api/perintah') return send(200, publicMenus());
        if (route === '/tema-juara') {
          const image = Object.hasOwn(TEMA, query.tema) ? await themeSample(query.tema) : null;
          return image ? send(200, image, 'image/jpeg', cache) : send(404, '', 'text/plain');
        }
        if (route.startsWith(TEMP_PATH)) {
          const item = readTemp(route, now());
          return item && sniffProof(item.buffer) ? send(200, item.buffer, sniffProof(item.buffer)) : send(404, '', 'text/plain');
        }
        if (route === '/gambar') {
          const image = loadMenuImage();
          return image ? send(200, image, sniffProof(image) || 'application/octet-stream', cache) : send(404, '', 'text/plain');
        }
      }
      if (req.method === 'POST' && route === CASAKU_WEBHOOK_PATH) {
        const result = receiveCasaku((await readBody(req, WEBHOOK_MAX_BYTES)).toString('utf8'), req.headers['x-casaku-signature'], logger);
        return send(result.status, result.body);
      }
      if (req.method === 'POST' && route === WEBHOOK_PATH) {
        const raw = (await readBody(req, WEBHOOK_MAX_BYTES)).toString('utf8');
        const result = receiveWebhook(raw, req.headers['x-signature'], { now: now(), logger, event: String(req.headers['x-event'] || '') });
        return send(result.status, result.body);
      }
      const sid = sessionId(req);
      const account = accounts.session(sid);
      const number = account?.nomor || '';
      if (req.method === 'GET' && route === '/api/bot') return account ? send(200, state(account)) : send(401, { error: 'Silakan masuk.' });

      // Google mengembalikan pengunjung lewat GET (dengan Secret) atau formulir POST (tanpa Secret).
      if (route === '/auth/google/balik' || (req.method === 'GET' && route === '/auth/google')) {
        const go = (target, cookies = []) => send(303, '', 'text/plain', { Location: target, 'Set-Cookie': [`${STATE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/auth/google; Max-Age=0${secure}`, ...cookies] });
        const toGoogle = (options) => {
          const { state: value, url: target, direct } = accounts.googleStart(options);
          return send(302, '', 'text/plain', { Location: target, 'Set-Cookie': `${STATE_COOKIE}=${value}; HttpOnly; ${direct ? 'SameSite=None; Secure' : `SameSite=Lax${secure}`}; Path=/auth/google; Max-Age=600` });
        };
        try {
          if (route === '/auth/google') {
            const base = baseUrl(req, Boolean(secure));
            if (!base) throw new WebError('belum-siap');
            if (!loginPerIp(clientIp(req), now())) throw new WebError('gagal');
            return toGoogle({ base, link: query.hubungkan === '1' && account ? account.id : '' });
          }
          if (req.method === 'GET' || req.method === 'POST') {
            const reply = req.method === 'POST' ? Object.fromEntries(new URLSearchParams((await readBody(req, 32 * 1024)).toString('utf8'))) : query;
            if (reply.error) return go('/app#/masuk/batal');
            const cookieState = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=([\\w-]+)`))?.[1] || '';
            const signed = await accounts.googleFinish({ state: reply.state, code: reply.code, idToken: reply.id_token, cookieState });
            if (signed.nomor) ensureOpen(signed.nomor);
            security.entered(signed, clientIp(req), req.headers['user-agent']);
            return go('/app#/beranda', [cookie(accounts.open(signed), SESSION_MS / 1000)]);
          }
        } catch (error) {
          if (error.message === 'ulang') {
            logger?.warn?.({}, 'jadibot web: GOOGLE_CLIENT_SECRET ditolak Google, login dilanjutkan tanpa Secret. Kosongkan atau perbaiki nilainya.');
            return toGoogle({ base: baseUrl(req, Boolean(secure)), link: error.link, retry: true });
          }
          if (!(error instanceof WebError)) logger?.warn?.({ error: error?.message }, 'jadibot web: login Google gagal');
          return go(`/app#/masuk/${['belum-siap', 'dipakai'].includes(error.message) ? error.message : 'gagal'}`);
        }
      }

      if (req.method === 'GET' && number) {
        const inst = route === '/api/qr' ? manager.sockets.get(ownBot(number, query.nomor).key) : null;
        switch (route) {
          case '/api/qr':
            if (!inst?.qr.last || inst.ready || inst.mode !== 'qr') throw new WebError('QR belum tersedia.', 404);
            return send(200, renderQrPng(inst.qr.last, { width: 512 }), 'image/png');
          case '/api/qris': {
            const open = pendingOrder(ownBot(number, query.nomor));
            if (open?.method !== 'auto') throw new WebError('Tidak ada tagihan QRIS.', 404);
            const image = await paymentQr(open);
            return send(200, image, sniffProof(image));
          }
          case '/api/topup':
            return send(200, await topup.catalog());
          case '/api/topup/produk':
            return send(200, await topup.product(query, accounts.roleOf(account) === 'owner'));
          case '/api/topup/logo': {
            const image = topup.logo(query.id);
            return image ? send(200, image, sniffProof(image), { 'Cache-Control': 'private, max-age=604800' }) : send(404, '', 'text/plain');
          }
          case '/api/topup/pesanan':
            return send(200, topup.list(number));
          case '/api/topup/qr': {
            const image = await topup.qr(number, query.id);
            return send(200, image, sniffProof(image));
          }
          case '/api/grup':
            return send(200, await groups.list(number, query.nomor));
          case '/api/audio-hf':
            return send(200, groups.sounds(number, query.nomor));
          case '/api/grup/detail':
            return send(200, await groups.detail(number, query));
          case '/api/atur':
            return send(200, bots.read(number, query.nomor));
          case '/api/log':
            return send(200, bots.logs(number, query.nomor));
          case '/api/cadangan': {
            const data = bots.backup(number, query.nomor);
            return send(200, JSON.stringify(data, null, 2), undefined, { 'Content-Disposition': `attachment; filename="cadangan_${data.nomor}_${data.dibuat.slice(0, 10)}.json"` });
          }
          case '/api/gambar-bot': {
            const { image, type } = bots.image(number, query.nomor);
            return send(200, image, type);
          }
          case '/api/pinterest':
            if (!changePerNumber(number, now())) throw new WebError('Terlalu banyak permintaan. Coba lagi nanti.', 429);
            return send(200, await bots.pinSearch(query.cari));
          case '/api/pinterest/gambar': {
            const image = await bots.pinImage(query.url);
            return send(200, image, sniffProof(image));
          }
        }
      }
      if (req.method === 'GET' && account) {
        if (route === '/api/daftar-bot') return send(200, directory());
        if (route === '/api/admin/topup') {
          if (accounts.roleOf(account) !== 'owner') throw new WebError('Halaman ini khusus owner.', 403);
          return send(200, await topup.problems());
        }
        if (route === '/api/admin') return send(200, admin.overview(account));
        if (route === '/api/admin/bukti') {
          const { image, type } = admin.proof(account, query.id || '');
          return send(200, image, type);
        }
      }
      if (req.method !== 'POST' || !route.startsWith('/api/')) throw new WebError('Halaman tidak ditemukan.', req.method === 'GET' && !account && route.startsWith('/api/') ? 401 : 404);
      // Header khusus tidak bisa dikirim situs lain tanpa izin CORS, yang tidak pernah diberikan.
      if (req.headers['x-jadibot-web'] !== '1') throw new WebError('Permintaan ditolak.', 403);

      const raw = { '/api/bukti': PROOF_MAX_BYTES, '/api/gambar-bot': PROOF_MAX_BYTES, '/api/media': MEDIA_MAX_BYTES, '/api/topup/logo': LOGO_MAX_BYTES, '/api/admin/ikon': LOGO_MAX_BYTES }[route];
      if (raw) {
        if (!number) throw new WebError('Silakan masuk.', 401);
        ensureOpen(number);
        if (!changePerNumber(account.id, now())) throw new WebError('Terlalu banyak permintaan. Coba lagi nanti.', 429);
        if (route === '/api/bukti') {
          await uploadProof(number, req, url);
          return send(200, state(account));
        }
        if (route === '/api/admin/ikon') {
          if (accounts.roleOf(account) !== 'owner') throw new WebError('Logo web hanya bisa diganti owner.', 403);
          const image = await readBody(req, raw);
          if (saveIcon(image.length ? image : null) === false) throw new WebError('Logo harus berupa gambar PNG 512x512.');
          return send(200, { ikon: iconVersion(), sendiri: hasCustomIcon() });
        }
        if (route === '/api/topup/logo') {
          if (accounts.roleOf(account) !== 'owner') throw new WebError('Gambar produk hanya bisa diganti owner.', 403);
          const image = await readBody(req, raw);
          return send(200, await topup.setLogo(query, image.length ? image : null));
        }
        const buffer = await readBody(req, raw);
        return send(200, route === '/api/media' ? bots.holdMedia(number, buffer) : await bots.uploadImage(number, query.nomor, buffer));
      }
      let body;
      try {
        body = JSON.parse((await readBody(req, route === '/api/atur/pulihkan' && number ? BACKUP_MAX_BYTES : JSON_MAX_BYTES)).toString('utf8') || '{}');
      } catch (error) {
        if (error instanceof WebError) throw error;
      }
      if (!body || typeof body !== 'object') throw new WebError('Permintaan tidak valid.');

      const signIn = (who, extra = {}) => {
        security.entered(who, clientIp(req), req.headers['user-agent']);
        return send(200, { ...state(who), ...extra }, undefined, { 'Set-Cookie': cookie(accounts.open(who), SESSION_MS / 1000) });
      };
      if (['/api/otp', '/api/masuk-sandi', '/api/daftar'].includes(route)) await mustBeHuman(body, clientIp(req));
      if (route === '/api/otp') return send(200, await requestOtp(body, clientIp(req)));
      if (route === '/api/masuk') {
        const nomor = verifyOtp(body, clientIp(req));
        // Hanya owner yang dipercaya, karena header Host bisa diisi siapa saja.
        const host = String(req.headers.host || '');
        if (secure && config.owner.numbers.includes(nomor) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) db.setSetting(URL_KEY, `https://${host.toLowerCase()}`);
        mustExist(nomor);
        return signIn(accounts.forNumber(nomor));
      }
      if (route === '/api/masuk-sandi') {
        if (!loginPerIp(clientIp(req), now()) || !passwordPerName(String(body.siapa).toLowerCase().slice(0, 60), now())) throw new WebError('Terlalu banyak percobaan. Tunggu 10 menit, atau masuk dengan kode WhatsApp.', 429);
        let who;
        try {
          who = await accounts.loginPassword(body);
        } catch (error) {
          if (error.status === 401) security.failed('sandi-salah', body.siapa, clientIp(req));
          throw error;
        }
        ensureOpen(who.nomor);
        return who.dua && who.nomor ? send(200, await secondStep(who, clientIp(req))) : signIn(who);
      }
      if (route === '/api/masuk-dua') {
        const ticket = tickets.get(String(body.tiket));
        const who = ticket && ticket.until > now() ? accounts.get(ticket.akun) : null;
        if (!who?.nomor) throw new WebError('Waktunya habis. Masukkan kata sandi lagi.', 401);
        verifyOtp({ nomor: who.nomor, kode: body.kode }, clientIp(req));
        tickets.delete(String(body.tiket));
        return signIn(who);
      }
      if (route === '/api/daftar') {
        if (!loginPerIp(clientIp(req), now())) throw new WebError('Terlalu banyak percobaan. Coba lagi nanti.', 429);
        accounts.checkRegistration(body);
        return send(200, await requestOtp({ nomor: body.nomor }, clientIp(req)));
      }
      if (route === '/api/daftar/selesai') {
        // Isian diperiksa dulu supaya kode tidak hangus karena salah isi.
        const data = accounts.checkRegistration(body);
        const { account: who, kept } = await accounts.register(verifyOtp(body, clientIp(req)), data);
        return signIn(who, { sudahAda: kept });
      }
      if (route === '/api/lupa-sandi') {
        const password = accounts.cleanPassword(body.baru, [body.nomor]);
        return signIn(await accounts.resetPassword(verifyOtp(body, clientIp(req)), password));
      }
      if (route === '/api/keluar') {
        accounts.close(sid);
        return send(200, {}, undefined, { 'Set-Cookie': cookie('', 0) });
      }
      const name = route.slice('/api/'.length);
      if (!account) throw new WebError('Silakan masuk.', 401);
      if (!changePerNumber(account.id, now())) throw new WebError('Terlalu banyak permintaan. Coba lagi nanti.', 429);
      if (name === 'keluar-semua') {
        accounts.closeAll(account.id);
        return send(200, {}, undefined, { 'Set-Cookie': cookie('', 0) });
      }
      if (name === 'hubungkan-nomor') {
        if (number) throw new WebError('Akun ini sudah punya nomor WhatsApp.');
        return signIn(accounts.attachNumber(account, verifyOtp(body, clientIp(req))));
      }
      if (name === 'admin/topup-ulang') {
        if (accounts.roleOf(account) !== 'owner') throw new WebError('Aksi ini khusus owner.', 403);
        await topup.retryAsOwner(body);
        return send(200, await topup.problems());
      }
      if (name.startsWith('admin/')) return send(200, await admin.run(account, name.slice('admin/'.length), body));
      if (!number) throw new WebError('Hubungkan nomor WhatsApp dulu.', 403);
      ensureOpen(number);
      if (name.startsWith('akun/')) {
        const jobs = { profil: () => accounts.setProfile(account, body), username: () => accounts.setUsername(account, body.username), sandi: async () => { await accounts.setPassword(account, body); security.record('sandi-diganti', account.username || number, clientIp(req)); }, 'dua-langkah': async () => { await accounts.setTwoStep(account, body); security.record(body.nyala === true ? 'dua-langkah-nyala' : 'dua-langkah-mati', account.username || number, clientIp(req)); }, 'lepas-google': () => accounts.unlinkGoogle(account), token: () => ({ token: accounts.createToken(account) }) };
        const job = name.slice('akun/'.length);
        if (!Object.hasOwn(jobs, job)) throw new WebError('Halaman tidak ditemukan.', 404);
        const extra = await jobs[job]();
        return send(200, { ...state(accounts.get(account.id)), ...(extra?.token ? extra : {}) });
      }
      if (name === 'grup-fitur') return send(200, await groups.toggle(number, body));
      if (name === 'grup-simpan') return send(200, await groups.save(number, body));
      if (name === 'grup-pintu') return send(200, await groups.gate(number, body));
      if (name.startsWith('topup/')) return send(200, await topup.run(number, name.slice('topup/'.length), body));
      if (name.startsWith('atur/')) return send(200, await bots.save(number, name.slice('atur/'.length), body));
      if (!Object.hasOwn(actions, name)) throw new WebError('Halaman tidak ditemukan.', 404);
      await actions[name](number, body);
      return send(200, state(account));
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
