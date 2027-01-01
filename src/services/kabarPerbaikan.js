/** Pengumuman setelah maintenance: terima kasih, yang diperbaiki, dan fitur baru. */
import config from '../../config.js';
import { PEMBARUAN } from '../pembaruan.js';
import { FEATURE_GROUPS } from '../plugins/menu.js';
import { getAccess, updateAccess } from './aksesBot.js';

const MAX_NEW = 15;
const MAX_NOTES = 20;
const publicCommands = () => FEATURE_GROUPS.filter((group) => !group.ownerOnly).flatMap((group) => group.commands);
const currentVersion = () => ({ perintah: publicCommands().map((entry) => entry.cmd), rilis: PEMBARUAN.at(-1)?.id || 0 });

/** Ingat daftar fitur sebelum perbaikan, supaya fitur baru bisa dikenali setelah update. */
export function rememberVersion() {
  if (!getAccess().versi) updateAccess({ versi: { ...currentVersion(), rilis: (PEMBARUAN.at(-1)?.id || 1) - 1 } });
}

/** Catat hal yang diperbaiki. Dipisah koma atau baris baru. */
export function addRepairNotes(text) {
  const notes = text.split(/[,\n]/).map((note) => note.trim().slice(0, 120)).filter(Boolean);
  updateAccess({ catatan: [...new Set([...getAccess().catatan, ...notes])].slice(-MAX_NOTES) });
  return getAccess().catatan;
}

const section = (title, items) => (items.length ? `\n\n${title}\n${items.map((item) => `• ${item}`).join('\n')}` : '');
const describe = ({ cmd, desc }) => `*${config.bot.prefix}${cmd}*: ${desc.split(/: !/)[0]}`;
const THANKS = 'Terima kasih atas kesabaran kalian 🥺🙏';

/** Teks pengumuman selesai maintenance seluruh bot. Setelah dipanggil, versinya dianggap sudah diumumkan. */
export function finishAnnouncement() {
  const { versi, catatan, fitur, menu } = getAccess();
  const known = new Set(versi?.perintah);
  const added = versi ? publicCommands().filter((entry) => !known.has(entry.cmd)) : [];
  const repairs = [...new Set([...catatan, ...PEMBARUAN.filter((item) => item.id > (versi?.rilis || 0)).flatMap((item) => item.perbaikan)])];
  const extra = added.length > MAX_NEW ? [`dan ${added.length - MAX_NEW} fitur lain, lihat *${config.bot.prefix}menu*`] : [];
  updateAccess({ versi: currentVersion(), catatan: [] });
  return (
    `🎉 *Bot sudah selesai diperbaiki!*\n\n${THANKS}\nSekarang bot sudah bisa dipakai lagi.` +
    section('🔧 *Yang diperbaiki*', repairs) +
    section('✨ *Fitur baru*', [...added.slice(0, MAX_NEW).map(describe), ...extra]) +
    section('⏳ *Masih dalam perbaikan*', [...menu.map((key) => `Menu ${key}`), ...fitur.map((key) => `Fitur ${key}`)]) +
    `\n\nKetik *${config.bot.prefix}menu* untuk mulai.`
  );
}

export const reopenedAnnouncement = (name) => `🎉 *${name} sudah selesai diperbaiki!*\n\n${THANKS}\nSekarang sudah bisa dipakai lagi.`;

/** Ambil lalu kosongkan daftar chat yang tadi menerima pesan maintenance. */
export function takeWaiting(key) {
  const { menunggu } = getAccess();
  const { [key]: chats = [], ...rest } = menunggu;
  updateAccess({ menunggu: rest });
  return chats;
}

/** Kirim ke banyak chat satu per satu dengan jeda. */
export async function sendAnnouncement({ sock, logger }, chats, text, delayMs) {
  const result = { sent: 0, failed: 0 };
  for (const [index, jid] of chats.entries()) {
    if (index) await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      await sock.sendMessage(jid, { text });
      result.sent += 1;
    } catch (error) {
      result.failed += 1;
      logger?.warn?.({ jid, error: error.message }, 'Pengumuman maintenance gagal dikirim');
    }
  }
  return result;
}
