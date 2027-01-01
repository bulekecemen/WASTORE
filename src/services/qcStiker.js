/** Stiker gelembung chat (!qc) dan teks meme untuk video (canvas, tanpa internet). */
import { cardText, fitText, font, loadCanvas } from './canvas.js';
import { drawAvatar } from './welcomeCard.js';

export const QC_COLORS = {
  putih: '#ffffff', hitam: '#1f2c34', pink: '#f68ac9', biru: '#6cace4', merah: '#f44336', hijau: '#4caf50', kuning: '#ffeb3b',
  ungu: '#9c27b0', oranye: '#ff9800', coklat: '#a52a2a', abu: '#9e9e9e', tosca: '#008080', emas: '#ffd700', navy: '#191970', cyan: '#48d1cc'
};

// Warna teks dipilih dari terang gelapnya latar.
function isLight(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150;
}

function wrapLines(ctx, text, maxWidth) {
  const lines = [''];
  for (let word of text.split(' ')) {
    // Kata yang lebih panjang dari gelembung dipotong.
    while (ctx.measureText(word).width > maxWidth) {
      let cut = word.length - 1;
      while (cut > 1 && ctx.measureText(word.slice(0, cut)).width > maxWidth) cut -= 1;
      if (lines.at(-1)) lines.push('');
      lines[lines.length - 1] = word.slice(0, cut);
      lines.push('');
      word = word.slice(cut);
    }
    const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (ctx.measureText(joined).width > maxWidth) lines.push(word);
    else lines[lines.length - 1] = joined;
  }
  return lines;
}

/** @param {{name: string, text: string, color: string, avatar: Buffer|null}} data */
export async function renderQuote({ name, text, color = 'putih', avatar }) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const clean = cardText(text);
  if (!clean) throw new Error('Tulis teks dengan huruf atau angka biasa.');
  const image = avatar ? await lib.loadImage(avatar).catch(() => null) : null;
  const size = clean.length > 200 ? 20 : clean.length > 80 ? 26 : 34;
  const measure = lib.createCanvas(8, 8).getContext('2d');
  measure.font = font(size, 'Card Medium');
  const lines = wrapLines(measure, clean, 350);
  if (lines.length > 16) throw new Error('Teks terlalu panjang untuk stiker.');
  const label = fitText(measure, cardText(name, 'Member'), 'Card Bold', 26, 20, 350);
  const nameWidth = measure.measureText(label).width;
  measure.font = font(size, 'Card Medium');
  const width = Math.max(nameWidth, ...lines.map((line) => measure.measureText(line).width)) + 48;
  const height = lines.length * size * 1.3 + 72;
  const canvas = lib.createCanvas(Math.ceil(width + 100), Math.ceil(Math.max(height, 90)));
  const ctx = canvas.getContext('2d');
  const background = QC_COLORS[color];
  drawAvatar(ctx, image, { accent: background, shape: '#cfd8dc', muted: '#78909c' }, 44, 44, 34);
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.roundRect(92, 0, width, height, 26);
  ctx.fill();
  const light = isLight(background);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = light ? '#00796b' : '#80cbc4';
  ctx.fillText(fitText(ctx, label, 'Card Bold', 26, 20, 350), 116, 30);
  ctx.fillStyle = light ? '#111111' : '#ffffff';
  ctx.font = font(size, 'Card Medium');
  lines.forEach((line, i) => ctx.fillText(line, 116, 56 + (i + 0.5) * size * 1.3));
  return canvas.encode('png');
}

/** Lapisan transparan 512x512 berisi teks meme atas dan bawah. */
export async function renderMemeOverlay(top, bottom) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const canvas = lib.createCanvas(512, 512);
  const ctx = canvas.getContext('2d');
  Object.assign(ctx, { textAlign: 'center', textBaseline: 'middle', lineJoin: 'round', strokeStyle: '#000000', fillStyle: '#ffffff' });
  const draw = (value, atTop) => {
    const text = cardText(value).toUpperCase();
    if (!text) return;
    const size = text.length > 40 ? 34 : 48;
    ctx.font = font(size, 'Card Bold');
    ctx.lineWidth = size / 5;
    const lines = wrapLines(ctx, text, 480).slice(0, 4);
    lines.forEach((line, i) => {
      const y = atTop ? 12 + (i + 0.5) * size * 1.1 : 500 - (lines.length - i - 0.5) * size * 1.1;
      ctx.strokeText(line, 256, y);
      ctx.fillText(line, 256, y);
    });
  };
  draw(top, true);
  draw(bottom, false);
  return canvas.encode('png');
}
