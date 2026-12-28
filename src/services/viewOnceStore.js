/**
 * Cache sementara pesan view once yang masuk.
 * Pesan kutipan (quotedMessage) dari view once sering tidak membawa url/directPath,
 * jadi media asli disimpan saat pesan view once masuk. Bila socket tersedia,
 * media langsung diunduh ke buffer agar tidak kedaluwarsa.
 */

const MAX_ENTRIES = 200;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PREFETCH_BYTES = 16 * 1024 * 1024;
const cache = new Map();

const WRAPPER_KEYS = [
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'ephemeralMessage',
  'documentWithCaptionMessage'
];

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage'];

function unwrap(content) {
  let current = content;
  let wrapped = false;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const next = WRAPPER_KEYS.map((key) => current[key]?.message).find(Boolean);
    if (!next) break;
    if (
      current.viewOnceMessage ||
      current.viewOnceMessageV2 ||
      current.viewOnceMessageV2Extension
    ) {
      wrapped = true;
    }
    current = next;
  }
  return { content: current, wrapped };
}

function prune(now = Date.now()) {
  for (const [id, entry] of cache.entries()) {
    if (now - entry.at > TTL_MS) cache.delete(id);
  }
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function shouldPrefetch(media) {
  const size = Number(media?.fileLength);
  if (Number.isFinite(size) && size > MAX_PREFETCH_BYTES) return false;
  return Boolean(media?.url || media?.directPath);
}

/**
 * Simpan pesan view once (foto/video/audio) berdasarkan key.id agar bisa diunduh
 * saat user me-reply pesan itu dengan !rvo.
 * `download` opsional: fungsi async yang menerima { key, message } dan mengembalikan Buffer.
 */
export function rememberViewOnce(message, { download } = {}) {
  const id = message?.key?.id;
  const content = message?.message;
  if (!id || !content) return false;

  const { content: unwrapped, wrapped } = unwrap(content);
  const type = MEDIA_TYPES.find((mediaType) => unwrapped?.[mediaType]);
  if (!type) return false;
  const media = unwrapped[type];
  const isViewOnce = wrapped || Boolean(media?.viewOnce);
  if (!isViewOnce) return false;

  const entry = {
    at: Date.now(),
    type,
    mediaKey: media?.mediaKey ? String(media.mediaKey) : null,
    message: { key: message.key, message: content },
    buffer: null,
    pending: null
  };

  if (typeof download === 'function' && shouldPrefetch(media)) {
    entry.pending = Promise.resolve()
      .then(() => download(entry.message))
      .then((buffer) => {
        if (buffer) entry.buffer = buffer;
        return buffer;
      })
      .catch(() => null)
      .finally(() => {
        entry.pending = null;
      });
  }

  cache.delete(id);
  cache.set(id, entry);
  prune();
  return true;
}

function liveEntry(entry) {
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) return null;
  return entry;
}

export function getViewOnce(id) {
  if (!id) return null;
  const entry = liveEntry(cache.get(String(id)));
  if (!entry) {
    if (cache.has(String(id))) cache.delete(String(id));
    return null;
  }
  return entry.message;
}

/**
 * Cari entri cache berdasarkan ID pesan yang dikutip, atau mediaKey bila ID tidak cocok.
 */
export function findViewOnce({ id, mediaKey } = {}) {
  const key = id ? String(id) : '';
  let entry = key ? cache.get(key) : null;
  if (entry && !liveEntry(entry)) {
    cache.delete(key);
    entry = null;
  }
  if (!entry && mediaKey) {
    const wanted = String(mediaKey);
    for (const candidate of cache.values()) {
      if (!liveEntry(candidate)) continue;
      if (candidate.mediaKey === wanted) {
        entry = candidate;
        break;
      }
    }
  }
  return entry || null;
}

export function clearViewOnceCache() {
  cache.clear();
}
