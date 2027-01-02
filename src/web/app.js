/* global document, window, location */
/** Kerangka web: bagian utama di kepala (di bawah layar pada HP), halaman di dalamnya sebagai baris kedua. */
import { $, INFO, api, el, gambarSvg, pasangKeluar, teks } from './alat.js';
import { aturEfek, bukaHalaman, efekHidup, geserPenanda } from './gerak.js';
import { S, aturKeluar, aturTerima, hitung, isi, keluar, pasangBukti, segarkan, terima } from './inti.js';
import { formOtp, halamanDepan, halamanMasuk } from './landing.js';
import { lonceng, segarkanLonceng } from './lonceng.js';
import { sapa, sapaSekali, titipSapa } from './maskot.js';
import { admin } from './halaman/admin.js';
import { gambar, larangan, pengaturan, perintah, reaksi, sewa, siaran } from './halaman/bot.js';
import { grup } from './halaman/grup.js';
import { api as halamanApi, daftarBot, paket, tagihan, tambahan } from './halaman/layanan.js';
import { beranda, buat, hubungkanNomor, kendali, profil } from './halaman/utama.js';

/** [judul, ikon, halaman [id, judul, fungsi], khusus admin]. Halaman pertama dibuka saat bagiannya ditekan. */
const BAGIAN = [
  ['Beranda', 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', [['beranda', 'Beranda', beranda]]],
  ['Bot', 'M5 8h14v11H5zM12 8V4M9 13h.01M15 13h.01', [['kendali', 'Kendali', kendali], ['perintah', 'Perintah', perintah], ['gambar', 'Gambar menu', gambar], ['pengaturan', 'Pengaturan', pengaturan], ['larangan', 'Larangan', larangan], ['buat', 'Buat bot', buat]]],
  ['Grup', 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5', [['grup', 'Penjaga grup', grup], ['siaran', 'Siaran status', siaran], ['sewa', 'Sewa grup', sewa], ['reaksi', 'Reaksi saluran', reaksi]]],
  ['Toko', 'M3 7h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM15 7v12', [['paket', 'Paket', paket], ['tambahan', 'Tambahan', tambahan], ['tagihan', 'Tagihan', tagihan]]],
  ['Akun', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c0-4 4-6 8-6s8 2 8 6', [['profil', 'Profil', profil], ['daftar', 'Semua bot', daftarBot], ['api', 'API', halamanApi]]],
  ['Admin', 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM9 12l2 2 4-4', [['admin', 'Panel Admin', admin]], true]
];
const HALAMAN = new Map(BAGIAN.flatMap(([, , daftar]) => daftar.map(([id, judul, fungsi]) => [id, { judul, fungsi }])));
// Alamat dari versi web sebelumnya.
const PINDAH = {
  dashboard: 'beranda', bot: 'kendali', terminal: 'kendali', image: 'gambar', commands: 'perintah', users: 'larangan', settings: 'pengaturan', broadcast: 'siaran', reaction: 'reaksi',
  addon: 'tambahan', store: 'tambahan', invoice: 'tagihan', 'list-bot': 'daftar', docs: 'api', changelog: 'beranda', baru: 'beranda', akun: 'profil', musik: 'beranda'
};
/** Kalimat maskot saat sebuah halaman dibuka pertama kali dalam satu kunjungan. */
const SAPAAN = {
  kendali: 'Mau diapakan botnya?', perintah: 'Cari perintah apa?', gambar: 'Pasang gambar yang keren!', pengaturan: 'Atur sesukamu!', larangan: 'Siapa yang nakal?', buat: 'Ayo buat botmu!',
  grup: 'Aku yang jaga grupmu!', siaran: 'Mau siaran apa hari ini?', sewa: 'Catat masa sewanya!', reaksi: 'Kasih reaksi dulu!', paket: 'Pilih paketmu!', tambahan: 'Buka toko, yuk!', tagihan: 'Cek tagihanmu di sini!',
  profil: 'Lengkapi datamu, ya!', daftar: 'Ini teman-temanku!', api: 'Buat yang suka ngoding!', admin: 'Siap, bos!'
};
/** Bagian halaman depan yang punya alamat sendiri. */
const DEPAN = [['fitur', 'Perintah'], ['harga', 'Harga'], ['tanya', 'Tanya jawab']];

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

function kerangka(nama, depan) {
  const { data } = S;
  const lama = document.querySelector('#menu [aria-current]')?.getBoundingClientRect().left ?? null;
  document.body.classList.toggle('dalam', Boolean(data));
  document.body.classList.toggle('depan', depan);
  const merek = el('a', { className: 'merek', href: '#/', textContent: INFO.brand });
  const tandai = (link, aktif, jenis) => { if (aktif) link.setAttribute('aria-current', jenis); return link; };
  const bagianIni = data && BAGIAN.find(([, , daftar]) => daftar.some(([id]) => id === nama));
  if (data) {
    const menu = el('nav', { id: 'menu', 'aria-label': 'Menu utama' }, BAGIAN.filter(([, , , khusus]) => !khusus || data.admin).map((bagian) =>
      tandai(el('a', { href: `#/${bagian[2][0][0]}` }, gambarSvg(bagian[1]), bagian[0]), bagian === bagianIni, bagian[2][0][0] === nama ? 'page' : 'true')));
    $('atas').replaceChildren(merek, menu, lonceng(), tombolTema());
    segarkanLonceng();
    geserPenanda(menu.querySelector('[aria-current]'), lama);
  } else {
    $('atas').replaceChildren(merek, ...(depan ? DEPAN.map(([id, judul]) => el('a', { className: 'tautan', href: `#/${id}`, textContent: judul })) : []), tombolTema(), nama === 'masuk' ? '' : el('a', { className: 'tombol', href: '#/masuk', textContent: 'Masuk' }));
  }
  const halamanIni = bagianIni?.[2] || [];
  $('sub').hidden = halamanIni.length < 2;
  $('sub').replaceChildren(...halamanIni.map(([id, judul]) => tandai(teks('a', judul), id === nama, 'page')).map((link, index) => Object.assign(link, { href: `#/${halamanIni[index][0]}` })));
  const aktif = $('sub').querySelector('[aria-current]');
  if (aktif) $('sub').scrollLeft = aktif.offsetLeft - ($('sub').clientWidth - aktif.offsetWidth) / 2;
}

let urutan = 0;
function buka() {
  const [mentah, alasan = ''] = location.hash.replace(/^#\/?/, '').split('/');
  const nama = Object.hasOwn(PINDAH, mentah) ? PINDAH[mentah] : mentah;
  const { data } = S;
  S.perbarui = null;
  $('dialog').close();
  const dikenal = HALAMAN.has(nama);
  if (dikenal && !data) return location.replace('#/masuk');
  if (nama === 'masuk' && data && ['', 'daftar', 'sandi', 'lupa', 'kode'].includes(alasan)) return location.replace('#/beranda');
  const depan = !dikenal && nama !== 'masuk';
  kerangka(nama, depan);
  document.title = dikenal ? `${HALAMAN.get(nama).judul} - ${INFO.brand}` : INFO.brand;
  if (depan) isi(halamanDepan(Boolean(data)));
  else if (nama === 'masuk') isi(halamanMasuk((baru) => { terima(baru); if (baru.akun.nama && baru.sudahAda !== false) titipSapa(`Selamat datang, ${baru.akun.nama.split(' ')[0]}!`); location.hash = S.draf.nama ? '#/buat' : '#/beranda'; }, alasan));
  else if (!data.nomor && nama !== 'admin') hubungkanNomor(formOtp);
  else void HALAMAN.get(nama).fungsi();
  if (dikenal) sapaSekali(nama, nama === 'beranda' ? 'Selamat datang!' : SAPAAN[nama]);
  // Halaman masuk dari arah letaknya di menu.
  const urutanBaru = [...HALAMAN.keys()].indexOf(nama);
  bukaHalaman($('isi'), urutanBaru < urutan ? -1 : 1);
  urutan = urutanBaru;
  if (depan && DEPAN.some(([id]) => id === nama)) $(nama).scrollIntoView();
  else window.scrollTo(0, 0);
}

const keMasuk = () => {
  if (!['', 'masuk', ...DEPAN.map(([id]) => id)].includes(location.hash.replace(/^#\/?/, '').split('/')[0])) location.hash = '#/masuk';
  else buka();
};
aturKeluar(keMasuk);
aturTerima(segarkanLonceng);
pasangKeluar(() => { if (S.data) keluar(); });
pasangBukti();
$('tombol-efek').onclick = () => {
  aturEfek(!efekHidup());
  sapa(efekHidup() ? 'Nah, begini dong!' : 'Oke, aku diam.');
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.data) void segarkan(); });
window.addEventListener('hashchange', buka);
setInterval(hitung, 1000);
try {
  terima(await api('bot'));
} catch {
  // Belum masuk.
}
buka();
