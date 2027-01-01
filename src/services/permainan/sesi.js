/** Sesi game di memori dengan masa berlaku, dan hadiah koin. (Diadaptasi dari paket V10, Apache-2.0.) */
import { getDatabase } from '../../migrasi/compat/lib/database.js';
import { userPart } from '../groupStore.js';

export function createSessions(ttlMs = 30 * 60_000, max = 500) {
  const map = new Map();
  return {
    get(key, now = Date.now()) {
      const entry = map.get(key);
      if (!entry) return null;
      if (now - entry.at > ttlMs) {
        map.delete(key);
        return null;
      }
      entry.at = now;
      return entry.state;
    },
    set(key, state) {
      map.delete(key);
      if (map.size >= max) map.delete(map.keys().next().value);
      map.set(key, { state, at: Date.now() });
      return state;
    },
    delete: (key) => map.delete(key)
  };
}

export const playerKey = (ctx) => `${ctx.jid}|${userPart(ctx.sender || ctx.userJid || ctx.jid)}`;
export const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
export const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Tambah koin pemain. Mengembalikan kalimat hadiah. */
export function reward(ctx, amount) {
  const koin = Math.max(0, Math.floor(amount));
  if (!koin) return '';
  const balance = getDatabase().updateKoin(ctx.userJid || ctx.sender, koin);
  return `🪙 Hadiah: *${koin.toLocaleString('id-ID')} koin* (saldo ${Number(balance).toLocaleString('id-ID')})`;
}
