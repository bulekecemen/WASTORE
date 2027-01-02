/** Anti Audio HF: periksa voice note dan stiker bersuara di grup, lalu catat hasilnya. */
import db from '../db.js';
import { isPiercing, measureAudio } from './audioTajam.js';
import { downloadMedia } from './mediaSource.js';

const KEY = 'audiohf.riwayat';
const MAX_HISTORY = 200;
const MAX_BYTES = 6 * 1024 * 1024;
const MAX_WAITING = 8;
let queue = Promise.resolve();
let waiting = 0;

/** Isi audio dari voice note, file audio, atau stiker bersuara. */
export function findSound(message = {}) {
  const sticker = message.stickerMessage || message.audioStickerMessage?.message?.stickerMessage;
  return message.audioMessage || sticker?.audioMessage || null;
}

export const soundHistory = () => {
  const saved = db.getSetting(KEY);
  return Array.isArray(saved) ? saved : [];
};
export const clearSoundHistory = () => db.setSetting(KEY, null);

function record(entry) {
  db.setSetting(KEY, [{ at: Date.now(), ...entry }, ...soundHistory()].slice(0, MAX_HISTORY));
}

/**
 * Masukkan audio ke antrean; satu audio diperiksa dalam satu waktu supaya server tidak berat.
 * `punish` dipanggil bila audionya terbukti tajam.
 */
export function inspectSound(ctx, { batas, punish }) {
  const media = findSound(ctx.message?.message);
  if (!media || waiting >= MAX_WAITING) return null;
  const info = { grup: ctx.jid, namaGrup: String(ctx.groupMetadata?.subject || '').slice(0, 80), pengirim: String(ctx.sender || '').replace(/@.*/, '').replace(/:.*/, ''), batas };
  waiting += 1;
  const job = queue.then(async () => {
    try {
      const buffer = await downloadMedia(ctx, { key: ctx.message.key, message: { audioMessage: media }, media }, MAX_BYTES);
      const result = await measureAudio(buffer);
      const tajam = isPiercing(result, batas);
      record({ ...info, db: Math.round(result.tinggi * 10) / 10, keputusan: tajam ? 'dihapus' : 'aman' });
      if (tajam) await punish(result);
      return tajam;
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'Anti Audio HF gagal memeriksa audio');
      record({ ...info, db: null, keputusan: 'gagal' });
      return false;
    } finally {
      waiting -= 1;
    }
  });
  queue = job.catch(() => null);
  return job;
}
