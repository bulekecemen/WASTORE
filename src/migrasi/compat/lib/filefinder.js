import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();

function resolveSafePath(...parts) {
  const target = path.resolve(ROOT_DIR, ...parts);
  const relative = path.relative(ROOT_DIR, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Path di luar folder proyek tidak diizinkan');
  }
  return target;
}

/** Cari file dari path relatif atau nama file saja. */
function smartResolve(input) {
  let target;
  try {
    target = resolveSafePath(String(input || ''));
  } catch {
    return { status: 'invalid' };
  }
  const found = (file) => ({ status: 'found', path: file, relPath: path.relative(ROOT_DIR, file) || '.' });
  if (fs.existsSync(target)) return found(target);
  const name = path.basename(target).toLowerCase();
  const matches = /[\/]/.test(String(input)) ? [] : searchFileByName(name).filter((file) => path.basename(file).toLowerCase() === name);
  if (matches.length === 1) return found(matches[0]);
  if (matches.length) return { status: 'ambiguous', matches: matches.map((file) => path.relative(ROOT_DIR, file)) };
  return { status: 'notfound' };
}

function searchFileByName(name, dir = ROOT_DIR) {
  const needle = String(name || '').toLowerCase();
  const results = [];
  const queue = [dir];
  while (queue.length && results.length < 25) {
    const current = queue.shift();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (['node_modules', '.git', 'data', 'sessions'].includes(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.name.toLowerCase().includes(needle)) results.push(full);
    }
  }
  return results;
}

export { ROOT_DIR, resolveSafePath, smartResolve, searchFileByName };
