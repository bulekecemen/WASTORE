/**
 * Cadangan data ke WhatsApp owner, supaya tetap ada bila VPS mati atau hilang.
 * Isinya folder data/ dalam .tar.gz biasa: di panel cukup diunggah lalu Unarchive.
 * .env, sesi WhatsApp, dan kunci enkripsinya sengaja tidak ikut.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import config from '../../config.js';
import db, { flushDatabase } from '../db.js';
import { dbFilePath } from './backup.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SETTING = 'backup.otomatis';
const DAY_MS = 24 * 60 * 60_000;
const RETRY_MS = 60 * 60_000;
const MAX_BYTES = 200 * 1024 * 1024;
const SKIP = /(^|\/)(bot\.lock|template-stiker|.*\.(tmp|key)|.*\.corrupt-\d+|.*\.sebelum-mysql)$/;

/** Satu berkas dalam format tar (ustar). */
function tarEntry(name, body, mtimeMs) {
  const header = Buffer.alloc(512);
  let prefix = '';
  let short = name;
  if (Buffer.byteLength(short) > 100) {
    const cut = name.lastIndexOf('/');
    [prefix, short] = [name.slice(0, cut), name.slice(cut + 1)];
    if (Buffer.byteLength(short) > 100 || Buffer.byteLength(prefix) > 155) throw new Error(`Nama berkas terlalu panjang: ${short.slice(0, 40)}`);
  }
  const octal = (value, length) => `${Math.floor(value).toString(8).padStart(length - 1, '0')}\0`;
  header.write(short, 0);
  header.write(octal(0o600, 8), 100);
  header.write(octal(0, 8), 108);
  header.write(octal(0, 8), 116);
  header.write(octal(body.length, 12), 124);
  header.write(octal(mtimeMs / 1000, 12), 136);
  header.write('        0', 148);
  header.write('ustar\u000000', 257, 'latin1');
  header.write(prefix, 345);
  header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return [header, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
}

/** Buat arsip dari folder data. Database selalu masuk sebagai data/db.json. */
export function buildDataArchive({ dir = path.join(ROOT, 'data'), database = dbFilePath() } = {}) {
  flushDatabase();
  const files = new Map([['data/db.json', database]]);
  const walk = (folder, name) => {
    if (!fs.existsSync(folder)) return;
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      const target = `${name}/${item.name}`;
      if (SKIP.test(target)) continue;
      if (item.isDirectory()) walk(path.join(folder, item.name), target);
      else if (item.isFile() && !files.has(target)) files.set(target, path.join(folder, item.name));
    }
  };
  walk(dir, 'data');
  let total = 0;
  const parts = [];
  for (const [name, file] of files) {
    const { size, mtimeMs } = fs.statSync(file);
    total += size;
    if (total > MAX_BYTES) throw new Error('Data terlalu besar untuk dikirim lewat WhatsApp. Unduh folder data dari panel.');
    parts.push(...tarEntry(name, fs.readFileSync(file), mtimeMs));
  }
  const buffer = gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
  testRestore(buffer, files.size);
  return { buffer, files: files.size };
}

/** Uji pemulihan: buka arsipnya seperti panel membukanya, lalu pastikan databasenya utuh dan berkasnya lengkap. */
export function testRestore(archive, expected = 0) {
  const tar = gunzipSync(archive);
  let count = 0;
  let data = null;
  for (let at = 0; at + 512 <= tar.length && tar[at]; ) {
    const header = Buffer.from(tar.subarray(at, at + 512));
    const field = (start, length) => header.toString('utf8', start, start + length).split('\0')[0];
    const sum = parseInt(field(148, 8), 8);
    header.fill(' ', 148, 156);
    if (header.reduce((total, byte) => total + byte, 0) !== sum) throw new Error('Uji pemulihan gagal: arsip rusak.');
    const size = parseInt(field(124, 12), 8);
    if (`${field(345, 155) ? `${field(345, 155)}/` : ''}${field(0, 100)}` === 'data/db.json') data = JSON.parse(tar.toString('utf8', at + 512, at + 512 + size));
    count += 1;
    at += 512 + Math.ceil(size / 512) * 512;
  }
  if (!data || typeof data !== 'object' || !data.settings) throw new Error('Uji pemulihan gagal: database tidak terbaca.');
  if (expected && count !== expected) throw new Error('Uji pemulihan gagal: ada berkas yang hilang.');
  return { files: count };
}

export const autoBackup = () => ({ aktif: false, terakhir: 0, ...db.getSetting(SETTING) });
export const setAutoBackup = (aktif) => db.setSetting(SETTING, { ...autoBackup(), aktif });

/** Kirim cadangan hanya ke chat pribadi owner utama. */
export async function sendBackup(sock, { now = Date.now(), archive = buildDataArchive } = {}) {
  const number = config.owner.numbers[0];
  if (!number) throw new Error('OWNER_NUMBERS belum diisi.');
  const { buffer, files } = archive();
  const date = new Date(now).toISOString().slice(0, 10);
  await sock.sendMessage(`${number}@s.whatsapp.net`, {
    document: buffer,
    mimetype: 'application/gzip',
    fileName: `cadangan-akszyn-${date}.tar.gz`,
    caption: `💾 *Cadangan data bot*\n\nIsi: user, pembeli, pesanan, dan pengaturan (${files} berkas).\nBuka berkas ini sekali supaya tersimpan di HP, dan jangan diteruskan ke orang lain.\n\nCara memulihkan: matikan server bot, unggah berkas ini di Files panel, tekan Unarchive, lalu Start.`
  });
  db.setSetting(SETTING, { ...autoBackup(), terakhir: now });
  return { size: buffer.length, files };
}

let lastTry = 0;
/** Dipanggil berkala. Waktunya disimpan, jadi Restart tidak mengulang hitungan. */
export async function runAutoBackup(sock, { now = Date.now(), send = sendBackup } = {}) {
  const state = autoBackup();
  if (!state.aktif || now - state.terakhir < DAY_MS || now - lastTry < RETRY_MS) return false;
  lastTry = now;
  await send(sock, { now });
  return true;
}
