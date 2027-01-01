/**
 * Stiker teks di atas gambar karakter. Gambarnya diunduh saat pertama dipakai, diperkecil,
 * lalu disimpan di data/template-stiker supaya selanjutnya jalan tanpa internet.
 * (Daftar gambar dan posisi papan dari paket V10, Apache-2.0.)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardText, font, loadCanvas } from './canvas.js';

const CACHE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/template-stiker');
const SIZE = 640;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const KAYZZ = 'https://raw.githubusercontent.com/kayzzaoshi-code/Uploader/main/file_';
const DITZZX = 'https://raw.githubusercontent.com/Ditzzx-vibecoder/Assets/main/Brat/';

// Kotak teks [tengah x, tengah y, lebar, tinggi, putaran derajat] sebagai bagian dari ukuran gambar.
const one = (title, url, ...box) => ({ title, url, box });
export const TEMPLATES = {
  bratanime: one('Anime memegang papan', `${KAYZZ}1772989415819.jpeg`, 0.502, 0.633, 0.56, 0.32),
  bratpatrick: one('Patrick', `${KAYZZ}1772794292812.jpeg`, 0.532, 0.585, 0.42, 0.22),
  bratsquidward: one('Squidward', `${KAYZZ}1772794955890.jpeg`, 0.51, 0.54, 0.39, 0.25),
  bratkertas: one('Kertas putih', `${KAYZZ}1771727655279.jpeg`, 0.505, 0.712, 0.41, 0.24, -7.5),
  bratchika: one('Chika', `${KAYZZ}1771527351581.jpeg`, 0.448, 0.733, 0.52, 0.34),
  bratkobato: one('Kobato', `${KAYZZ}1771728510134.jpeg`, 0.683, 0.57, 0.46, 0.29),
  bratnezuko: one('Nezuko', `${KAYZZ}1772793912974.jpeg`, 0.478, 0.576, 0.65, 0.3),
  bratqiqi: one('Qiqi', `${KAYZZ}1771532869746.jpeg`, 0.515, 0.78, 0.47, 0.32, -11.5),
  bratruromiya: one('Ruromiya', `${KAYZZ}1771827988894.jpeg`, 0.362, 0.633, 0.28, 0.23, 3),
  bratumaru: one('Umaru', `${KAYZZ}1771524973616.jpeg`, 0.44, 0.683, 0.49, 0.32),
  bratgojo: one('Gojo', `${DITZZX}Gojo.jpeg`, 0.503, 0.733, 0.58, 0.37),
  bratvermeil: one('Vermeil', `${DITZZX}Vermile.jpg`, 0.517, 0.712, 0.58, 0.33),
  bratkarakter: one('Karakter dengan papan', 'https://raw.githubusercontent.com/Crashmant/rizky/main/uploads/1780884914544-681.jpeg', 0.513, 0.713, 0.56, 0.33),
  bratemon: one('Doraemon', 'https://files.catbox.moe/22usaw.jpg', 0.495, 0.281, 0.72, 0.37),
  bratgura: one('Gura menunjuk', 'https://files.catbox.moe/m9teca.jpg', 0.765, 0.5, 0.42, 0.8),
  bratblueai: one('Balon bicara Blue Archive', 'https://files.catbox.moe/09v6h3.jpg', 0.499, 0.17, 0.78, 0.21)
};

async function loadTemplate(name, lib, fetchImpl) {
  const file = path.join(CACHE_DIR, `${name}.jpg`);
  const cached = await fs.readFile(file).catch(() => null);
  if (cached) return lib.loadImage(cached);
  const response = await fetchImpl(TEMPLATES[name].url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!response?.ok || Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) {
    throw new Error('Gambar untuk stiker ini tidak bisa diunduh sekarang. Coba lagi nanti.');
  }
  const image = await lib.loadImage(Buffer.from(await response.arrayBuffer()));
  const scale = Math.min(1, SIZE / Math.max(image.width, image.height));
  const canvas = lib.createCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(file, await canvas.encode('jpeg', 90));
  return canvas;
}

function fitLines(ctx, text, width, height) {
  const words = text.split(' ');
  for (let size = 110; size >= 8; size -= 2) {
    ctx.font = font(size, 'Card Bold');
    const lines = [''];
    for (const word of words) {
      const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
      if (ctx.measureText(joined).width > width && lines.at(-1)) lines.push(word);
      else lines[lines.length - 1] = joined;
    }
    if (lines.length * size * 1.15 <= height && lines.every((line) => ctx.measureText(line).width <= width)) return { size, lines };
  }
  throw new Error('Teks terlalu panjang untuk papan ini.');
}

/**
 * Gambar teks di template. Mengembalikan daftar PNG: satu gambar, atau beberapa frame
 * (kata muncul satu per satu) bila `animated`. Null bila canvas tidak terpasang.
 */
export async function renderTemplate(name, input, { animated = false, fetchImpl = fetch } = {}) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const text = cardText(input);
  if (!text) throw new Error('Tulis teks dengan huruf atau angka biasa.');
  const image = await loadTemplate(name, lib, fetchImpl);
  const words = text.split(' ');
  const [x, y, width, height, angle = 0] = TEMPLATES[name].box;
  if (animated && words.length > 15) throw new Error('Maksimal 15 kata untuk stiker bergerak.');
  const draw = (visible) => {
    const canvas = lib.createCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    ctx.fillStyle = '#111111';
    ctx.textBaseline = 'middle';
    const { size, lines } = fitLines(ctx, text, width * image.width, height * image.height);
    ctx.translate(x * image.width, y * image.height);
    ctx.rotate((angle * Math.PI) / 180);
    let drawn = 0;
    lines.forEach((line, row) => {
      const shown = line.split(' ').slice(0, Math.max(0, visible - drawn)).join(' ');
      // Posisi dihitung dari baris penuh supaya kata tidak bergeser saat muncul.
      ctx.fillText(shown, -ctx.measureText(line).width / 2, (row - (lines.length - 1) / 2) * size * 1.15);
      drawn += line.split(' ').length;
    });
    return canvas.encode('png');
  };
  if (!animated) return [await draw(Infinity)];
  const frames = [];
  for (let visible = 1; visible <= words.length; visible += 1) frames.push(await draw(visible));
  return [...frames, frames.at(-1), frames.at(-1)];
}
