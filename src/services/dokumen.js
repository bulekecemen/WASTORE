/** Baca QR, baca PDF, dan buat PDF. Semuanya diproses di bot sendiri, tanpa server luar. */
import { execFile } from 'node:child_process';
import { loadCanvas } from './canvas.js';

const MAX_READ_PAGES = 50;
const MAX_OUTPUT_PAGES = 300;
const PAGE = [595.28, 841.89]; // A4
const MARGIN = 24;

/** Paket dimuat saat dipakai, supaya bot tetap menyala walaupun paketnya belum terpasang. */
async function load(run) {
  try {
    return await run();
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') throw new Error('Paket untuk fitur ini belum terpasang. Jalankan *npm install* di folder bot.');
    throw error;
  }
}

/** Piksel foto dengan sisi terpanjang `size`. Memakai canvas, atau ffmpeg bila canvas tidak terpasang. */
async function pixelReader(buffer) {
  const canvasLib = await loadCanvas();
  if (!canvasLib) return (size) => ffmpegPixels(buffer, size);
  const image = await canvasLib.loadImage(buffer);
  return (size) => {
    const scale = size / Math.max(image.width, image.height);
    const canvas = canvasLib.createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { data, width, height };
  };
}

function ffmpegPixels(buffer, size) {
  return new Promise((resolve, reject) => {
    const filter = `scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=white`;
    const child = execFile('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', filter, '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: size * size * 4 + 1024, timeout: 30_000 },
      (error, data) => {
        if (error?.code === 'ENOENT') reject(new Error('Paket gambar dan ffmpeg belum terpasang, jadi foto tidak bisa dibaca.'));
        else if (error || data.length !== size * size * 4) reject(new Error('Foto tidak bisa dibaca. Kirim ulang fotonya.'));
        else resolve({ data: new Uint8ClampedArray(data), width: size, height: size });
      });
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}

/** @returns isi QR, atau null bila tidak ada QR yang terbaca. */
export async function readQr(buffer) {
  const { default: decodeQR } = await load(() => import('qr/decode.js'));
  const pixels = await pixelReader(buffer);
  // QR kecil di foto besar dan QR besar yang buram terbaca di ukuran yang berbeda.
  for (const size of [900, 1600, 500]) {
    const image = await pixels(size);
    try {
      const text = decodeQR(image);
      if (text) return text;
    } catch {
      // Tidak ditemukan di ukuran ini.
    }
  }
  return null;
}

/** Nama toko, kota, dan nominal dari QRIS. Null bila bukan QRIS. */
export function qrisInfo(text) {
  if (!/^000201/.test(text)) return null;
  const tags = {};
  for (let i = 0; i + 4 <= text.length; ) {
    const size = Number(text.slice(i + 2, i + 4));
    if (!Number.isInteger(size)) break;
    tags[text.slice(i, i + 2)] = text.slice(i + 4, i + 4 + size);
    i += 4 + size;
  }
  return tags['59'] ? { nama: tags['59'], kota: tags['60'] || '', nominal: Number(tags['54']) || 0 } : null;
}

export async function readPdf(buffer) {
  const { getDocumentProxy } = await load(() => import('unpdf'));
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer));
  } catch (error) {
    throw new Error(error?.name === 'PasswordException' ? 'PDF ini dikunci kata sandi.' : 'File ini rusak atau bukan PDF.');
  }
  try {
    const pages = [];
    for (let i = 1; i <= Math.min(pdf.numPages, MAX_READ_PAGES); i += 1) {
      const { items } = await (await pdf.getPage(i)).getTextContent();
      pages.push(items.map((item) => (item.str || '') + (item.hasEOL ? '\n' : '')).join('').trim());
    }
    return { total: pdf.numPages, read: pages.length, text: pages.filter(Boolean).join('\n\n') };
  } finally {
    await pdf.loadingTask?.destroy?.();
  }
}

/** Satu foto per halaman A4. Foto mendatar memakai halaman mendatar. */
export async function imagesToPdf(images) {
  const { PDFDocument } = await load(() => import('@cantoo/pdf-lib'));
  const doc = await PDFDocument.create();
  for (const buffer of images) {
    const image = buffer[0] === 0x89 ? await doc.embedPng(buffer) : await doc.embedJpg(buffer);
    const size = image.width > image.height ? [PAGE[1], PAGE[0]] : PAGE;
    const scale = Math.min((size[0] - MARGIN * 2) / image.width, (size[1] - MARGIN * 2) / image.height);
    const [width, height] = [image.width * scale, image.height * scale];
    doc.addPage(size).drawImage(image, { x: (size[0] - width) / 2, y: (size[1] - height) / 2, width, height });
  }
  return Buffer.from(await doc.save());
}

export async function mergePdfs(files) {
  const { PDFDocument } = await load(() => import('@cantoo/pdf-lib'));
  const out = await PDFDocument.create();
  for (const [index, buffer] of files.entries()) {
    let source;
    try {
      source = await PDFDocument.load(buffer);
    } catch {
      throw new Error(`PDF ke-${index + 1} rusak atau dikunci kata sandi.`);
    }
    if (out.getPageCount() + source.getPageCount() > MAX_OUTPUT_PAGES) throw new Error(`Hasilnya lebih dari ${MAX_OUTPUT_PAGES} halaman.`);
    for (const page of await out.copyPages(source, source.getPageIndices())) out.addPage(page);
  }
  return { buffer: Buffer.from(await out.save()), pages: out.getPageCount() };
}
