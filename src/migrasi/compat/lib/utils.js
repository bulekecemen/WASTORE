import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';

export const delay = (ms = 0) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

export function randomString(length = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < length; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
export const randomPick = (arr) => (Array.isArray(arr) && arr.length ? arr[Math.floor(Math.random() * arr.length)] : undefined);
export const isUrl = (value = '') => /^https?:\/\/[^\s]+$/i.test(String(value).trim());
export const isPhoneNumber = (value = '') => /^(\+?62|0)8[1-9][0-9]{6,11}$/.test(String(value).replace(/[\s-]/g, ''));
export const isEmail = (value = '') => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value));
export const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseMention(text = '') {
  const value = String(text || '');
  const jids = [...value.matchAll(/@(\d{5,20})/g)].map((m) => `${m[1]}@s.whatsapp.net`);
  return [...new Set(jids)];
}
export const deepClone = (value) => {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
};
export const deepMerge = (a, b) => {
  if (!b || typeof b !== 'object') return a;
  const out = Array.isArray(a) ? [...a] : { ...(a || {}) };
  for (const [key, value] of Object.entries(b)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && out[key] && typeof out[key] === 'object') {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
};

function isPrivateHost(host = '') {
  const version = net.isIP(host);
  if (version === 4) {
    const [a, b] = host.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (version === 6) {
    const value = host.toLowerCase();
    if (value === '::' || value === '::1') return true;
    if (value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80')) return true;
    if (value.startsWith('::ffff:')) {
      const rest = value.slice(7);
      if (rest.includes('.')) return isPrivateHost(rest);
      const parts = rest.split(':');
      if (parts.length === 2) {
        const hi = Number.parseInt(parts[0], 16);
        const lo = Number.parseInt(parts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          return isPrivateHost(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
        }
      }
      return true;
    }
    return false;
  }
  return false;
}

// Hanya http/https ke host publik. Dipakai untuk menolak SSRF dari URL yang dikirim user.
export function isSafePublicHttpUrl(value = '') {
  try {
    const url = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    if (url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
    return !isPrivateHost(host);
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url, options = {}) {
  const target = String(url);
  if (!isSafePublicHttpUrl(target)) {
    throw Object.assign(new Error('URL tidak diizinkan.'), { code: 'URL_NOT_ALLOWED' });
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || 30000);
  try {
    return await fetch(target, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchBuffer(url, options = {}) {
  const response = await fetchWithTimeout(url, options);
  if (!response.ok) throw new Error(`Gagal mengunduh (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}
export async function fetchJson(url, options = {}) {
  const response = await fetchWithTimeout(url, options);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
export async function fetchText(url, options = {}) {
  const response = await fetchWithTimeout(url, options);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}
export async function downloadFile(url, dest, options = {}) {
  const buffer = await fetchBuffer(url, options);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buffer);
  return dest;
}
export const md5 = (value) => crypto.createHash('md5').update(String(value)).digest('hex');
export const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
export const toBase64 = (value) => Buffer.from(String(value)).toString('base64');
export const fromBase64 = (value) => Buffer.from(String(value), 'base64').toString('utf8');
export const isFile = (value) => {
  try {
    return fs.statSync(value).isFile();
  } catch {
    return false;
  }
};
export const isDirectory = (value) => {
  try {
    return fs.statSync(value).isDirectory();
  } catch {
    return false;
  }
};
export const ensureDir = (dir) => {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
export function readJsonFile(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
export function writeJsonFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

const MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  json: 'application/json',
  txt: 'text/plain',
  zip: 'application/zip'
};
export const getExtension = (value = '') => {
  const clean = String(value).split('?')[0].split('#')[0];
  const ext = path.extname(clean).replace('.', '').toLowerCase();
  return ext || 'bin';
};
export const getMimeType = (value = '') => MIME[getExtension(value)] || 'application/octet-stream';
export const randomDelay = (min = 500, max = 1500) => delay(randomInt(min, max));
export async function retry(fn, attempts = 3, wait = 500) {
  let last;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn(i);
    } catch (error) {
      last = error;
      if (i < attempts - 1) await delay(wait);
    }
  }
  throw last;
}
export function chunk(arr = [], size = 10) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
export const flatten = (arr = []) => (Array.isArray(arr) ? arr.flat(Infinity) : []);
export const unique = (arr = []) => [...new Set(arr)];
export function groupBy(arr = [], keyFn) {
  return arr.reduce((acc, item) => {
    const key = typeof keyFn === 'function' ? keyFn(item) : item?.[keyFn];
    (acc[key] ||= []).push(item);
    return acc;
  }, {});
}
export const sortBy = (arr = [], keyFn) => [...arr].sort((a, b) => {
  const av = typeof keyFn === 'function' ? keyFn(a) : a?.[keyFn];
  const bv = typeof keyFn === 'function' ? keyFn(b) : b?.[keyFn];
  return String(av ?? '').localeCompare(String(bv ?? ''));
});
