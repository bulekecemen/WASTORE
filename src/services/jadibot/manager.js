/**
 * Manager instance jadibot: satu socket, listener, antrean, dan sesi per instance.
 * Error satu instance tidak pernah keluar ke proses bot utama.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db from '../../db.js';
import { getText } from '../../helpers.js';
import { renderQrPng } from '../qrImage.js';
import { createSessionStore } from './sessionStore.js';
import { handleInstanceCommand } from './instanceHandler.js';
import { normalizeJbNumber, isValidJbNumber } from './payment.js';
import { createBaileysSocket } from './baileysFactory.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const DAY_MS = 86_400_000;
const RATE_WINDOW_MS = 10_000;
const RATE_MAX = 15;

export function keyFromJid(jid = '') {
  return String(jid || '').replace(/@.*/, '').replace(/\D/g, '');
}

export function createJadibotManager({
  createSocket = createBaileysSocket,
  sessionStore,
  logger = null,
  getUserSock = () => null,
  now = () => Date.now(),
  logDir = null,
  reconnectDelayMs = 3000,
  renderQr = renderQrPng
} = {}) {
  const store =
    sessionStore ||
    createSessionStore({
      baseDir: config.jadibot.sessionDir,
      secret: config.jadibot.secret,
      graceDays: config.jadibot.archiveGraceDays
    });
  const logsRoot = logDir ? path.resolve(logDir) : path.resolve(ROOT, config.jadibot.logDir);
  const sockets = new Map(); // key -> instance state
  const counters = { socketsCreated: 0, socketsClosed: 0 };

  function writeLog(number, level, message, meta) {
    try {
      fs.mkdirSync(logsRoot, { recursive: true });
      const line = JSON.stringify({ at: new Date(now()).toISOString(), level, message, ...(meta || {}) });
      fs.appendFileSync(path.join(logsRoot, `${String(number || 'unknown').replace(/\D/g, '') || 'unknown'}.log`), `${line}\n`);
    } catch {
      // Log tidak boleh membuat instance crash.
    }
    try {
      const fn = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'debug';
      logger?.[fn]?.({ number, ...(meta || {}) }, `jadibot: ${message}`);
    } catch {
      // Abaikan error logger.
    }
  }

  function instanceLogger(number) {
    const base = typeof logger === 'object' && logger ? logger : {};
    const wrap = (level) => (obj, msg) => {
      const text = typeof obj === 'string' ? obj : msg || obj?.msg || '';
      if (level === 'error' || level === 'warn') writeLog(number, level, text, typeof obj === 'object' ? { detail: obj } : undefined);
      try {
        base[level]?.(obj, msg);
      } catch {
        // Abaikan.
      }
    };
    return {
      level: 'warn',
      trace: () => {},
      debug: () => {},
      info: () => {},
      warn: wrap('warn'),
      error: wrap('error'),
      fatal: wrap('error'),
      child: () => instanceLogger(number)
    };
  }

  async function notifyUser(ownerJid, text, options = {}) {
    const jid = String(ownerJid || '').includes('@') ? String(ownerJid) : `${keyFromJid(ownerJid)}@s.whatsapp.net`;
    const mainSock = getUserSock?.();
    if (!mainSock || typeof mainSock.sendMessage !== 'function' || !keyFromJid(jid)) return false;
    try {
      await mainSock.sendMessage(jid, { text }, { antiban: false, ...options });
      return true;
    } catch (error) {
      writeLog(keyFromJid(jid), 'warn', 'gagal kirim notifikasi ke chat', { error: error?.message });
      return false;
    }
  }

  const activeStatus = (record, at = now()) =>
    Boolean(record && ['ACTIVE', 'TRIAL'].includes(record.status) && Number(record.expiresAt || 0) > at);

  function countOtherActive(exceptKey, at = now()) {
    return db.listJbInstances().filter((item) => item.key !== exceptKey && activeStatus(item, at)).length;
  }

  function clearTimers(inst) {
    if (!inst) return;
    for (const key of ['pairingTimer', 'qrRefreshTimer', 'qrTimeoutTimer', 'reconnectTimer']) {
      if (inst[key]) {
        clearTimeout(inst[key]);
        inst[key] = null;
      }
    }
  }

  function resetState(inst) {
    clearTimers(inst);
    inst.pairing = { code: '', failures: 0, expiresAt: 0 };
    inst.qr = { last: '', refreshCount: 0, startedAt: 0 };
  }

  function detachSocket(inst) {
    if (!inst) return;
    clearTimers(inst);
    inst.closing = true;
    try {
      Promise.resolve(inst.socket?.close?.()).catch(() => {});
    } catch {
      // Abaikan.
    }
    counters.socketsClosed += 1;
  }

  function sessionKeyFor(record) {
    return record?.number || record?.key;
  }

  async function failPairing(inst, reason) {
    if (inst.closing || inst.ready) return;
    const at = now();
    inst.pairing.failures += 1;
    const max = config.jadibot.maxPairingAttempts;
    if (inst.pairing.failures >= max) {
      detachSocket(inst);
      sockets.delete(inst.key);
      db.setJbInstance(inst.key, { status: 'PENDING', cooldownUntil: at + config.jadibot.pairingCooldownMs });
      sessionStore.archive(inst.sessionKey);
      writeLog(inst.number, 'warn', 'pairing gagal mencapai batas, masuk cooldown', { reason });
      await notifyUser(
        inst.ownerJid,
        `⛔ Pairing gagal ${max} kali. Coba lagi setelah ${Math.ceil(config.jadibot.pairingCooldownMs / 60000)} menit.`
      );
      return;
    }
    await requestPairing(inst, reason);
  }

  async function requestPairing(inst, reason = '') {
    if (inst.closing) return;
    try {
      clearTimeout(inst.pairingTimer);
      const raw = await inst.socket.requestPairingCode(inst.pairingPhone);
      if (inst.closing || inst.ready) return;
      const code = String(raw || '').toUpperCase();
      const ttl = config.jadibot.pairingCodeTtlMs;
      inst.pairing.code = code;
      inst.pairing.expiresAt = now() + ttl;
      const formatted = code.match(/.{1,4}/g)?.join('-') || code;
      db.setJbInstance(inst.key, { number: inst.number, pairingStartedAt: inst.pairingStartedAt || now() });
      await notifyUser(
        inst.ownerJid,
        `${reason ? `${reason}\n\n` : ''}🔐 *Kode Pairing: ${formatted}*\n\n` +
          `1. Buka WhatsApp → Setelan → Perangkat Tertaut\n` +
          `2. Tautkan Perangkat → Tautkan dengan nomor telepon\n` +
          `3. Masukkan kode di atas (berlaku ${Math.round(ttl / 1000)} detik).\n\n` +
          `Percobaan ke-${inst.pairing.failures + 1} dari ${config.jadibot.maxPairingAttempts}.`
      );
      inst.pairingTimer = setTimeout(() => {
        if (!inst.closing && !inst.ready) void failPairing(inst, 'Kode pairing kedaluwarsa.');
      }, ttl);
      inst.pairingTimer.unref?.();
    } catch (error) {
      writeLog(inst.number, 'error', 'gagal minta kode pairing', { error: error?.message });
      await failPairing(inst, 'Gagal membuat kode pairing.');
    }
  }

  async function sendQr(inst, qr, { refresh = false } = {}) {
    try {
      const png = renderQr(qr, { width: 512 });
      const mainSock = getUserSock?.();
      const ownerJid = inst.ownerJid.includes('@') ? inst.ownerJid : `${inst.ownerJid}@s.whatsapp.net`;
      if (mainSock && typeof mainSock.sendMessage === 'function') {
        await mainSock.sendMessage(
          ownerJid,
          {
            image: png,
            caption:
              `${refresh ? '🔄 QR diperbarui' : '📱 Scan QR untuk Jadi Bot'}\n\n` +
              `Buka WhatsApp → Perangkat Tertaut → Tautkan Perangkat → Scan QR ini.\n` +
              `QR berlaku ${Math.round(config.jadibot.qrRefreshMs / 1000)} detik dan dibatalkan otomatis setelah ${Math.round(config.jadibot.qrTimeoutMs / 60000)} menit tanpa scan.`
          },
          { antiban: false }
        );
      }
      writeLog(inst.number, 'debug', refresh ? 'QR diperbarui' : 'QR dikirim');
    } catch (error) {
      writeLog(inst.number, 'error', 'gagal kirim QR', { error: error?.message });
    }
  }

  function handleQr(inst, qr) {
    if (inst.closing || inst.ready || !qr) return;
    const same = inst.qr.last === qr;
    inst.qr.last = qr;
    if (!inst.qr.startedAt) {
      inst.qr.startedAt = now();
      inst.qrTimeoutTimer = setTimeout(() => {
        if (inst.closing || inst.ready) return;
        detachSocket(inst);
        sockets.delete(inst.key);
        const record = db.getJbInstance(inst.key);
        if (record && !activeStatus(record)) sessionStore.deleteSession(inst.sessionKey);
        writeLog(inst.number, 'warn', 'QR dibatalkan karena tidak scan dalam batas waktu');
        void notifyUser(inst.ownerJid, '⌛ QR kedaluwarsa karena tidak disambungkan dalam 3 menit. Silakan tekan *QR Code* lagi.');
      }, config.jadibot.qrTimeoutMs);
      inst.qrTimeoutTimer.unref?.();
    }
    if (!same || !inst.qr.refreshTimerArmed) void sendQr(inst, qr);
    inst.qr.refreshTimerArmed = true;
    if (inst.qrRefreshTimer) clearTimeout(inst.qrRefreshTimer);
    inst.qrRefreshTimer = setTimeout(() => {
      if (inst.closing || inst.ready) return;
      inst.qr.refreshCount += 1;
      if (inst.qr.last) void sendQr(inst, inst.qr.last, { refresh: true });
      // Timer berikutnya dipasang ulang saat QR baru masuk dari WhatsApp.
    }, config.jadibot.qrRefreshMs);
    inst.qrRefreshTimer.unref?.();
  }

  async function handleOpen(inst) {
    if (inst.closing) return;
    clearTimers(inst);
    inst.ready = true;
    const at = now();
    let record = db.getJbInstance(inst.key);
    if (!record) record = db.setJbInstance(inst.key, { ownerJid: inst.ownerJid, number: inst.number });

    let startedTrial = false;
    if (!record.trialUsed) {
      const trialMs = config.jadibot.trialHours * 3_600_000;
      record = db.setJbInstance(inst.key, {
        number: inst.number,
        ownerJid: inst.ownerJid,
        status: 'TRIAL',
        plan: record.plan || 'trial',
        trialUsed: true,
        trialStartedAt: at,
        expiresAt: at + trialMs,
        warned1: 0,
        warned3: 0,
        cooldownUntil: 0
      });
      startedTrial = true;
    } else if (!activeStatus(record, at)) {
      // Trial sudah pernah dipakai dan tidak ada paket aktif: tutup lagi.
      detachSocket(inst);
      sockets.delete(inst.key);
      sessionStore.archive(inst.sessionKey);
      writeLog(inst.number, 'info', 'tersambung tanpa paket aktif, socket ditutup');
      await notifyUser(
        inst.ownerJid,
        `ℹ️ Nomor *${inst.number}* tersambung, tetapi trial sudah pernah dipakai dan paket tidak aktif. Beli paket lewat menu *jadibot*.`
      );
      return;
    }

    const skipNotice = Boolean(inst.suppressOpenNotice);
    inst.suppressOpenNotice = false;
    if (!skipNotice) {
      const text =
        `✅ *Bot jadibot aktif!*\n\nNomor: *${inst.number}*\n` +
        (startedTrial
          ? `Trial gratis ${config.jadibot.trialHours} jam aktif.\n`
          : `Paket aktif sampai ${new Date(Number(record.expiresAt)).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.\n`) +
        `Ketik *${record.prefix || config.jadibot.prefix}menu* di nomor bot untuk mulai.`;
      await notifyUser(inst.ownerJid, text);
      try {
        await inst.socket.sendMessage(`${inst.number}@s.whatsapp.net`, { text });
      } catch (error) {
        writeLog(inst.number, 'warn', 'gagal kirim konfirmasi ke nomor instance', { error: error?.message });
      }
    }
    writeLog(inst.number, 'info', skipNotice ? 'instance tersambung ulang' : startedTrial ? 'instance tersambung (trial)' : 'instance tersambung');

    // Proses pesan yang masuk sebelum sesi siap agar tidak hilang.
    const pending = inst.pendingMessages.splice(0);
    for (const message of pending) handleInstanceMessage(inst, message);
  }

  function handleClose(inst, info = {}) {
    if (inst.closing) return;
    writeLog(inst.number, 'warn', 'koneksi instance ditutup', { statusCode: info.statusCode });
    if (!inst.ready) {
      if (inst.mode === 'pairing') {
        void failPairing(inst, 'Kode salah atau ditolak WhatsApp. Kode baru dikirim.');
      } else if (inst.mode === 'qr') {
        if (sockets.get(inst.key) === inst) sockets.delete(inst.key);
      }
      return;
    }
    // Putus setelah tersambung: sambung ulang tanpa membuat instance ganda.
    const record = db.getJbInstance(inst.key);
    if (info.loggedOut || !activeStatus(record)) {
      detachSocket(inst);
      sockets.delete(inst.key);
      return;
    }
    inst.ready = false;
    if (inst.reconnectTimer) return;
    inst.reconnectTimer = setTimeout(() => {
      inst.reconnectTimer = null;
      if (inst.closing || sockets.get(inst.key) !== inst) return;
      void reconnectInstance(inst);
    }, reconnectDelayMs);
    inst.reconnectTimer.unref?.();
  }

  async function reconnectInstance(inst) {
    try {
      const replacement = await createSocket({
        number: inst.number,
        sessionDir: store.sessionDir(inst.sessionKey),
        logger: instanceLogger(inst.number)
      });
      counters.socketsCreated += 1;
      const previous = inst.socket;
      inst.socket = replacement;
      inst.closing = false;
      inst.ready = false;
      inst.suppressOpenNotice = true;
      wireEvents(inst);
      try {
        Promise.resolve(previous?.close?.()).catch(() => {});
      } catch {
        // Abaikan.
      }
    } catch (error) {
      writeLog(inst.number, 'error', 'reconnect instance gagal', { error: error?.message });
      handleClose(inst, { statusCode: 0 });
    }
  }

  function wireEvents(inst) {
    inst.socket.on('qr', (qr) => {
      if (inst.mode === 'pairing') {
        if (!inst.pairing.code) void requestPairing(inst);
      } else {
        handleQr(inst, qr);
      }
    });
    inst.socket.on('open', () => void handleOpen(inst));
    inst.socket.on('close', (info) => handleClose(inst, info || {}));
    inst.socket.on('message', (message) => handleInstanceMessage(inst, message));
  }

  async function createInstance({ key, ownerJid, number, mode, pairingPhone = '', restoreSession = true }) {
    const record = db.getJbInstance(key) || {};
    const sessionKey = number || key;
    if (restoreSession) {
      store.restore(sessionKey);
      if (sessionKey !== key) store.restore(key);
    }
    const inst = {
      key,
      ownerJid,
      number,
      sessionKey,
      mode,
      pairingPhone,
      ready: false,
      closing: false,
      socket: null,
      chain: Promise.resolve(),
      pendingMessages: [],
      rate: [],
      suppressOpenNotice: mode === 'restore',
      pairing: { code: '', failures: 0, expiresAt: 0 },
      qr: { last: '', refreshCount: 0, startedAt: 0 },
      pairingStartedAt: now()
    };
    const socket = await createSocket({
      number,
      sessionDir: store.sessionDir(sessionKey),
      logger: instanceLogger(number)
    });
    counters.socketsCreated += 1;
    inst.socket = socket;
    sockets.set(key, inst);
    wireEvents(inst);
    return inst;
  }

  async function startPairing({ userJid, number: rawNumber, now: at = now() } = {}) {
    const key = keyFromJid(userJid);
    const number = isValidJbNumber(rawNumber);
    if (!key) return { ok: false, error: 'Nomor pengirim tidak valid.' };
    if (!number) return { ok: false, error: 'Nomor tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi.' };
    const existing = db.getJbInstance(key);
    if (Number(existing?.cooldownUntil || 0) > at) {
      return { ok: false, error: 'COOLDOWN', retryInMs: Number(existing.cooldownUntil) - at };
    }
    if (sockets.has(key)) return { ok: false, error: 'IN_PROGRESS' };
    if (countOtherActive(key, at) >= config.jadibot.maxInstances) {
      return { ok: false, error: 'Batas jumlah instance aktif tercapai. Coba lagi nanti.' };
    }
    const ownerJid = key.includes('@') ? String(userJid) : `${key}@s.whatsapp.net`;
    if (!activeStatus(existing, at)) {
      // Pertahankan status lama (mis. EXPIRED/STOPPED_OWNER) agar tidak dianggap trial baru.
      db.setJbInstance(key, { ownerJid, number, ...(existing?.status ? {} : { status: 'PENDING' }) });
    }
    let inst;
    try {
      inst = await createInstance({ key, ownerJid, number, mode: 'pairing', pairingPhone: number });
    } catch (error) {
      writeLog(number, 'error', 'gagal membuat socket pairing', { error: error?.message });
      return { ok: false, error: 'Gagal memulai pairing. Coba lagi.' };
    }
    writeLog(number, 'info', 'pairing dimulai');
    return { ok: true, status: 'PENDING' };
  }

  async function startQr({ userJid, now: at = now() } = {}) {
    const key = keyFromJid(userJid);
    if (!key) return { ok: false, error: 'Nomor pengirim tidak valid.' };
    if (sockets.has(key)) return { ok: false, error: 'IN_PROGRESS' };
    if (countOtherActive(key, at) >= config.jadibot.maxInstances) {
      return { ok: false, error: 'Batas jumlah instance aktif tercapai. Coba lagi nanti.' };
    }
    const ownerJid = `${key}@s.whatsapp.net`;
    try {
      await createInstance({ key, ownerJid, number: key, mode: 'qr' });
    } catch (error) {
      writeLog(key, 'error', 'gagal membuat socket QR', { error: error?.message });
      return { ok: false, error: 'Gagal memulai QR. Coba lagi.' };
    }
    writeLog(key, 'info', 'QR dimulai');
    return { ok: true, status: 'PENDING' };
  }

  async function activate({ ownerJid = '', number = '', days = 0, plan = '', orderId = '', now: at = now() } = {}) {
    const key = keyFromJid(ownerJid) || normalizeJbNumber(number);
    const target = normalizeJbNumber(number) || key;
    if (!key) return { ok: false, error: 'Nomor tidak valid.' };
    const existing = db.getJbInstance(key) || db.findJbInstanceByNumber(target) || {};
    const base = Math.max(at, Number(existing.expiresAt || 0) > at ? Number(existing.expiresAt) : 0);
    const expiresAt = base + Math.max(0, Number(days) || 0) * DAY_MS;
    const record = db.setJbInstance(existing.key || key, {
      ...existing,
      ownerJid: ownerJid || existing.ownerJid || `${key}@s.whatsapp.net`,
      number: target,
      status: 'ACTIVE',
      plan: plan || existing.plan || 'mingguan',
      expiresAt,
      trialUsed: existing.trialUsed ?? true,
      warned1: 0,
      warned3: 0,
      cooldownUntil: 0,
      lastOrderId: orderId || existing.lastOrderId || ''
    });

    let connected = Boolean(sockets.get(record.key)?.ready);
    if (!sockets.has(record.key)) {
      const hasSession = store.hasSession(target) || store.hasArchive(target) || store.hasSession(record.key) || store.hasArchive(record.key);
      if (hasSession) {
        try {
          await createInstance({
            key: record.key,
            ownerJid: record.ownerJid || `${record.key}@s.whatsapp.net`,
            number: target,
            mode: 'restore'
          });
          connected = true;
        } catch (error) {
          writeLog(target, 'error', 'gagal menyalakan instance setelah bayar', { error: error?.message });
        }
      }
    }
    await notifyUser(
      record.ownerJid,
      `✅ Pembayaran berhasil. Bot *${target}* aktif sampai ${new Date(expiresAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.` +
        (connected ? '' : '\nSesi belum tertaut. Buka menu *jadibot* untuk menautkan nomor.')
    );
    return { ok: true, record };
  }

  function purgeSessions(at = now()) {
    try {
      return store.purgeExpired(at);
    } catch {
      return 0;
    }
  }

  async function stopInstance(keyOrNumber, { removeSession = false, byOwner = true, reason = '', now: at = now(), silent = false } = {}) {
    const digits = String(keyOrNumber || '').replace(/\D/g, '');
    const record = db.getJbInstance(digits) || db.findJbInstanceByNumber(digits);
    if (!record) return { ok: false, error: 'Instance tidak ditemukan.' };
    const inst = sockets.get(record.key);
    if (inst) {
      detachSocket(inst);
      sockets.delete(record.key);
    }
    const sessionKey = sessionKeyFor(record);
    if (removeSession) store.deleteSession(sessionKey);
    else if (store.hasSession(sessionKey)) store.archive(sessionKey);
    if (sessionKey !== record.key) {
      if (removeSession) store.deleteSession(record.key);
      else if (store.hasSession(record.key)) store.archive(record.key);
    }
    db.setJbInstance(record.key, {
      status: 'STOPPED_OWNER',
      stoppedAt: at,
      stoppedBy: byOwner ? 'owner' : 'system',
      stopReason: reason || ''
    });
    writeLog(record.number || record.key, 'info', removeSession ? 'instance dihentikan dan sesi dihapus' : 'instance dihentikan, sesi diarsipkan');
    if (!silent) {
      await notifyUser(
        record.ownerJid,
        `⛔ Bot jadibot *${record.number || record.key}* dihentikan owner. Paket, order, dan sesi tetap tersimpan.`
      );
    }
    return { ok: true, record: db.getJbInstance(record.key), hadSocket: Boolean(inst) };
  }

  async function stopAll({ removeSession = false, now: at = now() } = {}) {
    const targets = db
      .listJbInstances()
      .filter((record) => ['ACTIVE', 'TRIAL'].includes(record.status) || sockets.has(record.key));
    let stopped = 0;
    const failed = [];
    for (const record of targets) {
      try {
        const result = await stopInstance(record.key, { removeSession, now: at, byOwner: true });
        if (result.ok) stopped += 1;
        else failed.push(record.key);
      } catch (error) {
        writeLog(record.number || record.key, 'error', 'gagal stop instance', { error: error?.message });
        failed.push(record.key);
      }
    }
    return { ok: true, total: targets.length, stopped, failed };
  }

  async function expireInstance(keyOrNumber, at = now()) {
    const digits = String(keyOrNumber || '').replace(/\D/g, '');
    const record = db.getJbInstance(digits) || db.findJbInstanceByNumber(digits);
    if (!record) return { ok: false, error: 'Instance tidak ditemukan.' };
    const inst = sockets.get(record.key);
    if (inst) {
      detachSocket(inst);
      sockets.delete(record.key);
    }
    const sessionKey = sessionKeyFor(record);
    if (store.hasSession(sessionKey)) store.archive(sessionKey);
    db.setJbInstance(record.key, { status: 'EXPIRED', expiredAt: at });
    writeLog(record.number || record.key, 'info', 'instance kedaluwarsa, socket ditutup dan sesi diarsipkan');
    return { ok: true, record: db.getJbInstance(record.key) };
  }

  async function restoreActive({ now: at = now() } = {}) {
    let started = 0;
    for (const record of db.listJbInstances()) {
      const number = record.number || record.key;
      if (!activeStatus(record, at)) {
        if (['ACTIVE', 'TRIAL'].includes(record.status)) {
          await expireInstance(record.key, at);
        }
        continue;
      }
      if (sockets.has(record.key)) continue;
      const sessionKey = sessionKeyFor(record);
      if (!store.hasSession(sessionKey) && !store.hasArchive(sessionKey) && !store.hasSession(record.key) && !store.hasArchive(record.key)) {
        continue;
      }
      try {
        await createInstance({
          key: record.key,
          ownerJid: record.ownerJid || `${record.key}@s.whatsapp.net`,
          number,
          mode: 'restore'
        });
        started += 1;
      } catch (error) {
        writeLog(number, 'error', 'gagal memulihkan instance aktif', { error: error?.message });
      }
    }
    return { started };
  }

  function handleInstanceMessage(inst, message) {
    try {
      if (!inst || !message) return;
      if (message?.key?.fromMe) return;
      const jid = message?.key?.remoteJid;
      if (!jid || jid === 'status@broadcast' || String(jid).endsWith('@newsletter')) return;
      if (!inst.ready) {
        if (inst.pendingMessages.length < 20) inst.pendingMessages.push(message);
        return;
      }
      const record = db.getJbInstance(inst.key);
      if (!activeStatus(record)) return;
      const text = getText(message);
      if (!text) return;

      // Rate limit per instance.
      const at = now();
      inst.rate = inst.rate.filter((time) => at - time < RATE_WINDOW_MS);
      if (inst.rate.length >= RATE_MAX) return;
      inst.rate.push(at);

      const currentSocket = inst.socket;
      inst.chain = inst.chain
        .then(async () => {
          try {
            const fresh = db.getJbInstance(inst.key);
            if (!activeStatus(fresh)) return;
            const reply = async (payload) => {
              try {
                await currentSocket.sendMessage(jid, typeof payload === 'string' ? { text: payload } : payload);
              } catch (error) {
                writeLog(inst.number, 'error', 'gagal kirim balasan instance', { error: error?.message });
              }
            };
            await handleInstanceCommand({ record: fresh, message, reply, now: now() });
          } catch (error) {
            writeLog(inst.number, 'error', 'gagal memproses pesan instance', { error: error?.message });
          }
        })
        .catch(() => {});
    } catch (error) {
      writeLog(inst?.number, 'error', 'error tak tertangkap saat routing pesan instance', { error: error?.message });
    }
  }

  async function closeAll() {
    for (const key of Array.from(sockets.keys())) {
      const inst = sockets.get(key);
      if (!inst) continue;
      detachSocket(inst);
      sockets.delete(key);
    }
  }

  return {
    store,
    sockets,
    counters,
    writeLog,
    notifyUser,
    startPairing,
    startQr,
    activate,
    stopInstance,
    stopAll,
    expireInstance,
    restoreActive,
    handleInstanceMessage,
    closeAll,
    purgeSessions,
    getInstance: (key) => sockets.get(String(key || '').replace(/\D/g, '')) || null
  };
}
