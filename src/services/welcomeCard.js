/**
 * Kartu welcome/goodbye bergambar memakai @napi-rs/canvas (paket opsional).
 * Bila paket tidak terpasang atau gambar gagal dibuat, hasilnya null dan
 * pemanggil cukup mengirim teks biasa.
 */
import { cardText, fitText, font, loadCanvas } from './canvas.js';

export { cardText };

const WIDTH = 1000;
const HEIGHT = 500;
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

const THEMES = {
  welcome: { title: 'Selamat datang', background: '#14122b', shape: '#252150', accent: '#45dcc0', muted: '#b3b0d6' },
  goodbye: { title: 'Sampai jumpa', background: '#14122b', shape: '#2f1d4a', accent: '#cf86e0', muted: '#b9add0' }
};

export async function fetchAvatar(sock, jids) {
  if (typeof sock?.profilePictureUrl !== 'function') return null;
  for (const jid of jids) {
    try {
      const url = await sock.profilePictureUrl(jid, 'image', 8000);
      if (!url) continue;
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok || Number(response.headers.get('content-length')) > MAX_AVATAR_BYTES) continue;
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length && buffer.length <= MAX_AVATAR_BYTES) return buffer;
    } catch {
      // Foto profil disembunyikan atau gagal diunduh: pakai siluet.
    }
  }
  return null;
}

export function drawAvatar(ctx, image, theme, x, y, radius) {
  ctx.fillStyle = theme.accent;
  ctx.beginPath();
  ctx.arc(x, y, radius + 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = theme.shape;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  if (image) {
    const side = Math.min(image.width, image.height);
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, x - radius, y - radius, radius * 2, radius * 2);
  } else {
    ctx.fillStyle = theme.muted;
    ctx.beginPath();
    ctx.arc(x, y - radius * 0.2, radius * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y + radius * 0.98, radius * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Buat kartu JPEG dari data yang sudah siap. Mengembalikan null bila canvas tidak tersedia. */
export async function renderWelcomeCard({ kind = 'welcome', name = '', group = '', memberCount = 0, avatar = null } = {}) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const theme = THEMES[kind] || THEMES.welcome;
  const canvas = lib.createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  const image = avatar ? await lib.loadImage(avatar).catch(() => null) : null;

  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = theme.shape;
  ctx.beginPath();
  ctx.arc(150, HEIGHT / 2, 250, 0, Math.PI * 2);
  ctx.fill();
  drawAvatar(ctx, image, theme, 215, HEIGHT / 2, 140);

  const left = 430;
  const maxWidth = WIDTH - left - 50;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = theme.accent;
  ctx.font = font(34, 'Card Medium');
  ctx.fillText(theme.title, left, 172);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fitText(ctx, cardText(name, 'Member'), 'Card Bold', 60, 34, maxWidth), left, 244);
  ctx.fillStyle = theme.muted;
  ctx.fillText(fitText(ctx, `${kind === 'goodbye' ? 'dari' : 'di'} ${cardText(group, 'grup ini')}`, 'Card Medium', 34, 24, maxWidth), left, 300);
  if (memberCount > 0) {
    ctx.fillStyle = '#ffffff';
    ctx.font = font(26, 'Card Medium');
    ctx.fillText(kind === 'goodbye' ? `Sisa ${memberCount} member` : `Member ke-${memberCount}`, left, 352);
  }
  return canvas.encode('jpeg', 90);
}

/** Ambil foto profil lalu buat kartu. Tidak pernah melempar error. */
export async function createWelcomeCard({ sock, jids = [], logger, ...data }) {
  try {
    if (!(await loadCanvas())) return null;
    const avatar = await fetchAvatar(sock, [...new Set(jids.filter(Boolean))]);
    return await renderWelcomeCard({ ...data, avatar });
  } catch (error) {
    logger?.warn?.({ error: error.message }, 'Kartu welcome gagal dibuat, kirim teks saja');
    return null;
  }
}
