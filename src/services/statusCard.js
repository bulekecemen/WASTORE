/** Kartu status bot (!ping) memakai canvas. Hasilnya null bila canvas tidak tersedia. */
import { cardText, fitText, font, loadCanvas } from './canvas.js';

const WIDTH = 1000;
const HEIGHT = 720;
const PAD = 60;
const COLORS = { background: '#14122b', panel: '#211d47', track: '#38336b', text: '#ffffff', muted: '#b3b0d6', accent: '#45dcc0', warn: '#f5b84b', danger: '#f2727f' };

const usageColor = (percent) => (percent >= 90 ? COLORS.danger : percent >= 75 ? COLORS.warn : COLORS.accent);

/**
 * @param {{botName: string, speed: number, botUptime: string, serverUptime: string,
 *   usage: {label: string, percent: number|null, detail: string}[], system: string}} data
 *   `percent` null berarti sistem tidak mengizinkan pembacaan (mis. CPU di Android).
 */
export async function renderStatusCard({ botName, speed, botUptime, serverUptime, usage, system }) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const canvas = lib.createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const inner = WIDTH - PAD * 2;
  const box = (x, y, width, height, radius, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fill();
  };
  const text = (value, x, y, size, family, color, { align = 'left', maxWidth = inner } = {}) => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(fitText(ctx, String(value), family, size, Math.min(size, 20), maxWidth), x, y);
  };

  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  text(cardText(botName, 'Bot'), PAD, 108, 52, 'Card Bold', COLORS.text, { maxWidth: inner - 220 });
  box(WIDTH - PAD - 170, 62, 170, 58, 29, COLORS.accent);
  text('Online', WIDTH - PAD - 85, 101, 28, 'Card Bold', COLORS.background, { align: 'center' });

  // Kecepatan dan lama aktif.
  const gap = 20;
  const width = (inner - gap * 2) / 3;
  const stats = [['Respons', `${Math.round(speed)} ms`], ['Bot aktif', botUptime], ['Server aktif', serverUptime]];
  stats.forEach(([label, value], index) => {
    const x = PAD + index * (width + gap);
    box(x, 160, width, 140, 18, COLORS.panel);
    text(label, x + 26, 210, 24, 'Card Medium', COLORS.muted, { maxWidth: width - 52 });
    text(value, x + 26, 262, 31, 'Card Bold', COLORS.text, { maxWidth: width - 52 });
  });

  usage.forEach(({ label, percent, detail }, index) => {
    const y = 372 + index * 92;
    const known = Number.isFinite(percent);
    text(label, PAD, y, 28, 'Card Bold', COLORS.text, { maxWidth: 260 });
    text(known ? `${detail ? `${detail}, ` : ''}${Math.round(percent)}%` : 'Tidak terbaca', WIDTH - PAD, y, 26, 'Card Medium', COLORS.muted, { align: 'right', maxWidth: 580 });
    box(PAD, y + 18, inner, 18, 9, COLORS.track);
    if (known) box(PAD, y + 18, Math.max(18, (inner * Math.min(100, Math.max(0, percent))) / 100), 18, 9, usageColor(percent));
  });

  text(cardText(system), PAD, HEIGHT - 46, 24, 'Card Medium', COLORS.muted);
  return canvas.encode('png');
}
