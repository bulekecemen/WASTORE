/**
 * Konversi sticker ringan memakai FFmpeg sistem (gambar/video -> WebP, WebP -> PNG/MP4).
 * Watermark ditulis sebagai chunk EXIF WebP (TIFF minimal) tanpa dependency tambahan.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { isFfmpegAvailable, runFfmpeg, withTempDir } from './ffmpeg.js';

export const MAX_STICKER_BYTES = 1024 * 1024;
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 10;
export const MAX_VIDEO_OUTPUT_BYTES = 10 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Map([
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif']
]);

const VIDEO_EXTENSIONS = new Map([
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
  ['video/quicktime', '.mov'],
  ['video/3gpp', '.3gp']
]);

const STICKER_FILTER =
  'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000';

export function imageExtension(mimetype = '') {
  return IMAGE_EXTENSIONS.get(String(mimetype || '').toLowerCase().split(';')[0].trim()) || '';
}

export function videoExtension(mimetype = '') {
  return VIDEO_EXTENSIONS.get(String(mimetype || '').toLowerCase().split(';')[0].trim()) || '';
}

export function isWebp(buffer) {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.length > 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

async function ensureFfmpeg() {
  if (!(await isFfmpegAvailable())) {
    throw new Error('FFmpeg tidak tersedia. Pasang dengan: pkg install ffmpeg');
  }
}

function validateBuffer(buffer, maxBytes = MAX_MEDIA_BYTES) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Media kosong atau gagal diunduh.');
  if (buffer.length > maxBytes) {
    throw new Error(`Media terlalu besar (maks ${Math.round(maxBytes / (1024 * 1024))} MB).`);
  }
}

async function convertToSticker(input, ext, { isVideo = false } = {}) {
  validateBuffer(input);
  await ensureFfmpeg();
  return withTempDir(async (dir) => {
    const inFile = path.join(dir, `in${ext}`);
    const outFile = path.join(dir, 'out.webp');
    await fs.writeFile(inFile, input);
    const argsFor = ([fps, quality]) => [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      inFile,
      '-t',
      String(MAX_VIDEO_SECONDS),
      ...(isVideo ? ['-r', String(fps)] : []),
      '-an',
      '-vf',
      STICKER_FILTER,
      '-c:v',
      'libwebp',
      '-preset',
      isVideo ? 'default' : 'picture',
      '-loop',
      '0',
      '-q:v',
      String(quality),
      outFile
    ];
    // Video yang terlalu besar dicoba lagi dengan gambar per detik dan kualitas lebih rendah.
    const attempts = isVideo ? [[15, 60], [10, 45], [8, 30], [6, 15]] : [[0, 60]];
    let output;
    for (const attempt of attempts) {
      await runFfmpeg(argsFor(attempt));
      output = await fs.readFile(outFile);
      if (output.length <= MAX_STICKER_BYTES) break;
    }
    if (!isWebp(output)) throw new Error('Hasil konversi bukan WebP yang valid.');
    if (output.length > MAX_STICKER_BYTES) {
      throw new Error('Sticker melebihi batas WhatsApp 1 MB. Pakai media lebih kecil atau durasi lebih pendek.');
    }
    return output;
  });
}

/** Gabungkan frame PNG menjadi stiker bergerak; latar transparan tetap transparan. */
export async function framesToSticker(frames, fps) {
  await ensureFfmpeg();
  return withTempDir(async (dir) => {
    await Promise.all(frames.map((frame, i) => fs.writeFile(path.join(dir, `${String(i).padStart(3, '0')}.png`), frame)));
    const outFile = path.join(dir, 'out.webp');
    await runFfmpeg(['-y', '-hide_banner', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(dir, '%03d.png'), '-c:v', 'libwebp', '-loop', '0', '-q:v', '60', outFile]);
    const output = await fs.readFile(outFile);
    if (output.length > MAX_STICKER_BYTES) throw new Error('Stiker melebihi batas WhatsApp 1 MB. Pakai teks yang lebih pendek.');
    return output;
  });
}

export async function imageToSticker(buffer, mimetype) {
  const ext = imageExtension(mimetype);
  if (!ext) throw new Error('Format gambar tidak didukung. Gunakan JPG, PNG, WEBP, atau GIF.');
  return convertToSticker(buffer, ext, { isVideo: false });
}

export async function videoToSticker(buffer, mimetype) {
  const ext = videoExtension(mimetype);
  if (!ext) throw new Error('Format video tidak didukung. Gunakan MP4, WEBM, MOV, atau 3GP.');
  return convertToSticker(buffer, ext, { isVideo: true });
}

export async function webpToImage(buffer) {
  validateBuffer(buffer);
  if (!isWebp(buffer)) throw new Error('Media bukan sticker WebP.');
  await ensureFfmpeg();
  return withTempDir(async (dir) => {
    const inFile = path.join(dir, 'in.webp');
    const outFile = path.join(dir, 'out.png');
    await fs.writeFile(inFile, buffer);
    await runFfmpeg(['-y', '-hide_banner', '-loglevel', 'error', '-i', inFile, '-frames:v', '1', outFile]);
    return fs.readFile(outFile);
  });
}

export async function webpToVideo(buffer) {
  validateBuffer(buffer);
  if (!isWebp(buffer)) throw new Error('Media bukan sticker WebP.');
  await ensureFfmpeg();
  return withTempDir(async (dir) => {
    const inFile = path.join(dir, 'in.webp');
    const outFile = path.join(dir, 'out.mp4');
    await fs.writeFile(inFile, buffer);
    await runFfmpeg([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      inFile,
      '-an',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-movflags',
      '+faststart',
      outFile
    ]);
    const output = await fs.readFile(outFile);
    if (output.length > MAX_VIDEO_OUTPUT_BYTES) throw new Error('Video hasil terlalu besar (maks 10 MB).');
    return output;
  });
}

// ---------- Watermark EXIF WebP ----------
/** WhatsApp membaca nama pack dari JSON di tag EXIF 0x5741. */
export function buildStickerExif(packname = 'akszyn-Md', author = 'Akszayn', { avatar = false } = {}) {
  const json = Buffer.from(JSON.stringify({
    'sticker-pack-id': 'akszyn-md',
    'sticker-pack-name': String(packname || 'akszyn-Md').slice(0, 60),
    'sticker-pack-publisher': String(author || 'Akszayn').slice(0, 60),
    emojis: ['😀'],
    ...(avatar ? { 'is-avatar-sticker': 1 } : {})
  }), 'utf8');
  const header = Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x41, 0x57, 7, 0, 0, 0, 0, 0, 0x16, 0, 0, 0]);
  header.writeUInt32LE(json.length, 14);
  return Buffer.concat([header, json]);
}

function webpChunk(id, data) {
  const chunk = Buffer.alloc(8 + data.length + (data.length % 2));
  chunk.write(id, 0, 'ascii');
  chunk.writeUInt32LE(data.length, 4);
  data.copy(chunk, 8);
  return chunk;
}

// Ukuran gambar dari WebP sederhana, untuk membuat header VP8X.
function simpleWebpHeader(chunks) {
  const lossless = chunks.find((chunk) => chunk.id === 'VP8L')?.data;
  const lossy = chunks.find((chunk) => chunk.id === 'VP8 ')?.data;
  let [width, height] = [512, 512];
  if (lossless?.length >= 5) {
    const bits = lossless.readUInt32LE(1);
    [width, height] = [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  } else if (lossy?.length >= 10) {
    [width, height] = [lossy.readUInt16LE(6) & 0x3fff, lossy.readUInt16LE(8) & 0x3fff];
  }
  const header = Buffer.alloc(10);
  header[0] = lossless ? 0x10 : 0;
  header.writeUIntLE(width - 1, 4, 3);
  header.writeUIntLE(height - 1, 7, 3);
  return header;
}

export function addStickerExif(webp, { packname, author, avatar = false } = {}) {
  if (!isWebp(webp)) throw new Error('Sticker WebP tidak valid.');
  const chunks = [];
  for (let pos = 12; pos + 8 <= webp.length; ) {
    const id = webp.toString('ascii', pos, pos + 4);
    const size = webp.readUInt32LE(pos + 4);
    if (pos + 8 + size > webp.length) break;
    if (id !== 'EXIF') chunks.push({ id, data: Buffer.from(webp.subarray(pos + 8, pos + 8 + size)) });
    pos += 8 + size + (size % 2);
  }
  // Tanpa VP8X, WebP tidak boleh membawa EXIF dan WhatsApp mengabaikannya.
  if (chunks[0]?.id !== 'VP8X') chunks.unshift({ id: 'VP8X', data: simpleWebpHeader(chunks) });
  chunks[0].data[0] |= 0x08;
  chunks.push({ id: 'EXIF', data: buildStickerExif(packname, author, { avatar }) });
  const body = Buffer.concat([Buffer.from('WEBP'), ...chunks.map(({ id, data }) => webpChunk(id, data))]);
  const header = Buffer.alloc(8);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}
