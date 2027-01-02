/** Ikon web di tab browser, layar utama HP, dan pratinjau link. Bawaannya tulisan nama toko; owner bisa memasang logo sendiri. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbFilePath } from './backup.js';

const BUNDLED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/ikon');
const ROUTES = { '/favicon.ico': 'ikon-tab.png', '/ikon-tab.png': 'ikon-tab.png', '/pratinjau.png': 'pratinjau.png', '/ikon-192.png': 'ikon-192.png', '/ikon-512.png': 'ikon-512.png', '/apple-touch-icon.png': 'ikon-180.png' };
const BUNDLED_VERSION = crypto.createHash('sha1').update(Buffer.concat(fs.readdirSync(BUNDLED).sort().map((name) => fs.readFileSync(path.join(BUNDLED, name))))).digest('hex').slice(0, 8);
const customFile = () => path.join(path.dirname(dbFilePath()), 'ikon-web.png');
const customAt = () => fs.statSync(customFile(), { throwIfNoEntry: false })?.mtimeMs || 0;

export const isIconRoute = (route) => Object.hasOwn(ROUTES, route);
export const hasCustomIcon = () => customAt() > 0;
/** Berubah saat logonya diganti, supaya browser tidak memakai simpanan lama. */
export const iconVersion = () => (hasCustomIcon() ? Math.round(customAt()).toString(36) : BUNDLED_VERSION);
export const readIcon = (route) => fs.readFileSync(hasCustomIcon() ? customFile() : path.join(BUNDLED, ROUTES[route]));

/** PNG persegi 512 piksel, sudah disiapkan oleh halaman. Kosong = kembali ke logo bawaan. */
export function saveIcon(buffer) {
  const file = customFile();
  if (!buffer) return fs.rmSync(file, { force: true });
  const isPng = buffer.length > 24 && buffer.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n';
  if (!isPng || buffer.readUInt32BE(16) !== 512 || buffer.readUInt32BE(20) !== 512) return false;
  fs.writeFileSync(`${file}.tmp`, buffer);
  fs.renameSync(`${file}.tmp`, file);
  return true;
}
