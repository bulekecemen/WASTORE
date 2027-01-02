/**
 * Logo asli untuk Store Topup: ikon resmi aplikasinya di App Store, diambil server sekali lalu disimpan di data/logo.
 * Owner bisa mengganti gambar satu produk. Produk tanpa logo memakai gambar dari src/web/gambarProduk.js.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sniffProof } from './jadibot/bukti.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_BYTES = 1024 * 1024;
// Batas App Store sekitar 20 pencarian per menit.
const GAP_MS = 3200;
const RETRY_MISS_MS = 7 * 86_400_000;

/** [pola nama produk, nomor aplikasi resminya di App Store]. Yang lebih khusus ditulis lebih dulu. */
export const LOGO = [
  // 0 = tidak ada aplikasi resminya di sini, jadi jangan ditebak.
  [/valorant/, 0], [/arena of valor|\baov\b/, 0],
  [/magic chess/, 6612014908], [/mobile\s*legends?|mlbb/, 1160056295], [/pubg.*new state/, 1542727626], [/pubg|battlegrounds/, 1330123889],
  [/free\s*fire\s*max/, 1480516829], [/free\s*fire|\bff\b/, 1300146617], [/genshin/, 1517783697], [/honor of kings|\bhok\b/, 1619254071],
  [/call of duty|\bcodm?\b/, 1465688043], [/roblox|robux/, 431946152], [/minecraft|minecoin/, 479516143], [/star rail/, 1599719154],
  [/honkai/, 1336342304], [/zenless/, 1606356401], [/wuthering/, 6475033368], [/wild rift|league of legends/, 1480616990],
  [/clash of clans/, 529479190], [/clash royale/, 1053012308], [/brawl stars/, 1229016807], [/efootball|\bpes\b/, 1117270703],
  [/fc mobile|fifa|ea sports/, 1094930513], [/blood strike/, 1637059453], [/delta force/, 6451399876], [/arena breakout/, 1560765304],
  [/stumble/, 1541153375], [/super sus/, 6498889637], [/among us/, 1351168404], [/whiteout/, 6443575749],
  [/lords mobile/, 1071976327], [/steam/, 495369748], [/playstation|\bpsn?\b/, 410896080], [/xbox/, 736179781],
  [/nintendo/, 1234806557], [/netflix/, 363590051], [/vidio/, 1048858798], [/\bviu\b/, 1044543328],
  [/disney/, 1446075923], [/prime video/, 545519333], [/youtube/, 544007664], [/wetv/, 1441531611],
  [/iqiyi/, 1461999674], [/spotify/, 324684580], [/instagram/, 389801252], [/tik\s*tok/, 1235601864],
  [/telegram/, 686449807], [/facebook/, 284882215], [/twitter/, 333903271], [/threads/, 6446901002],
  [/canva/, 897446215], [/shopee/, 959841443], [/go\s*-?pay/, 6446321594], [/gojek/, 944875099],
  [/\bovo\b/, 1142114207], [/\bdana\b/, 1437123008], [/link\s*aja/, 984436451], [/grab/, 647268330],
  [/tokopedia/, 1001394201], [/\bpln\b|listrik/, 1299581030], [/bpjs/, 1237601115], [/telkomsel|simpati|kartu as/, 651412430],
  [/by\.?u\b/, 1483475992], [/indosat|\bim3\b/, 888610275], [/\bxl\b/, 683141076], [/\baxis\b/, 497146073],
  [/\btri\b|\bthree\b/, 1276444056], [/smartfren/, 1209898190]
];

const plain = (value) => String(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const idOf = (value) => crypto.createHash('sha1').update(value).digest('hex').slice(0, 20);

/** Apa yang dicari untuk sebuah produk, atau null bila tebakannya berisiko salah. */
export function logoQuery(name, category = '') {
  const lower = String(name).toLowerCase();
  const known = LOGO.find(([pattern]) => pattern.test(lower));
  if (known && !known[1]) return null;
  if (known) return { id: idOf(`a:${known[1]}`), app: known[1] };
  const wanted = plain(name);
  // Di luar daftar hanya game, dan judul aplikasinya harus diawali nama produknya.
  if (category !== 'game' || wanted.length < 5) return null;
  return { id: idOf(`n:${wanted}`), term: name, accepts: (title) => `${plain(title)} `.startsWith(`${wanted} `) && !/\b(guide|tips|wiki|tracker|cheats?|companion|wallpapers?|quiz|stats|helper|fans?)\b/i.test(title) };
}

export function createLogos({ dir = path.join(ROOT, 'data/logo'), fetcher, now = Date.now, logger = null, gapMs = GAP_MS } = {}) {
  const indexFile = path.join(dir, 'indeks.json');
  const queue = new Map();
  let working = null;
  let index = Object.create(null);
  try {
    Object.assign(index, JSON.parse(fs.readFileSync(indexFile, 'utf8')));
  } catch {
    // Belum ada logo.
  }
  const fetchIt = (url) => (fetcher || globalThis.fetch)(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
  const ownId = (name) => idOf(`o:${plain(name)}`);
  function write(file, data) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, data);
    fs.renameSync(`${file}.tmp`, file);
  }
  function save(id, image, title) {
    write(path.join(dir, id), image);
    index[id] = { at: now(), judul: title };
    write(indexFile, JSON.stringify(index));
  }

  async function ask(route, params) {
    const res = await fetchIt(`https://itunes.apple.com/${route}?${new URLSearchParams(params)}`);
    if (!res.ok) throw new Error(`App Store ${res.status}`);
    return (await res.json()).results || [];
  }
  const miss = (id) => {
    index[id] = { miss: true, at: now() };
    write(indexFile, JSON.stringify(index));
  };
  async function keep(id, app) {
    const url = new URL(String(app.artworkUrl512 || app.artworkUrl100).replace(/\/\d+x\d+bb\./, '/256x256bb.'));
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.mzstatic.com')) return miss(id);
    const res = await fetchIt(url.href);
    const image = res.ok && Number(res.headers.get('content-length') || 0) <= MAX_BYTES ? Buffer.from(await res.arrayBuffer()) : null;
    return image && image.length <= MAX_BYTES && sniffProof(image) ? save(id, image, app.trackName) : miss(id);
  }

  /** Aplikasi yang nomornya sudah diketahui, sekaligus dalam satu permintaan per negara. */
  async function lookUp(queries) {
    let left = queries;
    for (const country of ['id', 'us']) {
      if (!left.length) return;
      const apps = new Map((await ask('lookup', { id: left.map((query) => query.app).join(','), country })).map((app) => [app.trackId, app]));
      for (const query of left) if (apps.has(query.app)) await keep(query.id, apps.get(query.app));
      left = left.filter((query) => !apps.has(query.app));
    }
    for (const query of left) miss(query.id);
  }
  /** Game yang belum ada di daftar dicari dengan namanya. */
  async function search(query) {
    const app = (await ask('search', { term: query.term, entity: 'software', country: 'id', limit: '10' })).find((item) => query.accepts(String(item.trackName || '')));
    return app ? keep(query.id, app) : miss(query.id);
  }

  async function work() {
    // Ditunggu sebentar supaya semua produk dari satu kali buka toko masuk ke permintaan yang sama.
    await new Promise((resolve) => setImmediate(resolve));
    try {
      while (queue.size) {
        const known = [...queue.values()].filter((query) => query.app).slice(0, 100);
        const batch = known.length ? known : [queue.values().next().value];
        for (const query of batch) queue.delete(query.id);
        await (known.length ? lookUp(known) : search(batch[0]));
        if (queue.size) await new Promise((resolve) => setTimeout(resolve, gapMs));
      }
    } catch (error) {
      // Internet atau App Store sedang bermasalah: berhenti, lalu dicoba lagi saat toko dibuka berikutnya.
      logger?.warn?.({ error: error?.message }, 'Store Topup: logo gagal diambil');
      queue.clear();
    }
  }

  return {
    /** Alamat logo bila sudah ada. Bila belum, logonya diambil di belakang layar. */
    url(name, category) {
      const own = ownId(name);
      const query = logoQuery(name, category);
      const id = index[own] ? own : query?.id;
      const entry = id && index[id];
      if (entry && !entry.miss) return `/api/topup/logo?id=${id}&v=${entry.at}`;
      if (query && (!entry || now() - entry.at > RETRY_MISS_MS)) {
        queue.set(query.id, query);
        working ??= work().finally(() => { working = null; });
      }
      return '';
    },
    read(id) {
      if (!/^[0-9a-f]{20}$/.test(id || '') || !index[id] || index[id].miss) return null;
      try {
        return fs.readFileSync(path.join(dir, id));
      } catch {
        delete index[id];
        return null;
      }
    },
    isOwn: (name) => Boolean(index[ownId(name)]),
    setOwn: (name, image) => save(ownId(name), image, name),
    removeOwn(name) {
      const id = ownId(name);
      delete index[id];
      fs.rmSync(path.join(dir, id), { force: true });
      write(indexFile, JSON.stringify(index));
    },
    idle: () => working || Promise.resolve()
  };
}
