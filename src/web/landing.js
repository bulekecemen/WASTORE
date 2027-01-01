/* global document */
/** Halaman depan dan halaman masuk. */
import { $, INFO, api, contohMenu, el, isian, jalankan, panel, teks } from './alat.js';

const TANYA = [
  ['Apakah nomor utama saya aman dipakai?', 'Sebaiknya pakai nomor cadangan. Bot tertaut seperti WhatsApp Web, jadi server bisa membaca dan mengirim pesan dari nomor itu. WhatsApp juga bisa memblokir nomor yang dipakai sebagai bot.'],
  ['Apakah HP harus selalu menyala?', 'Tidak. Setelah tertaut, bot berjalan di server. Buka WhatsApp di HP sesekali supaya tautannya tidak diputus WhatsApp.'],
  ['Apa bedanya trial dan paket?', `Fiturnya sama. Saat trial, tulisan di bawah menu dan di stiker tetap memakai nama ${INFO.nama}. Dengan paket, semuanya memakai nama botmu.`],
  ['Bagaimana cara memutuskan bot?', 'Tekan Hentikan di halaman Bot, atau buka WhatsApp, Setelan, Perangkat Tertaut, lalu keluarkan perangkatnya.'],
  ['Bisakah memakai grup yang sudah ada?', 'Bisa. Masukkan nomor bot ke grup. Jadikan admin bila ingin memakai fitur seperti antilink, kick, dan buka tutup grup.']
];

export function halamanDepan(sudahMasuk) {
  const total = INFO.menu.reduce((sum, menu) => sum + menu.jumlah, 0);
  const obrolan = el('div', { className: 'obrolan', 'aria-label': 'Contoh percakapan' }, contohMenu('Budi Bot', false));
  const rincian = el('div', { className: 'perintah' });
  let semua = null;
  const buka = async (button, nama) => {
    for (const other of document.querySelectorAll('.menu-fitur button')) other.setAttribute('aria-expanded', String(other === button));
    semua ??= await jalankan(null, () => api('perintah'));
    rincian.replaceChildren(...(semua?.find((menu) => menu.nama === nama)?.perintah || []).map(({ cmd, desc }) => el('div', {}, teks('b', `!${cmd}`), teks('small', desc))));
  };
  const daftar = el('ul', { className: 'menu-fitur' }, INFO.menu.map((menu) => {
    const button = el('button', { type: 'button', 'aria-expanded': 'false', onclick: (event) => buka(event.currentTarget, menu.nama) }, teks('span', menu.nama), teks('span', menu.jumlah, 'angka'));
    return el('li', {}, button);
  }));
  const banding = [
    ['Masa aktif', `${INFO.trialJam} jam, sekali`, 'Sesuai paket, bisa diperpanjang'],
    ['Nama bot sendiri', 'Ya', 'Ya'],
    ['Tulisan di menu dan stiker', `Nama ${INFO.nama}`, 'Nama botmu'],
    ['Fitur dan pengaturan grup', 'Semua', 'Semua']
  ];
  const pita = (arsir, id, ...isi) => el('section', { className: `pita${arsir ? ' arsir' : ''}`, id }, el('div', { className: 'lebar' }, ...isi));
  return [
    el('div', { className: 'sampul' },
      el('div', { className: 'gambar', role: 'img', 'aria-label': `Gambar ${INFO.nama}` }),
      el('div', { className: 'judul' }, teks('h1', 'Nomormu, jadi bot dengan namamu'),
        el('p', {}, `Tautkan WhatsApp ke ${INFO.nama}, beri nama sendiri, dan atur grup dari halaman ini. Gratis ${INFO.trialJam} jam pertama.`),
        el('div', { className: 'baris' }, el('a', { className: 'tombol', href: sudahMasuk ? '#/buat' : '#/masuk', textContent: 'Buat bot' }), el('a', { href: '#/fitur', textContent: 'Lihat fiturnya' }))),
      obrolan,
      el('div', { className: 'gambar2', role: 'img', 'aria-label': `Gambar karakter ${INFO.nama}` })),
    pita(false, 'fitur', teks('h2', `${total} perintah, siap dipakai`), teks('p', 'Tekan salah satu menu untuk melihat isinya.'), daftar, rincian),
    pita(true, 'cara', teks('h2', 'Empat langkah sampai bot menyala'), el('ol', { className: 'langkah' },
      [['Masuk', 'Bot mengirim kode ke WhatsApp nomormu.'], ['Beri nama', 'Pilih nama bot dan nomor yang dipakai.'], ['Pilih paket', 'Mulai dari trial, atau langsung paket.'], ['Tautkan', 'Masukkan kode 8 digit atau scan QR.']]
        .map(([judul, isi]) => el('li', {}, teks('h3', judul), teks('p', isi))))),
    pita(false, 'paket', teks('h2', 'Paket'), el('div', { className: 'harga' },
      el('div', { className: 'panel gelap' }, teks('h3', `Trial ${INFO.trialJam} jam`), teks('div', 'Gratis', 'angka')),
      INFO.paket.map((paket) => panel(teks('h3', paket.nama), teks('div', paket.harga, 'angka')))),
    el('div', { className: 'gulung' }, el('table', {}, el('thead', {}, el('tr', {}, teks('th', ''), teks('th', 'Trial'), teks('th', 'Paket'))),
      el('tbody', {}, banding.map(([nama, trial, paket]) => el('tr', {}, teks('th', nama), teks('td', trial), teks('td', paket))))))),
    pita(true, 'tanya', teks('h2', 'Sering ditanyakan'), el('div', {}, TANYA.map(([tanya, jawab]) => el('details', {}, teks('summary', tanya), teks('p', jawab)))),
      el('div', {}, el('a', { className: 'tombol', href: sudahMasuk ? '#/buat' : '#/masuk', textContent: 'Buat bot sekarang' })))
  ];
}

export function halamanMasuk(berhasil) {
  const nomor = el('form', { className: 'susun' }, teks('h1', 'Masuk'), isian('nomor', 'Nomor WhatsApp kamu', { type: 'tel', autocomplete: 'tel', placeholder: '081234567890', required: true }, `Bot ${INFO.nama} mengirim kode 6 angka ke nomor ini.`), el('div', {}, teks('button', 'Kirim kode')));
  const tujuan = el('b');
  const kode = el('form', { className: 'susun', hidden: true }, teks('h1', 'Masukkan kode'), el('p', {}, 'Cek WhatsApp nomor ', tujuan, '.'),
    isian('kode', 'Kode 6 angka', { type: 'text', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, required: true }),
    el('div', { className: 'baris' }, teks('button', 'Masuk'), el('button', { type: 'button', className: 'teks', textContent: 'Ganti nomor atau kirim ulang', onclick: () => { kode.hidden = true; nomor.hidden = false; } })));
  nomor.onsubmit = (event) => {
    event.preventDefault();
    void jalankan(event.submitter, async () => {
      const hasil = await api('otp', { nomor: $('nomor').value });
      $('nomor').value = hasil.nomor;
      tujuan.textContent = hasil.nomor;
      nomor.hidden = true;
      kode.hidden = false;
      $('kode').value = '';
      $('kode').focus();
    });
  };
  kode.onsubmit = (event) => {
    event.preventDefault();
    void jalankan(event.submitter, async () => berhasil(await api('masuk', { nomor: $('nomor').value, kode: $('kode').value })));
  };
  return [el('div', { className: 'lebar ruang' }, el('div', { className: 'dua' }, el('div', { className: 'panel' }, nomor, kode),
    el('div', { className: 'panel gelap' }, teks('h2', 'Sebelum mulai'), teks('p', 'Nomor yang dijadikan bot tertaut ke server seperti WhatsApp Web. Server bisa membaca dan mengirim pesan dari nomor itu, jadi pakai nomor cadangan.'), teks('p', 'WhatsApp bisa memblokir nomor yang dipakai sebagai bot. Tautannya bisa kamu putus kapan saja dari menu Perangkat Tertaut.'))))];
}
