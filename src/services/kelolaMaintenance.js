/** Buka tutup maintenance. Dipakai perintah !maintenance di chat dan Panel Admin di web, jadi hasilnya selalu sama. */
import { truncate } from '../helpers.js';
import { getAccess, updateAccess } from './aksesBot.js';
import { addRepairNotes, finishAnnouncement, rememberVersion, reopenedAnnouncement, takeWaiting } from './kabarPerbaikan.js';
import { setMaintenance } from './maintenanceFitur.js';

const DEFAULT_MAINTENANCE = 'Bot sedang maintenance.\nPerbaikan sedang berjalan dan waktu selesainya belum bisa ditentukan.';
export const targetName = (target) => (target.type === 'menu' ? target.label : `Fitur ${target.label}`);

/** Tutup seluruh bot. @returns pesan yang dilihat pengguna */
export function startMaintenance(message = '') {
  if (!getAccess().maintenance) takeWaiting('bot');
  rememberVersion();
  updateAccess({ maintenance: truncate(String(message).trim(), 300) || DEFAULT_MAINTENANCE });
  return getAccess().maintenance;
}

/** Buka seluruh bot. @returns {{text: string, chats: string[]}} pengumuman dan chat yang menunggunya */
export function finishMaintenance() {
  updateAccess({ maintenance: '' });
  return { text: finishAnnouncement(), chats: takeWaiting('bot') };
}

/** Tutup satu fitur atau menu. */
export function closeTarget(target) {
  setMaintenance(target, true);
  takeWaiting(`${target.type}:${target.key}`);
}

/** Buka satu fitur atau menu. `text` kosong bila tidak ada yang perlu diumumkan sekarang; `ditunda` bila digabung ke pengumuman nanti. */
export function openTarget(target) {
  const wasClosed = getAccess()[target.type].includes(target.key);
  setMaintenance(target, false);
  const chats = takeWaiting(`${target.type}:${target.key}`);
  if (!wasClosed) return { text: '', chats: [], ditunda: false };
  if (getAccess().maintenance) {
    addRepairNotes(targetName(target));
    return { text: '', chats: [], ditunda: true };
  }
  return { text: reopenedAnnouncement(targetName(target)), chats, ditunda: false };
}
