/** Foto yang perlu diambil layanan AI lewat alamat web. Disajikan dari web bot sendiri, hanya di memori, selama 10 menit. */
import crypto from 'node:crypto';
import { webUrl } from './jadibot/alamatWeb.js';

const LIFE_MS = 10 * 60_000;
const MAX_ITEMS = 30;
export const TEMP_PATH = '/sementara/';
const items = new Map();

function clean(now) {
  for (const [id, item] of items) if (item.until <= now) items.delete(id);
}
/** @returns alamat HTTPS sementara, atau kosong bila web belum memakai HTTPS. */
export function hostImage(buffer, type, now = Date.now()) {
  const base = webUrl();
  if (!base.startsWith('https://')) return '';
  clean(now);
  while (items.size >= MAX_ITEMS) items.delete(items.keys().next().value);
  const id = crypto.randomBytes(24).toString('hex');
  items.set(id, { buffer, type, until: now + LIFE_MS });
  return `${base}${TEMP_PATH}${id}`;
}
export function readTemp(route, now = Date.now()) {
  clean(now);
  return items.get(route.slice(TEMP_PATH.length)) || null;
}
