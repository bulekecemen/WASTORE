/**
 * Pemuat @napi-rs/canvas (paket opsional) dan pembantu teks untuk gambar bot.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FONT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts');
let canvasPromise;

/** Modul canvas dengan font bot, atau null bila paket tidak terpasang. */
export function loadCanvas() {
  canvasPromise ??= import('@napi-rs/canvas').then(
    (canvas) => {
      // Font dibawa sendiri karena Termux dan VPS minimal sering tidak punya font.
      for (const [weight, family] of [[500, 'Card Medium'], [700, 'Card Bold']]) {
        for (const subset of ['latin', 'latin-ext']) {
          canvas.GlobalFonts.registerFromPath(path.join(FONT_DIR, `poppins-${subset}-${weight}-normal.woff2`), subset === 'latin' ? family : `${family} Ext`);
        }
      }
      return canvas;
    },
    () => null
  );
  return canvasPromise;
}

export const font = (size, family) => `${size}px "${family}", "${family} Ext"`;

/** Huruf hias dijadikan huruf biasa; emoji dan aksara yang tidak ada di font dibuang. */
export function cardText(value, fallback = '') {
  const text = String(value || '')
    .normalize('NFKC')
    .replace(/[^\u0020-\u007e\u00a0-\u024f\u2010-\u2026]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : fallback;
}

// Perkecil huruf sampai muat, lalu potong dengan elipsis.
export function fitText(ctx, text, family, size, minSize, maxWidth) {
  let current = size;
  ctx.font = font(current, family);
  while (current > minSize && ctx.measureText(text).width > maxWidth) {
    current -= 2;
    ctx.font = font(current, family);
  }
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1).trimEnd();
  return `${cut}…`;
}
