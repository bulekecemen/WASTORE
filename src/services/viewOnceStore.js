/**
 * Cache sementara pesan view once yang masuk.
 * Pesan kutipan (quotedMessage) dari view once sering tidak membawa url/directPath,
 * jadi media asli perlu diambil dari pesan view once yang pernah diterima bot.
 */

const MAX_ENTRIES = 500;
const TTL_MS = 24 * 60 * 60 * 1000;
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

/**
 * Simpan pesan view once (foto/video/audio) berdasarkan key.id agar bisa diunduh
 * saat user me-reply pesan itu dengan !rvo.
 */
export function rememberViewOnce(message) {
  const id = message?.key?.id;
  const content = message?.message;
  if (!id || !content) return false;

  const { content: unwrapped, wrapped } = unwrap(content);
  const type = MEDIA_TYPES.find((mediaType) => unwrapped?.[mediaType]);
  if (!type) return false;
  const media = unwrapped[type];
  const isViewOnce = wrapped || Boolean(media?.viewOnce);
  if (!isViewOnce) return false;

  cache.delete(id);
  cache.set(id, {
    at: Date.now(),
    message: { key: message.key, message: content }
  });
  prune();
  return true;
}

export function getViewOnce(id) {
  if (!id) return null;
  const entry = cache.get(String(id));
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) {
    cache.delete(String(id));
    return null;
  }
  return entry.message;
}

export function clearViewOnceCache() {
  cache.clear();
}
