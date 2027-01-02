/** Jumlah perintah yang dipakai di tiap jadibot, per hari. Isi pesan tidak disimpan. */
import db from '../../db.js';
import { getTopCommands, recordCommand } from '../commandStats.js';
import { botScope, runInScope } from '../scope.js';

const KEY = 'stats.harian';
const DAYS = 7;
export const dayOf = (at) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(at);
const load = () => db.getSetting(KEY) || {};

export function recordUse(number, command, now = Date.now()) {
  runInScope(botScope(number), () => {
    const today = dayOf(now);
    const days = load();
    const next = { ...days, [today]: Number(days[today] || 0) + 1 };
    db.setSetting(KEY, Object.fromEntries(Object.entries(next).sort(([a], [b]) => b.localeCompare(a)).slice(0, DAYS)));
    recordCommand(command);
  });
}

export const usedToday = (number, now = Date.now()) => runInScope(botScope(number), () => Number(load()[dayOf(now)] || 0));

export function readUse(number, now = Date.now()) {
  return runInScope(botScope(number), () => {
    const days = load();
    return {
      harian: Array.from({ length: DAYS }, (_, index) => {
        const tanggal = dayOf(now - (DAYS - 1 - index) * 86_400_000);
        return { tanggal, jumlah: Number(days[tanggal] || 0) };
      }),
      teratas: getTopCommands(5).map(({ name, count }) => ({ nama: name, jumlah: count }))
    };
  });
}
