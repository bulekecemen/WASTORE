/* global document, DOMParser */
/** Maskot yang naik dari bawah layar dan mengucapkan satu kalimat. Hiasan: tidak menghalangi klik dan tidak dibaca pembaca layar. */
import { el, teks } from './alat.js';

const LAMA_MS = 3600;
const GAMBAR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="22 -4 124 150">
<defs><pattern id="mk-kotak" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><rect class="mk-sarung" width="12" height="12"/><path class="mk-garis" d="M0 3h12M3 0v12"/></pattern></defs>
<g class="mk-badan">
<path class="mk-tebal" d="M58 96L44 118"/><circle class="mk-putih" cx="42" cy="122" r="7.500"/>
<rect class="mk-jaket" x="54" y="78" width="48" height="72" rx="16"/><path class="mk-resleting" d="M84 92v58"/>
<path fill="url(#mk-kotak)" d="M50 90q-2-9 8-11l42 2q6 8-2 15L60 106q-8-4-10-16z"/>
<g class="mk-lambai"><path class="mk-tebal" d="M98 96l20-20"/><circle class="mk-putih" cx="122" cy="71" r="8.500"/></g>
<path class="mk-putih" d="M58 18h48q20 0 20 20v16q0 20-20 20H68L52 86q3-8 1-13-15-4-15-19V38q0-20 20-20z"/>
<rect class="mk-layar" x="52" y="31" width="62" height="30" rx="13"/>
<g class="mk-mata"><rect x="69" y="39" width="8" height="14" rx="4"/><rect x="91" y="39" width="8" height="14" rx="4"/></g>
<path class="mk-peci" d="M58 21L62 3q20-5 40 0l5 18q-25-6-49 0z"/>
</g></svg>`;

let node = null;
let pergi = 0;
let titipan = '';

/** Kalimat ini dipakai menggantikan sapaan berikutnya, misalnya salam setelah keluar. */
export const titipSapa = (kalimat) => { titipan = kalimat; };

/** Munculkan maskot dengan satu kalimat. Bila sudah di atas, ia melompat dan kalimatnya berganti. */
export function sapa(kalimat) {
  const isi = titipan || kalimat;
  titipan = '';
  if (!isi) return;
  clearTimeout(pergi);
  if (!node?.isConnected) {
    const svg = document.importNode(new DOMParser().parseFromString(GAMBAR, 'image/svg+xml').documentElement, true);
    node = el('div', { className: 'maskot', 'aria-hidden': 'true' }, teks('span', '', 'ucapan'), svg);
    document.body.append(node);
  } else {
    node.classList.remove('turun', 'lompat');
    void node.offsetWidth;
    node.classList.add('lompat');
  }
  node.querySelector('.ucapan').textContent = isi;
  pergi = setTimeout(turun, LAMA_MS);
}
function turun() {
  const ini = node;
  clearTimeout(pergi);
  ini?.classList.add('turun');
  pergi = setTimeout(() => ini?.remove(), document.documentElement.dataset.efek === 'hidup' ? 340 : 0);
}
// Mengetuk kolom isian berarti pengguna sedang bekerja, jadi maskot menyingkir.
document.addEventListener('pointerdown', (event) => { if (node?.isConnected && event.target.closest?.('input, textarea, select')) turun(); });

/** Sapaan halaman hanya sekali per kunjungan supaya tidak mengganggu yang sedang bekerja. */
export function sapaSekali(kunci, kalimat) {
  if (titipan) return sapa(kalimat);
  if (!kalimat || sessionStorage.getItem(`sapa-${kunci}`)) return;
  sessionStorage.setItem(`sapa-${kunci}`, '1');
  sapa(kalimat);
}
