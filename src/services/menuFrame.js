/** Bingkai teks yang sama untuk semua menu, mengikuti gaya menu utama. */
import { footerText } from '../helpers.js';

const spaced = (text) => [...String(text).toUpperCase()].join(' ').replace(/ {3}/g, '  ');

/**
 * @param {string} title judul, boleh diawali emoji
 * @param {{title?: string, lines: string[]}[]} blocks isi; `title` tampil sebagai sub judul 乂
 */
export function menuFrame(title, blocks) {
  const out = [`*╭─〔 ${String(title).toUpperCase()} 〕*`, '┃'];
  for (const block of blocks) {
    if (!block?.lines?.length) continue;
    if (block.title) out.push(`┃ *╭─ 乂 ${spaced(block.title)}*`);
    out.push(...block.lines.map((line) => (line ? `┃ ${line}` : '┃')), '┃');
  }
  out.push(footerText());
  return out.join('\n');
}

/** Kirim teks menu bersama gambarnya; tanpa gambar, kirim teks saja. */
export function sendMenuCard(ctx, text, image) {
  return image && typeof ctx.sendImage === 'function' ? ctx.sendImage(image, text) : ctx.sendText(text);
}
