/** Kartu profil pemain: foto, level, exp, koin, dan energi (canvas). */
import { cardText, fitText, font, loadCanvas } from './canvas.js';
import { drawAvatar } from './welcomeCard.js';

const WIDTH = 1000;
const HEIGHT = 480;
const THEME = { background: '#0d1424', shape: '#1b2640', accent: '#45dcc0', muted: '#9aa7c2' };

/** @param {{name: string, level: number, progress: number, expText: string, stats: [string, string][], avatar: Buffer|null}} data */
export async function renderProfileCard({ name, level, progress, expText, stats, avatar }) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const canvas = lib.createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const image = avatar ? await lib.loadImage(avatar).catch(() => null) : null;
  ctx.fillStyle = THEME.background;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawAvatar(ctx, image, THEME, 165, 165, 105);

  const left = 320;
  const width = WIDTH - left - 50;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fitText(ctx, cardText(name, 'Member'), 'Card Bold', 52, 30, width), left, 112);
  ctx.fillStyle = THEME.accent;
  ctx.font = font(32, 'Card Medium');
  ctx.fillText(`Level ${level}`, left, 164);
  ctx.fillStyle = THEME.shape;
  ctx.beginPath();
  ctx.roundRect(left, 194, width, 24, 12);
  ctx.fill();
  const filled = width * Math.min(1, Math.max(0, progress));
  if (filled > 24) {
    ctx.fillStyle = THEME.accent;
    ctx.beginPath();
    ctx.roundRect(left, 194, filled, 24, 12);
    ctx.fill();
  }
  ctx.fillStyle = THEME.muted;
  ctx.font = font(24, 'Card Medium');
  ctx.fillText(expText, left, 254);

  const gap = 20;
  const box = (WIDTH - 100 - gap * (stats.length - 1)) / stats.length;
  stats.forEach(([label, value], i) => {
    const x = 50 + i * (box + gap);
    ctx.fillStyle = THEME.shape;
    ctx.beginPath();
    ctx.roundRect(x, 320, box, 112, 18);
    ctx.fill();
    ctx.fillStyle = THEME.muted;
    ctx.font = font(24, 'Card Medium');
    ctx.fillText(label, x + 22, 360);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(fitText(ctx, value, 'Card Bold', 34, 18, box - 44), x + 22, 408);
  });
  return canvas.encode('jpeg', 90);
}
