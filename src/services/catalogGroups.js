/**
 * Pengelompokan katalog untuk tampilan WhatsApp:
 * game/produk dulu, lalu region (jika ada), lalu varian produk.
 * Semua berasal dari nama produk/varian atau field region dari API.
 */

const REGION_WORDS = [
  ['indonesia', 'Indonesia'],
  ['indo', 'Indonesia'],
  ['idn', 'Indonesia'],
  ['malaysia', 'Malaysia'],
  ['singapore', 'Singapura'],
  ['singapura', 'Singapura'],
  ['thailand', 'Thailand'],
  ['thailandia', 'Thailand'],
  ['philippines', 'Filipina'],
  ['filipina', 'Filipina'],
  ['vietnam', 'Vietnam'],
  ['asia tenggara', 'Asia Tenggara'],
  ['global', 'Global'],
  ['sea', 'SEA'],
  ['asia', 'Asia'],
  ['south korea', 'Korea Selatan'],
  ['korea selatan', 'Korea Selatan'],
  ['jepang', 'Jepang'],
  ['japan', 'Jepang'],
  ['korea', 'Korea'],
  ['taiwan', 'Taiwan'],
  ['hong kong', 'Hong Kong'],
  ['hongkong', 'Hong Kong'],
  ['brasil', 'Brasil'],
  ['brazil', 'Brasil'],
  ['turki', 'Turki'],
  ['turkey', 'Turki'],
  ['india', 'India'],
  ['united states', 'Amerika Serikat'],
  ['amerika serikat', 'Amerika Serikat'],
  ['usa', 'Amerika Serikat'],
  ['eropa', 'Eropa'],
  ['europe', 'Eropa'],
  ['united kingdom', 'Inggris'],
  ['inggris', 'Inggris'],
  ['uk', 'Inggris'],
  ['jerman', 'Jerman'],
  ['germany', 'Jerman'],
  ['prancis', 'Prancis'],
  ['france', 'Prancis'],
  ['rusia', 'Rusia'],
  ['russia', 'Rusia'],
  ['australia', 'Australia'],
  ['kanada', 'Kanada'],
  ['canada', 'Kanada'],
  ['meksiko', 'Meksiko'],
  ['mexico', 'Meksiko'],
  ['arab saudi', 'Arab Saudi'],
  ['saudi arabia', 'Arab Saudi'],
  ['uni emirat arab', 'Uni Emirat Arab'],
  ['uae', 'Uni Emirat Arab']
].sort((a, b) => b[0].length - a[0].length);

const REGION_CODES = new Map([
  ['id', 'Indonesia'],
  ['idn', 'Indonesia'],
  ['my', 'Malaysia'],
  ['mys', 'Malaysia'],
  ['sg', 'Singapura'],
  ['sgp', 'Singapura'],
  ['ph', 'Filipina'],
  ['phl', 'Filipina'],
  ['th', 'Thailand'],
  ['tha', 'Thailand'],
  ['vn', 'Vietnam'],
  ['vnm', 'Vietnam'],
  ['jp', 'Jepang'],
  ['jpn', 'Jepang'],
  ['kr', 'Korea'],
  ['kor', 'Korea'],
  ['tw', 'Taiwan'],
  ['twn', 'Taiwan'],
  ['hk', 'Hong Kong'],
  ['hkg', 'Hong Kong'],
  ['br', 'Brasil'],
  ['bra', 'Brasil'],
  ['tr', 'Turki'],
  ['tur', 'Turki'],
  ['in', 'India'],
  ['ind', 'India'],
  ['us', 'Amerika Serikat'],
  ['eu', 'Eropa'],
  ['gb', 'Inggris'],
  ['au', 'Australia'],
  ['ca', 'Kanada'],
  ['de', 'Jerman'],
  ['fr', 'Prancis'],
  ['ru', 'Rusia'],
  ['mx', 'Meksiko'],
  ['sa', 'Arab Saudi'],
  ['ae', 'Uni Emirat Arab']
]);

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function matchRegionToken(token, { allowCode = true } = {}) {
  const text = String(token || '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!text) return null;
  if (allowCode && REGION_CODES.has(text)) return REGION_CODES.get(text);
  for (const [name, label] of REGION_WORDS) {
    if (name.length < 3) continue;
    if (new RegExp(`(^|[^a-z])${escapeRegex(name)}([^a-z]|$)`).test(text)) return label;
  }
  return null;
}

function cleanBase(text) {
  return String(text || '')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\[\s*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—|,]+|[\s\-–—|,]+$/g, '')
    .trim();
}

/**
 * Pisahkan nama region dari nama produk/varian.
 * Contoh: "Mobile Legends (Indonesia)" -> { base: "Mobile Legends", region: "Indonesia" }
 */
export function extractRegion(name) {
  let text = String(name || '').trim();
  let region = null;

  if (!text) return { base: '', region: null };

  // 1. Region di dalam kurung: "(Indonesia)", "[MY]"
  text = text.replace(/\(([^()]*)\)|\[([^\[\]]*)\]/g, (match, paren, bracket) => {
    if (region) return match;
    const found = matchRegionToken(paren ?? bracket, { allowCode: true });
    if (!found) return match;
    region = found;
    return ' ';
  });

  // 2. Region sebagai segmen setelah pemisah: "Mobile Legends - Malaysia"
  if (!region) {
    const segments = text.split(/\s+[-–—|]\s+/);
    if (segments.length > 1) {
      const kept = [];
      for (const segment of segments) {
        if (!region) {
          const found = matchRegionToken(segment, { allowCode: true });
          if (found) {
            region = found;
            continue;
          }
        }
        kept.push(segment);
      }
      if (region) text = kept.join(' ');
    }
  }

  // 3. Region di akhir nama: "Mobile Legends Malaysia" atau "MOBILE LEGENDS ID"
  if (!region) {
    const words = text.split(/\s+/);
    for (let count = 3; count >= 1 && !region; count--) {
      if (words.length <= count) continue;
      const tail = words.slice(-count).join(' ');
      const found = matchRegionToken(tail, { allowCode: false });
      if (found) {
        region = found;
        words.splice(words.length - count, count);
        text = words.join(' ');
        break;
      }
    }
    if (!region && words.length > 1) {
      const last = words[words.length - 1];
      const upper = /^[A-Z]{2,3}$/.test(last);
      if (upper && REGION_CODES.has(last.toLowerCase())) {
        region = REGION_CODES.get(last.toLowerCase());
        words.pop();
        text = words.join(' ');
      }
    }
  }

  const base = cleanBase(text);
  return { base: base || String(name || '').trim(), region };
}

function normalizeRawRegion(value) {
  if (!value) return null;
  if (typeof value === 'object') {
    return normalizeRawRegion(value.name || value.label || value.region || value.code || null);
  }
  const text = String(value).trim();
  if (!text) return null;
  return matchRegionToken(text, { allowCode: true }) || text;
}

/**
 * Ambil info tampilan satu item katalog: nama game/produk, region, label varian.
 */
export function getItemInfo(item = {}) {
  const raw = item.raw || {};
  const rawRegion = normalizeRawRegion(
    raw.region ?? raw.region_name ?? raw.regionName ?? raw.country ?? raw.country_name ?? raw.countryName ?? null
  );

  const product = extractRegion(item.productName || item.displayName || 'Produk');
  const variant = extractRegion(item.variantName || '');
  const game = product.base || String(item.productName || item.displayName || 'Produk');

  let region = rawRegion || product.region || null;
  if (!region && variant.region) region = variant.region;

  const variantBase = variant.base || '';
  const variantLabel =
    variantBase && variantBase.toLowerCase() !== game.toLowerCase() ? variantBase : '';

  return { game, region: region || null, variantLabel };
}

/**
 * Kelompokkan semua item katalog per game/produk dan region.
 * Hasil: [{ name, items: [{ item, info }], regions: Map<lower, { name, items: [{ item, info }] }> }]
 */
export function groupCatalog(items = []) {
  const games = new Map();

  for (const item of items) {
    const info = getItemInfo(item);
    const key = info.game.toLowerCase();
    let game = games.get(key);
    if (!game) {
      game = { name: info.game, items: [], regions: new Map() };
      games.set(key, game);
    }
    const entry = { item, info };
    game.items.push(entry);

    if (info.region) {
      const regionKey = info.region.toLowerCase();
      let region = game.regions.get(regionKey);
      if (!region) {
        region = { name: info.region, items: [] };
        game.regions.set(regionKey, region);
      }
      region.items.push(entry);
    }
  }

  return [...games.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Cari satu game berdasarkan namanya (tanpa peduli huruf besar/kecil).
 */
export function findGame(items = [], gameName = '') {
  const key = String(gameName || '').trim().toLowerCase();
  if (!key) return null;
  return groupCatalog(items).find((game) => game.name.toLowerCase() === key) || null;
}
