/** Ambil media dari pesan sendiri atau pesan yang dibalas. */
import { downloadMediaMessage } from 'baileys';

const MAX_BYTES = 30 * 1024 * 1024;

/** @param {string[]} types nama node pesan, mis. ['audioMessage'] */
export function findMedia(ctx, types) {
  const sources = [
    ctx.quoted?.message && { key: ctx.quoted.key, message: ctx.quoted.message },
    { key: ctx.message?.key, message: ctx.message?.message || {} }
  ].filter(Boolean);
  for (const source of sources) {
    const type = types.find((name) => source.message[name]);
    if (type) return { ...source, type, media: source.message[type] };
  }
  return null;
}

export async function downloadMedia(ctx, source, maxBytes = MAX_BYTES) {
  if (Number(source.media?.fileLength || 0) > maxBytes) throw new Error(`File terlalu besar (maks ${Math.round(maxBytes / 1048576)} MB).`);
  const buffer =
    typeof ctx.downloadMedia === 'function'
      ? await ctx.downloadMedia(source)
      : await downloadMediaMessage({ key: source.key, message: source.message }, 'buffer', {}, { logger: ctx.logger, reuploadRequest: ctx.sock?.updateMediaMessage });
  if (!buffer?.length) throw new Error('Media gagal diunduh. Coba kirim ulang.');
  return buffer;
}
