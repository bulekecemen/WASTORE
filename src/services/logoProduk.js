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

/** [pola nama produk, kata pencarian, pola judul aplikasi yang benar]. Pola judul mencegah logo aplikasi lain terpakai. */
export const LOGO = [
  [/magic chess/, 'Magic Chess Go Go', /^magic chess/], [/mobile\s*legends?|mlbb/, 'Mobile Legends Bang Bang', /^mobile legends/], [/pubg.*new state/, 'New State Mobile', /new state/], [/pubg|battlegrounds/, 'PUBG Mobile', /^pubg mobile/],
  [/free\s*fire\s*max/, 'Free Fire MAX', /free fire max/], [/free\s*fire|\bff\b/, 'Free Fire', /^(garena )?free fire/], [/genshin/, 'Genshin Impact', /^genshin impact/], [/honor of kings|\bhok\b/, 'Honor of Kings', /^honor of kings/],
  [/call of duty|\bcodm?\b/, 'Call of Duty Mobile', /^call of duty.*mobile/], [/valorant/, 'VALORANT Mobile', /^valorant/], [/roblox|robux/, 'Roblox', /^roblox/], [/minecraft|minecoin/, 'Minecraft', /^minecraft/],
  [/star rail/, 'Honkai Star Rail', /^honkai.*star rail/], [/honkai/, 'Honkai Impact 3rd', /^honkai impact/], [/zenless/, 'Zenless Zone Zero', /^zenless/], [/wuthering/, 'Wuthering Waves', /^wuthering/],
  [/arena of valor|\baov\b/, 'Arena of Valor', /arena of valor|^aov/], [/wild rift|league of legends/, 'League of Legends Wild Rift', /wild rift/], [/clash of clans/, 'Clash of Clans', /^clash of clans/], [/clash royale/, 'Clash Royale', /^clash royale/], [/brawl stars/, 'Brawl Stars', /^brawl stars/],
  [/efootball|\bpes\b/, 'eFootball', /^efootball/], [/fc mobile|fifa|ea sports/, 'EA SPORTS FC Mobile', /^ea sports fc/], [/blood strike/, 'Blood Strike', /^blood ?strike/], [/delta force/, 'Delta Force', /^delta force/], [/arena breakout/, 'Arena Breakout', /^arena breakout/],
  [/stumble/, 'Stumble Guys', /^stumble guys/], [/super sus/, 'Super Sus', /^super sus/], [/among us/, 'Among Us', /^among us/], [/whiteout/, 'Whiteout Survival', /^whiteout/], [/lords mobile/, 'Lords Mobile', /^lords mobile/],
  [/steam/, 'Steam Mobile', /^steam/], [/playstation|\bpsn?\b/, 'PlayStation App', /^playstation/], [/xbox/, 'Xbox', /^xbox/], [/nintendo/, 'Nintendo Switch', /^nintendo/],
  [/netflix/, 'Netflix', /^netflix/], [/vidio/, 'Vidio', /^vidio/], [/\bviu\b/, 'Viu', /^viu/], [/disney/, 'Disney+', /^disney\+/], [/prime video/, 'Amazon Prime Video', /prime video/], [/youtube/, 'YouTube', /^youtube/], [/wetv/, 'WeTV', /^wetv/], [/iqiyi/, 'iQIYI', /^iqiyi/],
  [/spotify/, 'Spotify', /^spotify/], [/instagram/, 'Instagram', /^instagram/], [/tik\s*tok/, 'TikTok', /^tiktok/], [/telegram/, 'Telegram Messenger', /^telegram/], [/facebook/, 'Facebook', /^facebook/], [/twitter/, 'X', /^(x|twitter)$/], [/threads/, 'Threads', /^threads/], [/canva/, 'Canva', /^canva/],
  [/shopee/, 'Shopee', /shopee/], [/go\s*-?pay/, 'GoPay', /^gopay/], [/gojek/, 'Gojek', /^gojek/], [/\bovo\b/, 'OVO', /^ovo/], [/\bdana\b/, 'DANA', /^dana\b/], [/link\s*aja/, 'LinkAja', /^linkaja/], [/grab/, 'Grab', /^grab/], [/tokopedia/, 'Tokopedia', /^tokopedia/],
  [/\bpln\b|listrik/, 'PLN Mobile', /^pln mobile/], [/bpjs/, 'Mobile JKN', /^mobile jkn/],
  [/telkomsel|simpati|kartu as/, 'MyTelkomsel', /^mytelkomsel/], [/by\.?u\b/, 'by.U', /^by\.?u/], [/indosat|\bim3\b/, 'myIM3', /^myim3/], [/\bxl\b/, 'myXL', /^myxl/], [/\baxis\b/, 'AXISNet', /^axisnet/], [/\btri\b|\bthree\b/, 'bima+', /^bima\s*\+/], [/smartfren/, 'mySF Smartfren', /smartfren|^mysf/]
];

const plain = (value) => String(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const idOf = (value) => crypto.createHash('sha1').update(value).digest('hex').slice(0, 20);

/** Apa yang dicari untuk sebuah produk, atau null bila tebakannya berisiko salah. */
export function logoQuery(name, category = '') {
  const lower = String(name).toLowerCase();
  const known = LOGO.find(([pattern]) => pattern.test(lower));
  if (known) return { id: idOf(`m:${known[1]}`), term: known[1], accepts: (title) => known[2].test(title.toLowerCase().trim()) };
  const wanted = plain(name);
  // Di luar daftar hanya game, dan judul aplikasinya harus diawali nama produknya.
  if (category !== 'game' || wanted.length < 5) return null;
  return { id: idOf(`n:${wanted}`), term: name, accepts: (title) => `${plain(title)} `.startsWith(`${wanted} `) };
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

  async function search(query) {
    let image = null;
    let title = '';
    for (const country of ['id', 'us']) {
      const params = new URLSearchParams({ term: query.term, entity: 'software', country, limit: '10' });
      const res = await fetchIt(`https://itunes.apple.com/search?${params}`);
      if (!res.ok) throw new Error(`App Store ${res.status}`);
      const found = ((await res.json()).results || []).find((app) => query.accepts(String(app.trackName || '')));
      if (!found) continue;
      const url = new URL(String(found.artworkUrl512 || found.artworkUrl100).replace(/\/\d+x\d+bb\./, '/256x256bb.'));
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.mzstatic.com')) break;
      const art = await fetchIt(url.href);
      const buffer = art.ok && Number(art.headers.get('content-length') || 0) <= MAX_BYTES ? Buffer.from(await art.arrayBuffer()) : null;
      if (buffer && buffer.length <= MAX_BYTES && sniffProof(buffer)) image = buffer;
      title = found.trackName;
      break;
    }
    if (image) return save(query.id, image, title);
    index[query.id] = { miss: true, at: now() };
    write(indexFile, JSON.stringify(index));
  }

  async function work() {
    while (queue.size) {
      const [id, query] = queue.entries().next().value;
      queue.delete(id);
      try {
        await search(query);
      } catch (error) {
        // Internet atau App Store sedang bermasalah: berhenti, lalu dicoba lagi saat toko dibuka berikutnya.
        logger?.warn?.({ error: error?.message }, 'Store Topup: logo gagal diambil');
        queue.clear();
        return;
      }
      if (queue.size) await new Promise((resolve) => setTimeout(resolve, gapMs));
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
