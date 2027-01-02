/** Deteksi untuk penjaga grup tambahan: judi online, spam, tag status, dan nomor asing. */
import { BATAS_BAWAAN } from './audioTajam.js';
import { getGroupSettings, updateGroupSettings, userPart } from './groupStore.js';

const DEFAULTS = {
  antifake: false,
  antifakeAllow: ['62'],
  antikudeta: false,
  antispam: false,
  antitagsw: false,
  antijudol: false,
  antiaudiohf: false,
  batasHf: BATAS_BAWAAN,
  temaJuara: '',
  autosticker: false,
  notifgrup: false,
  votekick: false,
  autoreply: {}
};

export const getExtra = (jid) => ({ ...DEFAULTS, ...(getGroupSettings(jid).extra || {}) });
export const updateExtra = (jid, patch) => updateGroupSettings(jid, { extra: { ...getExtra(jid), ...patch } });

// Kata yang hanya dipakai promosi judi. Kata umum seperti "slot" sendirian tidak dihitung.
const GAMBLING = /\b(judol|judi\s*(online|slot|bola)|slot\s*(gacor|online|maxwin|deposit|88|777)|situs\s*(slot|togel|judi|gacor)|(bandar|agen)\s*(togel|judi|slot|bola)|togel|maxwin|gacor\s*(hari ini|parah|77|88)|rtp\s*(live|slot)|scatter\s*(hitam|gratis)|depo(sit)?\s*(pulsa|dana|qris)?\s*(5k|10k|5rb|10rb)?\s*(wd|withdraw)|casino\s*online|mahjong\s*ways)\b/i;
// Menyebut judi untuk melarang atau melapor tidak dihukum.
const AGAINST = /\b(anti|jangan|larang|dilarang|stop|bahaya|lapor|korban|hindari|berantas)\b/i;

export const isGamblingPromo = (text = '') => GAMBLING.test(text) && !AGAINST.test(text);

const SPAM_LIMIT = 7;
const SPAM_WINDOW_MS = 8000;
const recent = new Map();

/** True tepat saat seseorang melewati batas pesan beruntun. */
export function isSpamming(jid, sender, now = Date.now()) {
  const key = `${jid}|${userPart(sender)}`;
  const times = (recent.get(key) || []).filter((at) => now - at < SPAM_WINDOW_MS);
  times.push(now);
  recent.delete(key);
  if (times.length >= SPAM_LIMIT) return true;
  recent.set(key, times);
  if (recent.size > 2000) recent.delete(recent.keys().next().value);
  return false;
}

export const isStatusTag = (message = {}) =>
  Boolean(message.groupStatusMentionMessage || message.statusMentionMessage);

/** Nomor telepon dari daftar ID, atau '' bila hanya LID yang diketahui. */
export const phoneOf = (ids = []) => userPart(ids.find((id) => String(id).endsWith('@s.whatsapp.net')) || '');
export const isForeign = (phone, allowed) => Boolean(phone) && !allowed.some((code) => phone.startsWith(code));
