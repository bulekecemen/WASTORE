/** Pencarian sticker pack online tanpa API key. Alamatnya dari paket V10 (Apache-2.0). */
const TIMEOUT_MS = 20_000;
export const MAX_PACK = 30;
const JSON_HEADERS = { 'content-type': 'application/json' };
const STICKERLY = { ...JSON_HEADERS, 'user-agent': 'androidapp.stickerly/3.17.0' };
const FSTIK = { ...JSON_HEADERS, origin: 'https://webapp.fstik.app', referer: 'https://webapp.fstik.app/' };

async function request(url, options = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), ...options });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}
const post = async (url, headers, body) => (await request(url, { method: 'POST', headers, body: JSON.stringify(body) })).json();
const fstikFiles = (set) => (set?.stickers || []).map((item) => item.thumb?.file_id).filter(Boolean).map((id) => `https://api.fstik.app/file/${id}/sticker.webp`);

/** Tiap sumber: `search` mengembalikan [{id, name}], `load` mengembalikan alamat gambar. */
export const SOURCES = {
  stickerly: {
    title: 'Sticker.ly',
    async search(keyword) {
      const filter = { extendSearchResult: false, sortBy: 'RECOMMENDED', languages: ['ALL'], minStickerCount: 5, searchBy: 'ALL', stickerType: 'ALL' };
      const { result } = await post('https://api.sticker.ly/v4/stickerPack/smartSearch', STICKERLY, { keyword, enabledKeywordSearch: true, filter });
      return (result?.stickerPacks || []).map((pack) => ({ id: pack.shareUrl?.match(/\/s\/([\w-]+)/)?.[1], name: pack.name }));
    },
    async load(id) {
      const { result } = await (await request(`https://api.sticker.ly/v4/stickerPack/${encodeURIComponent(id)}?needRelation=true`, { headers: STICKERLY })).json();
      return (result?.stickers || []).map((item) => `${result.resourceUrlPrefix}${item.fileName}`);
    }
  },
  telegram: {
    title: 'Telegram',
    async search(query) {
      const { result } = await post('https://api.fstik.app/searchStickerSet', FSTIK, { query, skip: 0, limit: 10, type: '', kind: 'regular', user_token: null });
      return (result?.stickerSets || []).filter((set) => set.safe !== false).map((set) => ({ id: set.name, name: set.title }));
    },
    async load(name) {
      const { result } = await post('https://api.fstik.app/getStickerSetByName', FSTIK, { name, user_token: null });
      return fstikFiles(result);
    }
  },
  pinterest: {
    title: 'Pinterest',
    // Hasil pencarian Pinterest langsung menjadi satu pack.
    search: async (query) => [{ id: query, name: query }],
    async load(query) {
      const { data } = await (await request(`https://api.siputzx.my.id/api/s/pinterest?query=${encodeURIComponent(query)}`)).json();
      return (data || []).map((item) => item.image_url).filter(Boolean);
    }
  }
};

/** Unduh gambar; yang gagal dilewati. */
export async function downloadAll(urls, maxBytes = 2 * 1024 * 1024) {
  const list = urls.filter((url) => url.startsWith('https://')).slice(0, MAX_PACK);
  const files = [];
  for (let i = 0; i < list.length; i += 5) {
    const batch = await Promise.allSettled(list.slice(i, i + 5).map(async (url) => {
      const response = await request(url);
      if (Number(response.headers.get('content-length')) > maxBytes) throw new Error('terlalu besar');
      return { buffer: Buffer.from(await response.arrayBuffer()), mimetype: response.headers.get('content-type')?.split(';')[0] || '' };
    }));
    files.push(...batch.filter((item) => item.status === 'fulfilled').map((item) => item.value));
  }
  return files;
}
