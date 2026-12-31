/**
 * Penyimpanan terisolasi untuk plugin hasil migrasi.
 * Tidak menyentuh skema database inti bot. Kunci diberi prefix scope saat
 * berjalan di bot instance.
 */
import fs from 'node:fs';
import path from 'node:path';
import { scopedDataKey } from '../../services/scope.js';

const dataDir = path.resolve(process.cwd(), 'data');
const fileFor = (scopeKey) => path.join(dataDir, `migrasi-store-${String(scopeKey || 'main').replace(/[^\w-]/g, '_')}.json`);
const cache = new Map();

function load(scopeKey) {
  if (cache.has(scopeKey)) return cache.get(scopeKey);
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(fileFor(scopeKey), 'utf8')) || {};
  } catch {
    data = {};
  }
  cache.set(scopeKey, data);
  return data;
}

function persist(scopeKey, data) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const target = fileFor(scopeKey);
  const tmp = `${target}.tmp`;
  // Tulis atomik dan batasi izin file karena berisi data pelanggan.
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, target);
}

const currentFileKey = () => {
  const scoped = scopedDataKey('migrasi', 'store');
  return scoped.includes(':') ? scoped.split(':')[1] : 'main';
};

export const migrasiStore = {
  get(key, fallback = null) {
    const data = load(currentFileKey());
    return key in data ? data[key] : fallback;
  },
  set(key, value) {
    const scopeKey = currentFileKey();
    const data = load(scopeKey);
    data[key] = value;
    persist(scopeKey, data);
    return value;
  },
  del(key) {
    const scopeKey = currentFileKey();
    const data = load(scopeKey);
    delete data[key];
    persist(scopeKey, data);
  }
};

export default migrasiStore;
