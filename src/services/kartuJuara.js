/** Kartu peringkat !topglobal dengan beberapa tema (canvas). */
import { cardText, fitText, font, loadCanvas } from './canvas.js';
import { drawAvatar } from './welcomeCard.js';

const WIDTH = 1000;
const HEAD = 700;
const ROW = 78;

/** Angka acak yang selalu sama, supaya gambar latar tidak berubah-ubah. */
function seeded(seed) {
  let value = seed;
  return () => {
    value = (value * 16_807) % 2_147_483_647;
    return value / 2_147_483_647;
  };
}
const fade = (ctx, height, ...stops) => {
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  stops.forEach((color, index) => gradient.addColorStop(index / (stops.length - 1), color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, height);
};
const circle = (ctx, x, y, r, color) => {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
};
const rays = (ctx, x, y, color, count) => {
  ctx.fillStyle = color;
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, 1700, angle, angle + Math.PI / count / 1.6);
    ctx.fill();
  }
};

export const TEMA = {
  kota: {
    nama: 'Kota Malam', text: '#ffffff', muted: '#aeb6e6', accent: '#2fe0ea', shape: '#232a66', row: '#171d4ccc', podium: ['#2fe0ea', '#8c7bff', '#ff62b5'], onPodium: '#0d1135',
    draw(ctx, height) {
      fade(ctx, height, '#0c1038', '#27205f', '#4a2270');
      circle(ctx, 820, 130, 74, '#dfe8ff');
      const random = seeded(7);
      for (let x = 0; x < WIDTH;) {
        const width = 60 + random() * 90;
        const top = 300 + random() * 190;
        ctx.fillStyle = '#0e1238';
        ctx.fillRect(x, top, width, height - top);
        for (let wy = top + 18; wy < height; wy += 30) for (let wx = x + 12; wx < x + width - 14; wx += 22) if (random() > 0.66) { ctx.fillStyle = random() > 0.5 ? '#2fe0ea66' : '#ff62b566'; ctx.fillRect(wx, wy, 9, 13); }
        x += width + 6;
      }
    }
  },
  api: {
    nama: 'Api', text: '#fff6ea', muted: '#f3bd98', accent: '#ffb02e', shape: '#5a1c12', row: '#2b0c08cc', podium: ['#ffc23d', '#ff7a2f', '#e0402a'], onPodium: '#2b0c08',
    draw(ctx, height) {
      fade(ctx, height, '#2a0a0a', '#7a1d10', '#d2491a');
      const random = seeded(11);
      for (const [base, color] of [[470, '#a02c12'], [560, '#c9421a'], [650, '#ef6b22']]) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, height);
        ctx.lineTo(0, base);
        for (let x = 0; x < WIDTH; x += 100) {
          const peak = base - 60 - random() * 150;
          ctx.lineTo(x, base);
          ctx.quadraticCurveTo(x + 30, base - 20, x + 50, peak);
          ctx.quadraticCurveTo(x + 62, base - 30, x + 100, base);
        }
        ctx.lineTo(WIDTH, height);
        ctx.fill();
      }
      for (let i = 0; i < 60; i += 1) circle(ctx, random() * WIDTH, random() * 520, 1.5 + random() * 4, '#ffd27acc');
    }
  },
  hutan: {
    nama: 'Hutan', text: '#f2fff8', muted: '#a8dcc2', accent: '#3fe0a0', shape: '#0f4a36', row: '#06281dcc', podium: ['#3fe0a0', '#7ed957', '#2bb3a3'], onPodium: '#04241a',
    draw(ctx, height) {
      fade(ctx, height, '#063b2b', '#0b5c43', '#0a3b2c');
      circle(ctx, 190, 150, 66, '#eafbd0');
      const random = seeded(23);
      for (const [base, color, size] of [[430, '#0c6a4c', 130], [520, '#095240', 170], [620, '#063a2c', 220]]) {
        ctx.fillStyle = color;
        ctx.fillRect(0, base, WIDTH, height - base);
        for (let x = -40; x < WIDTH; x += size * 0.42) {
          const tall = size * (0.7 + random() * 0.6);
          for (let layer = 0; layer < 3; layer += 1) {
            const half = size * (0.16 + layer * 0.08);
            ctx.beginPath();
            ctx.moveTo(x, base - tall + layer * tall * 0.27);
            ctx.lineTo(x + half, base - tall + (layer + 1.5) * tall * 0.3);
            ctx.lineTo(x - half, base - tall + (layer + 1.5) * tall * 0.3);
            ctx.fill();
          }
        }
      }
    }
  },
  emas: {
    nama: 'Emas', text: '#fffaf0', muted: '#d8c594', accent: '#f4c84b', shape: '#3d3216', row: '#17130acc', podium: ['#f4c84b', '#d9dde3', '#d08a4e'], onPodium: '#1a150a',
    draw(ctx, height) {
      fade(ctx, height, '#1b160b', '#2b2310', '#14100a');
      rays(ctx, WIDTH / 2, 330, '#f4c84b1f', 26);
      const random = seeded(31);
      for (let i = 0; i < 70; i += 1) {
        const [x, y, r] = [random() * WIDTH, random() * height, 3 + random() * 9];
        ctx.fillStyle = ['#f4c84b99', '#fff0bd88', '#b9862c99'][i % 3];
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(random() * 3);
        ctx.fillRect(-r, -r / 3, r * 2, r / 1.5);
        ctx.restore();
      }
    }
  },
  komik: {
    nama: 'Komik', text: '#16123b', muted: '#56517c', accent: '#ff4a9e', shape: '#d9d4f7', row: '#ffffffee', podium: ['#ff4a9e', '#25d9e6', '#ffd23f'], onPodium: '#16123b',
    draw(ctx, height) {
      fade(ctx, height, '#ffffff', '#ffffff');
      rays(ctx, WIDTH / 2, 330, '#16123b12', 40);
      for (let y = 10; y < height; y += 22) for (let x = y % 44 ? 10 : 21; x < WIDTH; x += 22) {
        const size = Math.max(0, 7 - Math.min(y, height - y) / 34);
        if (size > 0.4) circle(ctx, x, y, size, '#16123b33');
      }
    }
  }
};
export const TEMA_BAWAAN = 'kota';

/**
 * @param {{tema: string, judul: string, ket: string, pemain: {nama: string, nilai: string, foto?: Buffer|null}[]}} data paling banyak 10 pemain
 * @returns {Promise<Buffer|null>} null bila canvas tidak terpasang
 */
export async function renderChampions({ tema, judul, ket, pemain }) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const theme = Object.hasOwn(TEMA, tema) ? TEMA[tema] : TEMA[TEMA_BAWAAN];
  const rest = pemain.slice(3, 10);
  const height = HEAD + (rest.length ? rest.length * ROW + 30 : 0);
  const canvas = lib.createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  theme.draw(ctx, height);
  ctx.textBaseline = 'alphabetic';
  const write = (value, x, y, size, family, color, maxWidth, align = 'left') => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(fitText(ctx, value, family, size, Math.min(size, 20), maxWidth), x, y);
  };
  write(cardText(judul, 'Peringkat'), WIDTH / 2, 84, 54, 'Card Bold', theme.text, 880, 'center');
  write(cardText(ket), WIDTH / 2, 126, 25, 'Card Medium', theme.muted, 880, 'center');

  // Urutan berdiri: juara 2, 1, 3.
  for (const [index, x, top] of [[1, 190, 480], [0, 500, 410], [2, 810, 530]]) {
    const player = pemain[index];
    if (!player) continue;
    const color = theme.podium[index];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x - 140, top, 280, HEAD - top, [22, 22, 0, 0]);
    ctx.fill();
    const radius = index ? 74 : 92;
    const photo = player.foto ? await lib.loadImage(player.foto).catch(() => null) : null;
    drawAvatar(ctx, photo, { ...theme, accent: color }, x, top - radius - 24, radius);
    ctx.textBaseline = 'alphabetic';
    write(String(index + 1), x, top + 84, 78, 'Card Bold', theme.onPodium, 200, 'center');
    write(cardText(player.nama, 'Pemain'), x, top + 126, 30, 'Card Bold', theme.onPodium, 250, 'center');
    write(player.nilai, x, top + 158, 23, 'Card Medium', theme.onPodium, 250, 'center');
  }
  rest.forEach((player, index) => {
    const y = HEAD + 15 + index * ROW;
    ctx.fillStyle = theme.row;
    ctx.beginPath();
    ctx.roundRect(40, y, WIDTH - 80, ROW - 12, 16);
    ctx.fill();
    write(String(index + 4), 92, y + 44, 30, 'Card Bold', theme.accent, 60, 'center');
    write(cardText(player.nama, 'Pemain'), 140, y + 43, 27, 'Card Bold', theme.text, 480);
    write(player.nilai, WIDTH - 70, y + 42, 24, 'Card Medium', theme.muted, 260, 'right');
  });
  return canvas.encode('jpeg', 90);
}

/** Contoh kartu untuk pratinjau tema di web. */
export const sampleChampions = (tema) =>
  renderChampions({ tema, judul: 'Top Global', ket: `Tema ${TEMA[tema]?.nama || ''}`, pemain: ['Budi', 'Ani', 'Rizky', 'Dewi', 'Putra'].map((nama, index) => ({ nama, nilai: `Level ${48 - index * 7}` })) });
