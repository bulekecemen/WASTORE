/** Deteksi audio bernada sangat tinggi yang dibuat untuk menyakiti telinga. Butuh FFmpeg. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { runFfmpeg, withTempDir } from './ffmpeg.js';

const RATE = 32_000;
const CUTOFF_HZ = 6000;
const MAX_SECONDS = 90;
/** Nada tinggi baru dianggap serangan bila mendominasi, supaya musik keras tidak ikut kena. */
const MAX_GAP_DB = 6;
export const BATAS_BAWAAN = -18;
export const BATAS_RENTANG = [-40, -6];

const toDb = (meanSquare) => (meanSquare > 1e-10 ? Math.max(-90, 10 * Math.log10(meanSquare)) : -90);

/**
 * Cari detik paling tajam. @param {Int16Array} samples mono
 * @returns {{tinggi: number, total: number, detik: number}} keras suara di atas 6 kHz dan seluruhnya, dalam dBFS
 */
export function loudestHigh(samples, rate = RATE) {
  // Dua filter high-pass orde 2 (Butterworth) berurutan: 24 dB per oktaf.
  const w = (2 * Math.PI * CUTOFF_HZ) / rate;
  const alpha = Math.sin(w) / Math.SQRT2;
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  const [b0, b1, a1, a2] = [(1 + cos) / 2 / a0, -(1 + cos) / a0, (-2 * cos) / a0, (1 - alpha) / a0];
  const state = [[0, 0, 0, 0], [0, 0, 0, 0]];
  const step = (s, x) => {
    const y = b0 * x + b1 * s[0] + b0 * s[1] - a1 * s[2] - a2 * s[3];
    s[1] = s[0];
    s[0] = x;
    s[3] = s[2];
    s[2] = y;
    return y;
  };
  const size = Math.floor(rate / 2);
  let best = { tinggi: -90, total: -90, detik: 0 };
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size);
    // Sisa yang terlalu pendek tidak cukup untuk dinilai.
    if (end - start < size / 4) break;
    let high = 0;
    let all = 0;
    for (let i = start; i < end; i += 1) {
      const x = samples[i] / 32768;
      const y = step(state[1], step(state[0], x));
      high += y * y;
      all += x * x;
    }
    const tinggi = toDb(high / (end - start));
    if (tinggi > best.tinggi) best = { tinggi, total: toDb(all / (end - start)), detik: start / rate };
  }
  return best;
}

export async function measureAudio(buffer) {
  return withTempDir(async (dir) => {
    const input = path.join(dir, 'masuk');
    const output = path.join(dir, 'keluar.raw');
    await fs.writeFile(input, buffer);
    await runFfmpeg(['-y', '-i', input, '-map', '0:a:0', '-vn', '-t', String(MAX_SECONDS), '-ac', '1', '-ar', String(RATE), '-f', 's16le', output], { timeout: 20_000 });
    const raw = await fs.readFile(output);
    return loudestHigh(new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2)));
  });
}

export const isPiercing = ({ tinggi, total }, batas = BATAS_BAWAAN) => tinggi >= batas && total - tinggi <= MAX_GAP_DB;
