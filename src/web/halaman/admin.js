/* global confirm */
/** Halaman owner dan admin. Aksi khusus owner juga diperiksa ulang di server. */
import { api, baris, el, isian, jalankan, nilai, panel, pesan, tabel, teks, tombol, waktu } from '../alat.js';
import { halaman, rangka, tanda } from '../inti.js';
import { angka, grafik } from './utama.js';

const TAB = ['Ringkasan', 'Pembayaran', 'Bot', 'Pengguna', 'Harga & Voucher', 'Pengumuman', 'Log'];
let aktif = TAB[0];

export async function admin() {
  const wadah = el('div', { className: 'susun' }, rangka());
  const tab = el('div', { className: 'tab', role: 'group', 'aria-label': 'Bagian admin' });
  halaman('Panel Admin', 'Hanya untuk owner dan admin.', tab, wadah);
  let semua = await jalankan(null, () => api('admin'));
  if (!semua) return wadah.replaceChildren(panel(teks('p', 'Data gagal dimuat.'), el('div', {}, tombol('Muat ulang', admin))));
  const kirim = (button, nama, body, sukses) => jalankan(button, async () => { semua = await api(`admin/${nama}`, body); pesan(sukses); gambar(); return true; });
  const form = (judul, nama, ambil, sukses, tulisan, ...bidang) => el('form', { className: 'panel', onsubmit: (event) => { event.preventDefault(); void kirim(event.submitter, nama, ambil(event.target), sukses); } }, teks('h2', judul), ...bidang, el('div', {}, teks('button', tulisan)));
  const bagian = {
    Ringkasan: () => [el('div', { className: 'empat' }, angka(`${semua.ringkas.menyala} / ${semua.ringkas.batas}`, 'Bot menyala'), angka(semua.akun.length, 'Akun web'), angka(semua.ringkas.bulan, 'Pemasukan 30 hari'), angka(semua.ringkas.semua, 'Total pemasukan')),
      el('div', { className: 'dua' }, panel(teks('h2', 'Perintah 7 hari'), grafik(semua.harian, (hari) => hari.perintah)), panel(teks('h2', 'Akun baru 7 hari'), grafik(semua.harian, (hari) => hari.akun)))],
    Pembayaran: () => panel(teks('h2', 'Menunggu diperiksa'), semua.tunggu.length ? el('div', { className: 'dua' }, semua.tunggu.map((item) => el('div', { className: 'susun' },
      item.gambar ? el('a', { href: `/api/admin/bukti?id=${item.id}`, target: '_blank' }, el('img', { className: 'qr', alt: `Bukti ${item.id}`, src: `/api/admin/bukti?id=${item.id}` })) : teks('p', 'Bukti berupa dokumen. Buka di chat WhatsApp.'),
      el('p', {}, teks('b', item.harga), ` ${item.paket} untuk ${item.nomor}`, el('br'), teks('small', item.id)),
      baris(tombol('Terima', (b) => kirim(b, 'terima', { id: item.id }, 'Pembayaran diterima.'), ''), tombol('Tolak', (b) => confirm(`Tolak pembayaran ${item.id}?`) && kirim(b, 'tolak', { id: item.id }, 'Pembayaran ditolak.'), 'bahaya'))))) : teks('p', 'Tidak ada bukti yang perlu diperiksa.')),
    Bot: () => panel(tabel(['Bot', 'Nomor', 'Pemilik', 'Paket', 'Aktif sampai', 'Status', 'Aksi'], semua.bot.map((item) => [item.nama, item.nomor, item.pemilik, item.paket || '-', item.sampai ? waktu(item.sampai) : '-', tanda(item.menyala ? 'Menyala' : item.aktif ? 'Tidak tersambung' : 'Mati', item.menyala ? 'nyala' : ''),
      !semua.owner ? '-' : item.aktif ? tombol('Hentikan', (b) => confirm(`Hentikan ${item.nama} (${item.nomor})?`) && kirim(b, 'hentikan', { nomor: item.nomor }, 'Bot dihentikan.'), 'teks') : item.sampai > Date.now() ? tombol('Nyalakan', (b) => kirim(b, 'nyalakan', { nomor: item.nomor }, 'Bot dinyalakan.'), 'teks') : '-']), 'Belum ada bot.')),
    Pengguna: () => panel(tabel(['Akun', 'Nomor', 'Peran', 'Terakhir masuk', 'Aksi'], semua.akun.map((item) => [item.username || item.email || 'Tanpa nama', item.nomor || 'Belum ada', tanda(item.diblokir ? 'Diblokir' : { owner: 'Owner', admin: 'Admin', user: 'User' }[item.peran], item.diblokir ? 'salah' : item.peran === 'user' ? '' : 'nyala'), item.masuk ? waktu(item.masuk) : '-',
      item.peran === 'owner' ? '-' : baris(semua.owner && tombol(item.peran === 'admin' ? 'Cabut admin' : 'Jadikan admin', (b) => confirm(`${item.peran === 'admin' ? 'Cabut' : 'Beri'} hak admin untuk ${item.username || item.nomor || item.email}?`) && kirim(b, 'peran', { id: item.id, admin: item.peran !== 'admin' }, 'Peran diubah.'), 'teks'),
        item.nomor && tombol(item.diblokir ? 'Buka blokir' : 'Blokir', (b) => confirm(`${item.diblokir ? 'Buka blokir' : 'Blokir'} ${item.username || item.nomor}? Berlaku di web dan di bot utama.`) && kirim(b, 'blokir', { id: item.id, blokir: !item.diblokir }, item.diblokir ? 'Blokir dibuka.' : 'Akun diblokir.'), 'teks'))]), 'Belum ada akun.')),
    'Harga & Voucher': () => (semua.owner ? [
      form('Harga paket', 'harga', (f) => ({ harga: Object.fromEntries(semua.harga.map((paket) => [paket.id, Number(nilai(f, `harga-${paket.id}`))])) }), 'Harga disimpan.', 'Simpan harga', el('div', { className: 'dua' }, semua.harga.map((paket) => isian(`harga-${paket.id}`, paket.nama, { type: 'number', min: 0, value: paket.harga, required: true })))),
      form('Voucher baru', 'voucher', (f) => ({ kode: nilai(f, 'kode-baru'), hari: Number(nilai(f, 'hari')), kuota: Number(nilai(f, 'kuota')), berlaku: Number(nilai(f, 'berlaku')) }), 'Voucher dibuat.', 'Buat voucher',
        el('div', { className: 'dua' }, isian('kode-baru', 'Kode', { maxLength: 20, autocomplete: 'off' }, 'Kosongkan untuk kode acak.'), isian('hari', 'Masa aktif bot (hari)', { type: 'number', min: 1, max: 365, value: 7, required: true }), isian('kuota', 'Bisa dipakai berapa akun', { type: 'number', min: 1, max: 10000, value: 1, required: true }), isian('berlaku', 'Kode berlaku (hari)', { type: 'number', min: 1, max: 365, value: 30, required: true }))),
      panel(teks('h2', 'Daftar voucher'), tabel(['Kode', 'Masa aktif', 'Terpakai', 'Berlaku sampai', 'Aksi'], semua.voucher.map((item) => [item.kode, `${item.hari} hari`, `${item.dipakai} dari ${item.kuota}`, waktu(item.sampai, false), tombol('Hapus', (b) => confirm(`Hapus voucher ${item.kode}?`) && kirim(b, 'hapus-voucher', { kode: item.kode }, 'Voucher dihapus.'), 'teks')]), 'Belum ada voucher.'))] : panel(teks('p', 'Bagian ini khusus owner.'))),
    Pengumuman: () => form('Pengumuman', 'pengumuman', (f) => ({ teks: nilai(f, 'pengumuman') }), 'Pengumuman disimpan.', 'Simpan pengumuman', isian('pengumuman', 'Tampil di dashboard semua pengguna', { tag: 'textarea', value: semua.pengumuman, maxLength: 500 }, 'Kosongkan untuk menghapus.')),
    Log: () => panel(teks('h2', 'Kesalahan terbaru'), tabel(['Waktu', 'Bagian', 'Pesan'], semua.masalah.map((item) => [waktu(item.at), item.asal, item.pesan]), 'Tidak ada kesalahan tercatat.'))
  };
  function gambar() {
    tab.replaceChildren(...TAB.map((nama) => el('button', { type: 'button', textContent: nama === 'Pembayaran' && semua.tunggu.length ? `${nama} (${semua.tunggu.length})` : nama, 'aria-pressed': String(nama === aktif), onclick: () => { aktif = nama; gambar(); } })));
    wadah.replaceChildren(...[bagian[aktif]()].flat().filter(Boolean));
  }
  gambar();
}
