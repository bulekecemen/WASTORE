/* global document, window */
/** Lonceng notifikasi di kanan atas: fitur baru, maintenance, dan pengumuman owner. */
import { $, el, gambarSvg, pesan, teks, waktu } from './alat.js';
import { S } from './inti.js';

const KUNCI = 'kabar';
const JENIS = { fitur: ['Fitur baru', 'nyala'], maintenance: ['Maintenance', 'perlu'], pengumuman: ['Pengumuman', ''] };
const dibaca = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(KUNCI)) || []);
  } catch {
    return new Set();
  }
};
const kabar = () => S.data?.kabar || [];
const belum = () => { const sudah = dibaca(); return kabar().filter((item) => !sudah.has(item.id)); };
let baruSaja = new Set();
let tampil = null;

export function tutupLonceng() {
  $('kabar')?.remove();
  $('lonceng')?.setAttribute('aria-expanded', 'false');
}

function daftar() {
  return kabar().length
    ? el('ul', { className: 'daftar' }, kabar().map((item) => el('li', { className: `rapat${baruSaja.has(item.id) ? ' baru-saja' : ''}` }, teks('span', JENIS[item.jenis][0], `tanda ${JENIS[item.jenis][1]}`), teks('b', item.judul), teks('p', item.isi), item.at > 0 && teks('small', waktu(item.at, false)))))
    : teks('p', 'Belum ada kabar. Fitur baru dan maintenance akan muncul di sini.');
}

function buka() {
  baruSaja = new Set(belum().map((item) => item.id));
  // Kabar yang sudah tidak ada ikut dibuang dari catatan.
  localStorage.setItem(KUNCI, JSON.stringify(kabar().map((item) => item.id)));
  const kotak = el('section', { id: 'kabar', role: 'dialog', 'aria-label': 'Notifikasi', tabIndex: -1 }, teks('h2', 'Notifikasi'), daftar());
  $('atas').append(kotak);
  $('lonceng').setAttribute('aria-expanded', 'true');
  kotak.focus({ preventScroll: true });
  segarkanLonceng();
}

/** Tombol lonceng untuk kepala halaman. */
export function lonceng() {
  const button = el('button', { type: 'button', id: 'lonceng', className: 'polos ikon', 'aria-expanded': 'false', 'aria-haspopup': 'dialog', onclick: () => ($('kabar') ? tutupLonceng() : buka()) },
    gambarSvg('M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4'), el('span', { className: 'hitungan', 'aria-hidden': 'true' }));
  return button;
}

export function segarkanLonceng() {
  const button = $('lonceng');
  if (!button) return;
  const jumlah = belum().length;
  const angka = button.querySelector('.hitungan');
  angka.textContent = jumlah > 9 ? '9+' : jumlah;
  angka.hidden = !jumlah;
  button.classList.toggle('berbunyi', jumlah > 0);
  button.setAttribute('aria-label', jumlah ? `Notifikasi, ${jumlah} belum dibaca` : 'Notifikasi');
  // Beri tahu langsung bila maintenance mulai saat web sedang dibuka.
  const kini = new Set(kabar().filter((item) => item.jenis === 'maintenance').map((item) => item.id));
  const mulai = tampil && kabar().find((item) => item.jenis === 'maintenance' && !tampil.has(item.id));
  tampil = kini;
  if (mulai) pesan(mulai.judul, true);
}

document.addEventListener('pointerdown', (event) => { if ($('kabar') && !event.target.closest('#kabar, #lonceng')) tutupLonceng(); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && $('kabar')) { tutupLonceng(); $('lonceng').focus(); } });
window.addEventListener('hashchange', tutupLonceng);
