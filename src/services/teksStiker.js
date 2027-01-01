/** Gambar teks untuk stiker brat dan attp (canvas, tanpa internet). */
import { cardText, font, loadCanvas } from './canvas.js';

const SIZE = 512;
const PAD = 28;
export const BRAT_THEMES = { putih: ['#ffffff', '#111111'], hitam: ['#0a0a0a', '#ffffff'], hijau: ['#8ace00', '#111111'], pink: ['#f9a8d4', '#111111'] };

function wrap(ctx, words, maxWidth) {
  const lines = [[]];
  for (const word of words) {
    const line = lines.at(-1);
    if (line.length && ctx.measureText([...line, word].join(' ')).width > maxWidth) lines.push([word]);
    else line.push(word);
  }
  return lines;
}

/** Ukuran huruf terbesar yang membuat semua kata muat di kotak. */
function layout(ctx, words, family) {
  const area = SIZE - PAD * 2;
  for (let size = 200; size >= 18; size -= 4) {
    ctx.font = font(size, family);
    const lines = wrap(ctx, words, area);
    if (lines.length * size * 1.12 <= area && lines.every((line) => ctx.measureText(line.join(' ')).width <= area)) return { size, lines };
  }
  return null;
}

/** Siapkan kata yang bisa digambar, atau null bila canvas tidak terpasang. */
async function prepare(text, family) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const words = cardText(text).split(' ').filter(Boolean);
  const canvas = lib.createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  const fit = words.length ? layout(ctx, words, family) : null;
  if (!fit) throw new Error(words.length ? 'Teks terlalu panjang untuk stiker.' : 'Tulis teks dengan huruf atau angka biasa.');
  ctx.font = font(fit.size, family);
  ctx.textBaseline = 'middle';
  return { canvas, ctx, words, ...fit };
}

function drawBrat({ canvas, ctx, size, lines }, theme, visible) {
  const [background, color] = BRAT_THEMES[theme];
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = color;
  let drawn = 0;
  lines.forEach((line, row) => {
    const widths = line.map((word) => ctx.measureText(word).width);
    const stretch = row < lines.length - 1 && line.length > 1;
    const gap = stretch ? (SIZE - PAD * 2 - widths.reduce((a, b) => a + b, 0)) / (line.length - 1) : ctx.measureText(' ').width;
    let x = PAD;
    line.forEach((word, i) => {
      if (drawn < visible) ctx.fillText(word, x, PAD + (row + 0.5) * size * 1.12);
      drawn += 1;
      x += widths[i] + gap;
    });
  });
  return canvas.encode('png');
}

export async function renderBrat(text, theme = 'putih') {
  const board = await prepare(text, 'Card Medium');
  return board && drawBrat(board, theme, Infinity);
}

/** Frame brat: kata muncul satu per satu, lalu ditahan sebentar. */
export async function renderBratFrames(text, theme = 'putih') {
  const board = await prepare(text, 'Card Medium');
  if (!board) return null;
  if (board.words.length > 20) throw new Error('Maksimal 20 kata untuk bratvid.');
  const frames = [];
  for (let visible = 1; visible <= board.words.length; visible += 1) frames.push(await drawBrat(board, theme, visible));
  return [...frames, ...Array(3).fill(frames.at(-1))];
}

/** Teks putih bergaris tepi hitam tanpa latar. */
export async function renderOutlined(text) {
  const board = await prepare(text, 'Card Bold');
  if (!board) return null;
  drawOutlined(board, '#ffffff', '#000000');
  return board.canvas.encode('png');
}

function drawOutlined({ ctx, size, lines }, color, outline) {
  Object.assign(ctx, { textAlign: 'center', lineJoin: 'round', lineWidth: Math.max(4, size / 10), strokeStyle: outline, fillStyle: color });
  const top = (SIZE - lines.length * size * 1.12) / 2;
  ctx.clearRect(0, 0, SIZE, SIZE);
  lines.forEach((line, row) => {
    const y = top + (row + 0.5) * size * 1.12;
    ctx.strokeText(line.join(' '), SIZE / 2, y);
    ctx.fillText(line.join(' '), SIZE / 2, y);
  });
}

/** Frame teks transparan dengan warna yang berganti. */
export async function renderRainbowFrames(text) {
  const board = await prepare(text, 'Card Bold');
  if (!board) return null;
  const frames = [];
  for (let hue = 0; hue < 360; hue += 45) {
    drawOutlined(board, `hsl(${hue}, 90%, 50%)`, '#ffffff');
    frames.push(await board.canvas.encode('png'));
  }
  return frames;
}
