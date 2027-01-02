/* global document, matchMedia */
/** Gerak kecil yang dipicu kejadian. Semuanya hiasan. */
import { el, teks } from './alat.js';

/** Cap besar di tengah layar, dipakai saat bot berhasil menyala. */
export function cap(tulisan) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const lapis = el('div', { className: 'cap', 'aria-hidden': 'true' }, teks('b', tulisan));
  document.body.append(lapis);
  setTimeout(() => lapis.remove(), 1900);
}
