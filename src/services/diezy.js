/** Klien API Diezy (https://api-diezy.clutch.ai.id). Kuncinya dari DIEZY_API_KEY di .env dan tidak pernah ikut ke chat atau log. */
import config from '../../config.js';
import { cariGambarWa } from './potongWa.js';

const MAX_BYTES = 60 * 1024 * 1024;
let fetcher = null;
/** Hanya untuk tes. */
export const setDiezyFetcher = (fn) => { fetcher = fn; };
export const diezyReady = () => Boolean(config.diezy.apiKey);

const fetchIt = (url, timeoutMs) => (fetcher || globalThis.fetch)(url, { signal: AbortSignal.timeout(timeoutMs) });
const hideKey = (text) => String(text).replaceAll(config.diezy.apiKey || '\0', '***');

async function request(route, params, timeoutMs = 60_000) {
  const url = new URL(route, config.diezy.baseUrl);
  for (const [name, value] of Object.entries({ apikey: config.diezy.apiKey, ...params })) if (value !== undefined && value !== '') url.searchParams.set(name, value);
  let res;
  try {
    res = await fetchIt(url, timeoutMs);
  } catch (error) {
    throw new Error(error?.name === 'TimeoutError' ? 'Server AI terlalu lama menjawab. Coba lagi.' : 'Server AI tidak bisa dihubungi. Coba lagi nanti.');
  }
  const type = String(res.headers.get('content-type') || '');
  if (res.ok && !/json|text\/html/.test(type)) return { buffer: Buffer.from(await res.arrayBuffer()), type };
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.status === false) {
    if (res.status === 401 || res.status === 403) throw new Error('Kunci API ditolak. Owner perlu memeriksa DIEZY_API_KEY.');
    const reason = hideKey(body?.error || body?.message || `HTTP ${res.status}`);
    throw new Error(/^[[{<]/.test(reason) ? 'Server AI gagal memproses permintaan ini. Coba lagi.' : `Server AI gagal: ${reason.slice(0, 160)}`);
  }
  return body;
}

// Penyedia gambar flux hanya melayani satu gambar tiap 45 detik per server, jadi unduhannya diantre.
const IMAGE_QUEUE_MAX = 5;
let imageQueue = Promise.resolve();
let imageWaiting = 0;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function queuedImage(body) {
  if (imageWaiting >= IMAGE_QUEUE_MAX) throw new Error('Antrean gambar sedang penuh. Coba lagi beberapa menit lagi.');
  imageWaiting += 1;
  const turn = imageQueue.then(async () => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await file(body);
      } catch (error) {
        if (!error.retryMs || attempt >= 3) throw error;
        await pause(error.retryMs);
      }
    }
  });
  imageQueue = turn.catch(() => {});
  return turn.finally(() => { imageWaiting -= 1; });
}

/** Ambil berkas hasil (gambar atau video). Hanya alamat HTTPS dan ukurannya dibatasi. */
async function download(link) {
  const url = new URL(String(link));
  if (url.protocol !== 'https:') throw new Error('Alamat hasil tidak valid.');
  const res = await fetchIt(url, 120_000).catch(() => null);
  if (!res?.ok) {
    const error = new Error('Hasilnya sudah jadi, tetapi gagal diunduh. Coba lagi.');
    if (res?.status === 402 || res?.status === 429) {
      const seconds = /retry after (\d+(?:\.\d+)?)\s*s/i.exec(await res.text().catch(() => ''))?.[1];
      error.message = 'Batas gambar gratis sedang penuh. Coba lagi satu menit lagi.';
      error.retryMs = Math.min(60, Number(seconds ?? 45) + 1) * 1000;
    }
    throw error;
  }
  if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new Error('Hasilnya terlalu besar untuk dikirim.');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!buffer.length || buffer.length > MAX_BYTES) throw new Error('Hasilnya kosong atau terlalu besar.');
  return buffer;
}
const text = (value) => {
  const result = String(value ?? '').trim();
  if (!result) throw new Error('Server AI tidak memberi jawaban. Coba lagi.');
  return hideKey(result);
};
const file = async (body) => {
  const { result } = body;
  const link = typeof result === 'string' ? result : result?.url || result?.video || result?.image || body.video?.url;
  if (!link) throw new Error('Server AI tidak memberi hasil. Coba lagi.');
  return download(link);
};
const media = (body) => {
  if (!body.buffer?.length) throw new Error('Server AI tidak memberi hasil. Coba lagi.');
  return body.buffer;
};

/** Model gambar dan video jauh lebih paham bahasa Inggris. Bila terjemahannya gagal, teks asli tetap dipakai. */
const english = (prompt) => diezy.terjemah(prompt, 'en').catch(() => prompt);

export const diezy = {
  gemini: async (prompt) => text((await request('/ai/gemini', { prompt })).result),
  deepseek: async (prompt) => text((await request('/ai/deepseek', { text: prompt })).result),
  atomesus: async (prompt) => text((await request('/api/ai/atomesus', { prompt })).result?.reply),
  /** DeepL lebih tepat; penerjemah biasa dipakai sebagai cadangan. Parameter bahasanya `target_lang`. */
  async terjemah(value, to) {
    try {
      const { result } = await request('/api/tools/deepl', { text: value, target_lang: to.toUpperCase() });
      if (String(result?.target_language).toLowerCase() === to.toLowerCase()) return text(result.translated_text);
    } catch {
      // Lanjut ke cadangan.
    }
    return text((await request('/ai/translate', { text: value, to: to.toLowerCase(), from: 'auto' })).result?.translation);
  },
  suara: async (value) => media(await request('/tools/text-to-speech', { text: value })),
  flux: async (prompt, ratio) => queuedImage(await request('/ai/flux', { prompt: await english(prompt), aspect_ratio: ratio })),
  video: async (prompt, ratio) => file(await request('/ai/video', { prompt: await english(prompt), aspect_ratio: ratio, ai_sound: 'true' }, 300_000)),
  gerakkan: async (url) => file(await request('/img2video/luma', { url }, 300_000)),
  veo: async (url, prompt) => file(await request('/ai/veo31', { url, prompt: await english(prompt) }, 300_000)),
  hapusLatar: async (url) => media(await request('/imagecreator/removebg', { url })),
  fakewa: async ({ nama, nomor, pesan, foto }) => cariGambarWa(media(await request('/imagecreator/fakewa', { text: pesan, username: nama, phone: nomor, image: foto || '2' })))
};
