/* global document, window, location */
/** Kerangka panel: menu samping, bilah atas, dan perpindahan halaman. */
import { $, INFO, api, el, gambarSvg, jalankan, pasangKeluar, teks, tombol } from './alat.js';
import { denganTransisi, hidupkanDalam, hidupkanDepan } from './gerak.js';
import { S, aturKeluar, hitung, isi, keluar, pasangBukti, segarkan, terima } from './inti.js';
import { formOtp, halamanDepan, halamanMasuk } from './landing.js';
import { admin } from './halaman/admin.js';
import { commands, gambar, reaksi, settings, sewa, siaran, users } from './halaman/bot.js';
import { grup } from './halaman/grup.js';
import { addon, changelog, docs, invoice, listBot, musik, paket, store } from './halaman/layanan.js';
import { buat, dashboard, hubungkanNomor, profil, terminal } from './halaman/utama.js';

/** [id, judul, fungsi, ikon, catatan] */
const MENU = [
  ['Utama', [
    ['dashboard', 'Dashboard', dashboard, 'M4 4h7v7H4zM13 4h7v4h-7zM13 11h7v9h-7zM4 14h7v6H4z'],
    ['profil', 'Profil', profil, 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-4 4-6 8-6s8 2 8 6'],
    ['terminal', 'Terminal', terminal, 'M3 5h18v14H3zM7 9l3 3-3 3M13 15h4'],
    ['buat', 'Buat Bot', buat, 'M12 5v14M5 12h14'],
    ['image', 'Image Bot', gambar, 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01'],
    ['commands', 'Commands', commands, 'M5 6h14M5 12h14M5 18h9'],
    ['users', 'Users', users, 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 0 1 0 6M18 14c2 1 3 2 3 5'],
    ['grup', 'Grup & Chat', grup, 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5'],
    ['sewa', 'Sewa Group', sewa, 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2'],
    ['broadcast', 'Broadcast Status', siaran, 'M4 10v4h4l6 4V6L8 10zM17 9c1 2 1 4 0 6M20 7c2 3 2 7 0 10'],
    ['settings', 'Settings', settings, 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4'],
    ['musik', 'Music & Canvas', musik, 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', 'Segera'],
    ['changelog', 'Changelog', changelog, 'M6 3h9l4 4v14H6zM9 12h7M9 16h7']
  ]],
  ['Layanan', [
    ['list-bot', 'List Bot', listBot, 'M5 8h14v11H5zM12 8V4M9 13h.01M15 13h.01'],
    ['paket', 'Beli Paket', paket, 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8'],
    ['addon', 'Add On', addon, 'M5 5h6v6H5zM13 13h6v6h-6zM16 5v6M13 8h6M5 16h6'],
    ['invoice', 'Invoice', invoice, 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'],
    ['store', 'Store Menu', store, 'M4 9l2-5h12l2 5M5 9v11h14V9M4 9h16M10 20v-6h4v6', 'Segera'],
    ['docs', 'Dokumentasi API', docs, 'M8 7l-5 5 5 5M16 7l5 5-5 5M13 5l-2 14']
  ]],
  ['Reaction Console', [['reaction', 'Kirim Reaction', reaksi, 'M12 20S4 15 4 9a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z']]],
  ['Pengelola', [['admin', 'Panel Admin', admin, 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM9 12l2 2 4-4']], true]
];
const HALAMAN = new Map(MENU.flatMap(([, daftar]) => daftar.map(([id, judul, fungsi]) => [id, { judul, fungsi }])));
// Alamat dari versi web sebelumnya.
const PINDAH = { beranda: 'dashboard', bot: 'terminal', tagihan: 'invoice', perintah: 'commands', akun: 'profil' };
let baruTimer = 0;

function tombolTema() {
  const gelap = () => document.documentElement.dataset.tema === 'gelap';
  const isiIkon = () => gambarSvg(gelap() ? 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M19 5l-1 1M6 18l-1 1' : 'M20 14A8 8 0 1 1 10 4a7 7 0 0 0 10 10z');
  const button = el('button', { type: 'button', className: 'polos ikon', title: 'Ganti mode terang atau gelap', 'aria-label': 'Ganti mode terang atau gelap', onclick: () => {
    const tema = gelap() ? 'terang' : 'gelap';
    document.documentElement.dataset.tema = tema;
    localStorage.setItem('tema', tema);
    button.replaceChildren(isiIkon());
  } }, isiIkon());
  return button;
}
const tutupMenu = () => { document.body.classList.remove('menu-buka'); $('tirai').hidden = true; };

function kerangka(nama) {
  const { data } = S;
  document.body.classList.toggle('dalam', Boolean(data));
  const logout = (button) => jalankan(button, async () => { await api('keluar', {}); keluar(); });
  const merek = () => el('a', { className: 'merek', href: '#/', textContent: INFO.brand });
  const bukaMenu = el('button', { type: 'button', id: 'buka-menu', className: 'polos ikon', 'aria-label': 'Buka menu', onclick: () => { document.body.classList.add('menu-buka'); $('tirai').hidden = false; $('sisi').querySelector('a').focus(); } }, gambarSvg('M4 7h16M4 12h16M4 17h16'));
  $('atas').replaceChildren(...(data
    ? [bukaMenu, teks('span', HALAMAN.get(nama)?.judul || INFO.brand, 'judul-atas'), tombolTema(), tombol('Logout', logout)]
    : [merek(), tombolTema(), el('a', { className: 'tombol', id: 'masuk-atas', href: '#/masuk', textContent: 'Masuk' })]));
  if (!data) return $('sisi').replaceChildren();
  const gulir = $('sisi').querySelector('nav')?.scrollTop || 0;
  const nav = el('nav', {}, MENU.filter(([, , khusus]) => !khusus || data.admin).map(([kelompok, daftar]) => [teks('div', kelompok, 'kelompok'), ...daftar.map(([id, judul, , ikon, ket]) => {
    const link = el('a', { href: `#/${id}` }, gambarSvg(ikon), judul, ket && teks('span', ket, 'segera'));
    if (id === nama) link.setAttribute('aria-current', 'page');
    return link;
  })]).flat());
  $('sisi').replaceChildren(merek(), nav, el('div', { className: 'bawah' }, teks('small', data.akun.username || data.akun.email || data.nomor), tombol('Logout', logout)));
  nav.scrollTop = gulir;
}

const buka = () => denganTransisi(gantiHalaman);

function gantiHalaman() {
  const [mentah, alasan = ''] = location.hash.replace(/^#\/?/, '').split('/');
  const nama = Object.hasOwn(PINDAH, mentah) ? PINDAH[mentah] : mentah;
  const { data } = S;
  S.perbarui = null;
  tutupMenu();
  $('dialog').close();
  kerangka(nama);
  document.title = HALAMAN.has(nama) && data ? `${HALAMAN.get(nama).judul} - ${INFO.brand}` : INFO.brand;
  const dalam = Boolean(data && HALAMAN.has(nama));
  if (dalam && !data.nomor && nama !== 'admin') hubungkanNomor(formOtp);
  else if (dalam) void HALAMAN.get(nama).fungsi();
  else if (HALAMAN.has(nama)) return location.replace('#/masuk');
  else if (nama === 'masuk') {
    if (data && !alasan) return location.replace('#/dashboard');
    isi(halamanMasuk((baru) => { terima(baru); location.hash = '#/dashboard'; }, alasan));
  } else {
    isi(halamanDepan(Boolean(data)));
    hidupkanDepan($('isi'));
  }
  // Animasi masuk hanya saat halaman dibuka, bukan setiap data diperbarui.
  $('isi').classList.add('baru');
  clearTimeout(baruTimer);
  baruTimer = setTimeout(() => $('isi').classList.remove('baru'), 1200);
  if (dalam) hidupkanDalam($('isi'));
  if (nama === 'fitur') $('fitur').scrollIntoView();
  else window.scrollTo(0, 0);
}

const keMasuk = () => {
  if (!['', 'masuk', 'fitur'].includes(location.hash.replace(/^#\/?/, '').split('/')[0])) location.hash = '#/masuk';
  else buka();
};
aturKeluar(keMasuk);
pasangKeluar(() => { if (S.data) keluar(); });
pasangBukti();
$('tirai').onclick = tutupMenu;
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') tutupMenu(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.data) void segarkan(); });
window.addEventListener('hashchange', buka);
setInterval(hitung, 1000);
try {
  terima(await api('bot'));
} catch {
  // Belum masuk.
}
buka();
