/** Pengingat yang tersimpan di database, jadi tetap jalan setelah bot dinyalakan ulang. Tiap jadibot punya daftar sendiri. */
import crypto from 'node:crypto';
import db from '../db.js';
import { userPart } from './groupStore.js';
import { currentScope } from './scope.js';
import { berikutnya } from './waktuIndonesia.js';

const KEY = 'pengingat.daftar';
const ZONE_KEY = 'pengingat.zona';
const LATE_MS = 10 * 60_000;
const PER_TICK = 20;
const MAX_TRIES = 3;
export const MAX_PER_USER = 20;

const load = () => (Array.isArray(db.getSetting(KEY)) ? db.getSetting(KEY) : []);
const save = (list) => db.setSetting(KEY, list.length ? list : null);

export const userZone = (jid) => db.getSetting(ZONE_KEY)?.[userPart(jid)] || 7;
export const setUserZone = (jid, zone) => void db.setSetting(ZONE_KEY, { ...db.getSetting(ZONE_KEY), [userPart(jid)]: zone });

/** @param {{jid: string, oleh: string, teks: string, at: number, zona: number, ulang?: string, acara?: string}} item */
export function addReminder(item) {
  const saved = { id: crypto.randomBytes(4).toString('hex'), ulang: '', ...item };
  save([...load(), saved]);
  return saved;
}
/** Pengingat milik seseorang di chat ini, tanpa pengingat acara grup. */
export const listReminders = (jid, oleh) => load().filter((item) => !item.acara && item.jid === jid && userPart(item.oleh) === userPart(oleh)).sort((a, b) => a.at - b.at);
export const countReminders = (oleh) => load().filter((item) => !item.acara && userPart(item.oleh) === userPart(oleh)).length;
export const removeReminders = (match) => save(load().filter((item) => !match(item)));

const running = new Set();
/** Kirim semua yang sudah waktunya. Dipanggil berkala di dalam scope bot yang bersangkutan. */
export async function runReminders(sock, now = Date.now()) {
  const scope = currentScope()?.key || '';
  if (!sock || running.has(scope)) return;
  const due = load().filter((item) => item.at <= now).slice(0, PER_TICK);
  if (!due.length) return;
  running.add(scope);
  try {
    for (const item of due) {
      // Dicatat dulu sebelum dikirim, supaya tidak terkirim dua kali bila bot mati di tengah jalan.
      save(load().flatMap((entry) => (entry.id !== item.id ? [entry] : item.ulang ? [{ ...entry, at: berikutnya(item.at, item.ulang, now), gagal: 0 }] : [])));
      const late = now - item.at > LATE_MS ? '\n\n_Terlambat karena bot sempat mati._' : '';
      const isGroup = item.jid.endsWith('@g.us');
      const text = item.acara ? `${item.teks}${late}` : `⏰ *Pengingat*${isGroup ? ` untuk @${userPart(item.oleh)}` : ''}\n\n${item.teks}${late}`;
      try {
        await sock.sendMessage(item.jid, { text, ...(isGroup && !item.acara ? { mentions: [item.oleh] } : {}) });
      } catch {
        const gagal = (item.gagal || 0) + 1;
        if (!item.ulang && gagal < MAX_TRIES) save([...load(), { ...item, gagal }]);
      }
    }
  } finally {
    running.delete(scope);
  }
}
