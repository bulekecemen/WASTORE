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
    only: ['grup', 'pribadi'].includes(saved.only) ? saved.only : ''
  };
}

export function updateAccess(patch) {
  db.setSetting(KEY, { ...getAccess(), ...patch });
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

/**
 * Alasan pesan ditolak, atau null bila boleh. Di grup hanya perintah yang ditolak,
 * supaya penjaga grup (antilink dan lainnya) tetap bekerja.
 */
export function accessBlock({ isOwner, isGroup, isCommand, jid, senderIds = [] }, { interaction = false, now = Date.now() } = {}) {
  if (isOwner || (isGroup && !isCommand && !interaction)) return null;
  const { banned, maintenance, only } = getAccess();
  const keys = new Set(senderIds.map(userPart));
  if (Object.values(banned).some((entry) => entry.ids.some((id) => keys.has(id)))) return { notice: '' };
  let notice = '';
  if (maintenance) notice = `🛠️ ${maintenance}`;
  else if (only === 'grup' && !isGroup) notice = 'ℹ️ Saat ini bot hanya melayani chat grup.';
  else if (only === 'pribadi' && isGroup) notice = 'ℹ️ Saat ini bot hanya melayani chat pribadi.';
  if (!notice) return null;
  // Saat maintenance, setiap perintah dijawab; obrolan biasa cukup sesekali.
  if (maintenance && (isCommand || interaction)) return { notice };
  if (now - (noticeAt.get(jid) || 0) < NOTICE_INTERVAL_MS) return { notice: '' };
  if (noticeAt.size > 1000) noticeAt.clear();
  noticeAt.set(jid, now);
  return { notice };
}
