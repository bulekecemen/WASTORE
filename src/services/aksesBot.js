/** Siapa dan di mana bot boleh dipakai: daftar banned, mode perbaikan, dan batas grup/pribadi. */
import db from '../db.js';
import { userPart } from './groupStore.js';

const KEY = 'bot.akses';
const NOTICE_INTERVAL_MS = 10 * 60_000;
const noticeAt = new Map();

export function getAccess() {
  const saved = db.getSetting(KEY) || {};
  return {
    banned: saved.banned && typeof saved.banned === 'object' ? saved.banned : {},
    maintenance: saved.maintenance || '',
    fitur: Array.isArray(saved.fitur) ? saved.fitur : [],
    menu: Array.isArray(saved.menu) ? saved.menu : [],
    // Chat yang menerima pesan maintenance, per sasaran; dikabari saat perbaikan selesai.
    menunggu: saved.menunggu && typeof saved.menunggu === 'object' ? saved.menunggu : {},
    catatan: Array.isArray(saved.catatan) ? saved.catatan : [],
    versi: saved.versi || null,
    only: ['grup', 'pribadi'].includes(saved.only) ? saved.only : ''
  };
}

export function updateAccess(patch) {
  db.setSetting(KEY, { ...getAccess(), ...patch });
}

const MAX_WAITING = 200;

export function noteWaiting(key, jid) {
  const { menunggu } = getAccess();
  const chats = menunggu[key] || [];
  if (!jid || chats.includes(jid) || chats.length >= MAX_WAITING) return;
  updateAccess({ menunggu: { ...menunggu, [key]: [...chats, jid] } });
}

/** Satu orang bisa punya nomor dan LID, jadi semua ID-nya disimpan di satu entri. */
export function banUser(ids, reason = '') {
  const keys = [...new Set(ids.map(userPart).filter(Boolean))];
  updateAccess({ banned: { ...getAccess().banned, [keys[0]]: { ids: keys, reason: reason.slice(0, 200), at: Date.now() } } });
}

export function unbanUser(ids) {
  const wanted = new Set(ids.map(userPart));
  const { banned } = getAccess();
  const kept = Object.entries(banned).filter(([, entry]) => !entry.ids.some((id) => wanted.has(id)));
  if (kept.length === Object.keys(banned).length) return false;
  updateAccess({ banned: Object.fromEntries(kept) });
  return true;
}

// Kata tanpa tanda perintah yang tetap menjalankan bot, termasuk di grup.
const BOT_WORDS = new Set(['menu', 'start', 'mulai', 'help', 'bantuan', 'katalog', 'favorit', 'topup', 'saldo', 'riwayat', 'rvo', 'admin']);
const GREETINGS = new Set(['halo', 'hi', 'hello', 'hallo', 'assalamualaikum', 'salam', 'p', 'tes']);

/** Perintah yang dituju pesan tanpa tanda perintah, atau '' bila hanya obrolan. */
export function bareCommand({ text = '', message } = {}) {
  const word = String(text).trim().toLowerCase();
  if (BOT_WORDS.has(word)) return word;
  if (GREETINGS.has(word)) return 'menu';
  const content = message?.message || {};
  return (word === 'sticker' || word === 'stiker') && (content.imageMessage || content.videoMessage) ? 'sticker' : '';
}

/**
 * Alasan pesan ditolak, atau null bila boleh. `guardOnly` berarti obrolan grup biasa:
 * hanya penjaga grup (antilink dan lainnya) yang boleh memprosesnya.
 */
export function accessBlock(ctx, { interaction = false, now = Date.now() } = {}) {
  const { isOwner, isGroup, jid, senderIds = [] } = ctx;
  if (isOwner) return null;
  const { banned, maintenance, only } = getAccess();
  const keys = new Set(senderIds.map(userPart));
  const isBanned = Object.values(banned).some((entry) => entry.ids.some((id) => keys.has(id)));
  let notice = '';
  if (maintenance) notice = `🛠️ ${maintenance}`;
  else if (only === 'grup' && !isGroup) notice = 'ℹ️ Saat ini bot hanya melayani chat grup.';
  else if (only === 'pribadi' && isGroup) notice = 'ℹ️ Saat ini bot hanya melayani chat pribadi.';
  if (!notice && !isBanned) return null;
  const greeting = GREETINGS.has(String(ctx.text || '').trim().toLowerCase());
  const called = ctx.isCommand || interaction || Boolean(bareCommand(ctx));
  const guardOnly = Boolean(isGroup) && !called;
  if (isBanned || guardOnly) return { notice: '', guardOnly };
  if (maintenance && called) noteWaiting('bot', jid);
  // Saat maintenance, setiap perintah dijawab; sapaan dan obrolan cukup sesekali.
  if (maintenance && called && !greeting) return { notice, guardOnly };
  if (now - (noticeAt.get(jid) || 0) < NOTICE_INTERVAL_MS) return { notice: '', guardOnly };
  if (noticeAt.size > 1000) noticeAt.clear();
  noticeAt.set(jid, now);
  return { notice, guardOnly };
}
