/** Aturan satu jadibot yang diatur pemiliknya dari web: mode, perintah mati, pesan, dan lainnya. */
import config from '../../../config.js';
import db from '../../db.js';
import { normalizeCommand } from '../maintenanceFitur.js';
import { botScope, runInScope } from '../scope.js';
import { usedToday } from './statistikBot.js';

const KEY = 'panel.aturan';
export const MODES = ['semua', 'grup', 'pribadi', 'owner'];
/** Tanpa perintah ini bot tidak bisa dipakai sama sekali. */
export const ALWAYS_ON = new Set(['menu', 'bantuan', 'help']);
export const PESAN = {
  mati: 'Perintah ini sedang dimatikan pemilik bot.',
  grup: 'Bot ini hanya melayani chat grup.',
  pribadi: 'Bot ini hanya melayani chat pribadi.',
  owner: 'Bot ini hanya melayani pemiliknya.',
  kuota: 'Kuota harian bot sudah habis. Coba lagi besok.',
  sholat: '🕌 Sudah masuk waktu *{prayer}* untuk *{city}* dan sekitarnya ({time}).',
  tarhim: '⏰ 5 menit lagi waktu *{prayer}* untuk *{city}* dan sekitarnya.'
};
const DEFAULTS = { mode: 'semua', antiCall: false, autoRead: false, autoBio: false, gayaMenu: 'klasik', mati: [], larang: [], pesan: {}, sholat: { aktif: false, kota: 'Jakarta', grup: [] }, sewa: {} };

export const inBot = (number, fn) => runInScope(botScope(number), fn);

export function readRules(number) {
  const saved = inBot(number, () => db.getSetting(KEY)) || {};
  return { ...DEFAULTS, ...saved, sholat: { ...DEFAULTS.sholat, ...saved.sholat } };
}

export function saveRules(number, patch) {
  inBot(number, () => db.setSetting(KEY, { ...db.getSetting(KEY), ...patch }));
  return readRules(number);
}

export const clearRules = (number) => inBot(number, () => db.setSetting(KEY, null));

/** Isi token {nama}. Token yang tidak dikenal dibiarkan apa adanya. */
export const fillTokens = (text, values) => String(text).replace(/\{(\w+)\}/g, (all, name) => (Object.hasOwn(values, name) ? String(values[name]) : all));

export function botMessage(rules, key, values = {}) {
  const now = new Date();
  const part = (options) => now.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', ...options });
  return fillTokens(rules.pesan[key] || PESAN[key], { time: part({ hour: '2-digit', minute: '2-digit' }), date: part({ dateStyle: 'long' }), ...values });
}

const noticeAt = new Map();
/** Balasan penolakan paling sering sekali tiap 30 detik per chat. */
function once(key, text, now) {
  if (now - (noticeAt.get(key) || 0) < 30_000) return '';
  if (noticeAt.size > 2000) noticeAt.clear();
  noticeAt.set(key, now);
  return text;
}

/**
 * Alasan perintah ditolak: null = boleh, '' = tolak diam-diam, selain itu teks balasannya.
 * Pemilik bot tidak pernah ditolak.
 */
export function commandBlock({ number, botName, command, jid = '', senders = [], isOwner = false, pushName = '', now = Date.now() }) {
  if (isOwner) return null;
  const rules = readRules(number);
  const isGroup = jid.endsWith('@g.us');
  let reason = '';
  if (rules.larang.some((item) => senders.includes(item))) return '';
  if (rules.mode === 'owner') reason = 'owner';
  else if (rules.mode === 'grup' && !isGroup) reason = 'grup';
  else if (rules.mode === 'pribadi' && isGroup) reason = 'pribadi';
  else if (usedToday(number, now) >= config.jadibot.kuotaHarian) reason = 'kuota';
  else if (rules.mati.includes(normalizeCommand(command)) && !ALWAYS_ON.has(command)) reason = 'mati';
  return reason ? once(`${number}|${jid}|${reason}`, botMessage(rules, reason, { botname: botName, user: pushName || 'Kak' }), now) : null;
}
