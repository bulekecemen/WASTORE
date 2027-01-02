/**
 * Cloudflare Turnstile untuk halaman masuk dan daftar di web. Kuncinya disimpan di data/turnstile.key, yang tidak ikut
 * cadangan. Berkas itu dibaca tiap kali dipakai, jadi owner yang terkunci cukup menghapusnya lewat pengelola berkas panel.
 */
import fs from 'node:fs';
import path from 'node:path';
import { dbFilePath } from './backup.js';

export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
const VERIFY_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`;
const BAD_SECRET = new Set(['missing-input-secret', 'invalid-input-secret']);

const keyFile = () => path.join(path.dirname(dbFilePath()), 'turnstile.key');
export function readTurnstile() {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(keyFile(), 'utf8'));
  } catch {
    // Belum dipasang.
  }
  return { aktif: false, siteKey: '', rahasia: '', masalah: '', ...saved };
}
export function writeTurnstile(patch) {
  const file = keyFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...readTurnstile(), ...patch }), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}
/** Kunci untuk halaman, atau kosong bila tidak dipakai. Secret Key tidak pernah dikirim ke halaman. */
export function turnstileSiteKey() {
  const { aktif, siteKey, rahasia } = readTurnstile();
  return aktif && rahasia ? siteKey : '';
}

let fetcher = null;
/** Hanya untuk tes. */
export const setTurnstileFetcher = (fn) => { fetcher = fn; };

/** @returns {'lolos'|'ditolak'|'kunci-salah'|'tidak-terhubung'} */
export async function verifyTurnstile(token, secret = readTurnstile().rahasia) {
  if (typeof token !== 'string' || !token || token.length > 2048) return 'ditolak';
  let result;
  try {
    const res = await (fetcher || globalThis.fetch)(VERIFY_URL, { method: 'POST', body: new URLSearchParams({ secret, response: token }), signal: AbortSignal.timeout(8000) });
    result = await res.json();
  } catch {
    return 'tidak-terhubung';
  }
  if (result?.success === true) return 'lolos';
  const codes = result?.['error-codes'] || [];
  if (codes.some((code) => BAD_SECRET.has(code))) return 'kunci-salah';
  return codes.includes('internal-error') ? 'tidak-terhubung' : 'ditolak';
}

/**
 * Pemeriksaan saat masuk. Bila Cloudflare sedang mati atau kuncinya dicabut, orang tetap boleh masuk supaya owner tidak
 * ikut terkunci; batas percobaan dan kode WhatsApp tetap berlaku.
 */
export async function passesTurnstile(token) {
  if (!turnstileSiteKey()) return true;
  const result = await verifyTurnstile(token);
  const problem = { 'kunci-salah': 'Secret Key ditolak Cloudflare', 'tidak-terhubung': 'Cloudflare tidak bisa dihubungi' }[result] || '';
  if (result !== 'ditolak' && readTurnstile().masalah !== problem) writeTurnstile({ masalah: problem });
  return result !== 'ditolak';
}
