/* global location */
/** Halaman toko dan akun: paket, tambahan, tagihan, semua bot, dan API. */
import { INFO, api, baris, el, isian, jalankan, karcis, nilai, panel, teks, tabel, tombol, waktu } from '../alat.js';
import { PAKET, S, beli, halaman, jadibot, kosong, pilihBot, rangka, tagihanBot, tanda, ubah, botDari, wadahHidup } from '../inti.js';

/** Dipanggil saat isi siap; menampilkan rangka lalu hasil atau tombol muat ulang. */
async function muatIsi(wadah, ambil, gambar) {
  wadah.replaceChildren(...rangka());
  const hasil = await jalankan(null, ambil);
  wadah.replaceChildren(...(hasil ? [gambar(hasil)].flat().filter(Boolean) : [panel(teks('p', 'Data gagal dimuat.'), el('div', {}, tombol('Muat ulang', () => muatIsi(wadah, ambil, gambar))))]));
}

export async function daftarBot() {
  const wadah = el('div', { className: 'susun' });
  halaman('Semua bot', `Semua bot yang aktif di ${INFO.brand}. Nomor disamarkan.`, wadah);
  await muatIsi(wadah, () => api('daftar-bot'), (list) => {
    let kata = '';
    let status = '';
    let hal = 0;
    const daftar = el('div', { className: 'susun' });
    const kotak = (label, isi) => panel(teks('small', label), teks('div', isi, 'angka'));
    const gambar = () => {
      const cocok = list.filter((bot) => `${bot.nomor} ${bot.nama}`.toLowerCase().includes(kata) && (!status || (status === 'nyala') === bot.menyala));
      const akhir = Math.max(0, Math.ceil(cocok.length / 20) - 1);
      hal = Math.min(hal, akhir);
      daftar.replaceChildren(panel(tabel(['Status', 'Nomor bot', 'Nama', 'Perintah hari ini'], cocok.slice(hal * 20, hal * 20 + 20).map((bot) => [tanda(bot.menyala ? 'Aktif' : 'Mati', bot.menyala ? 'nyala' : ''), bot.nomor, bot.nama, String(bot.perintah)]), 'Tidak ada bot yang cocok.'),
        akhir > 0 && baris(tombol('Sebelumnya', () => { hal = Math.max(0, hal - 1); gambar(); }), teks('span', `Halaman ${hal + 1} dari ${akhir + 1}`), tombol('Berikutnya', () => { hal += 1; gambar(); }))));
    };
    gambar();
    const pilih = isian('status-bot', 'Status', { tag: 'select', onchange: (event) => { status = event.target.value; hal = 0; gambar(); } });
    pilih.querySelector('select').append(...[['', 'Semua'], ['nyala', 'Aktif'], ['mati', 'Mati']].map(([value, nama]) => el('option', { value, textContent: nama })));
    const nyala = list.filter((bot) => bot.menyala).length;
    return [el('div', { className: 'empat' }, kotak('Total', list.length), kotak('Aktif', nyala), kotak('Mati', list.length - nyala), kotak('Perintah hari ini', list.reduce((sum, bot) => sum + bot.perintah, 0).toLocaleString('id-ID'))),
      el('div', { className: 'dua' }, isian('cari-bot', 'Cari', { type: 'search', placeholder: 'Nama atau nomor', oninput: (event) => { kata = event.target.value.toLowerCase(); hal = 0; gambar(); } }), pilih), daftar];
  });
}

/** Halaman yang isinya hanya masuk akal kalau sudah ada bot. */
function untukBot(judul, ket, gambar) {
  const list = jadibot();
  if (!list.length) return halaman(judul, ket, S.data.bot.length ? panel(teks('h2', 'Bot utama tidak perlu paket'), teks('p', 'Paket dan tambahan hanya untuk jadibot, yaitu bot di nomor lain. Bot utama sudah aktif tanpa batas.'), el('div', {}, el('a', { className: 'tombol', href: '#/buat', textContent: 'Buat jadibot' }))) : kosong('Buat bot dulu. Paket dibeli untuk satu nomor bot.'));
  if (!list.some((bot) => bot.nomor === S.bot)) S.bot = list[0].nomor;
  const wadah = el('div', { className: 'susun' });
  const segar = () => wadah.replaceChildren(...[gambar(botDari(S.bot))].flat().filter(Boolean));
  halaman(judul, ket, pilihBot(list, segar), wadah);
  segar();
}
export const paket = () => untukBot('Paket', 'Masa aktif paket baru ditambahkan ke sisa masa aktif yang masih berjalan.', (bot) => [
  panel(teks('h2', bot.nama), teks('p', bot.sampai > S.data.sekarang ? `${bot.paket}, aktif sampai ${waktu(bot.sampai)}.` : 'Belum ada paket aktif.')),
  el('div', { className: 'harga' }, PAKET.map((item) => karcis([teks('h3', item.judul), teks('small', 'Semua fitur, nama dan watermark sendiri.'), el('div', {}, tombol('Beli', () => beli(bot, item.id)))], [teks('div', item.ket, 'angka')])))]);
export const tambahan = () => untukBot('Fitur Store', 'Buka toko sendiri di nomor botmu. Dibeli terpisah dari paket bot.', (bot) => karcis([
  teks('h3', 'Toko di nomor bot'), teks('p', `Pelanggan melihat katalog, mengecek stok, dan memesan lewat chat ${bot.nama}. Bisa juga dibeli di WhatsApp: kirim ${bot.prefix}jadibot, lalu pilih Unlock Fitur Store.`),
  teks('small', bot.toko ? `Aktif sampai ${waktu(bot.toko)}.` : `Berlaku ${INFO.addon.hari} hari.`), el('div', {}, tombol(bot.toko ? 'Perpanjang' : 'Beli fitur Store', () => beli(bot, 'store'), ''))
], [teks('div', INFO.addon.harga, 'angka')]));

export function tagihan() {
  const voucher = el('form', { className: 'panel' }, teks('h2', 'Pakai voucher'), el('div', { className: 'dua' }, isian('kode-voucher', 'Kode voucher', { required: true, maxLength: 20, autocomplete: 'off' }), isian('nomor-voucher', 'Untuk nomor bot', { type: 'tel', value: jadibot().some((bot) => bot.nomor === S.bot) ? S.bot : S.data.nomor, required: true })), el('div', {}, teks('button', 'Pakai voucher')));
  voucher.onsubmit = async (event) => {
    event.preventDefault();
    if (await ubah(event.submitter, 'voucher', { kode: nilai(voucher, 'kode-voucher'), nomor: nilai(voucher, 'nomor-voucher') }, 'Voucher berhasil dipakai.')) location.hash = '#/kendali';
  };
  const warna = { Lunas: 'nyala', Menunggu: 'perlu', Ditolak: 'salah' };
  halaman('Tagihan', 'Tagihan yang masih terbuka dan riwayat pembayaran.', wadahHidup(() => [S.data.tagihan, S.data.bot.map((bot) => [bot.nomor, bot.nama, bot.order])], ([list]) => [
    ...S.data.bot.filter((bot) => bot.order).map((bot) => el('article', { className: 'panel' }, teks('h2', `Tagihan ${bot.nama}`), ...tagihanBot(bot))),
    panel(teks('h2', 'Riwayat'), tabel(['ID', 'Produk', 'Nomor bot', 'Nominal', 'Cara', 'Tanggal', 'Status'], list.map((item) => [item.id, item.paket, item.nomor, item.harga, item.cara, waktu(item.at, false), tanda(item.status, warna[item.status] || '')]), 'Belum ada tagihan. Beli paket dari halaman Paket.'))]), voucher);
}

export { halamanApi as api };
function halamanApi() {
  const alamat = location.origin;
  const contoh = (judul, metode, jalur, ket, permintaan, jawaban) => panel(el('div', { className: 'baris' }, tanda(metode, 'nyala'), teks('h2', judul)), teks('p', jalur, 'token'), teks('p', ket), teks('pre', permintaan), teks('small', 'Jawaban'), teks('pre', jawaban));
  halaman('API', 'Hubungkan botmu ke aplikasi lain dengan token dari halaman Profil.',
    panel(teks('h2', 'Cara memakai'), teks('p', 'Kirim token di setiap permintaan lewat header Authorization. Jangan menaruh token di halaman web yang bisa dilihat orang. Batasnya 20 permintaan per menit.'), teks('pre', 'Authorization: Bearer aks_xxxxxxxx'), el('div', {}, el('a', { className: 'tombol', href: '#/profil', textContent: S.data.akun.token ? 'Ganti token' : 'Buat token' }))),
    contoh('Daftar bot', 'GET', '/api/v1/bot', 'Nomor, nama, status, paket, dan masa aktif semua bot di akunmu.', `curl ${alamat}/api/v1/bot \\\n  -H "Authorization: Bearer TOKEN"`, '{\n  "ok": true,\n  "data": [{ "nomor": "6281234567890", "nama": "Budi Bot", "status": "aktif" }]\n}'),
    contoh('Kirim pesan teks', 'POST', '/api/v1/kirim', 'bot = nomor botmu, tujuan = nomor WhatsApp atau ID grup, teks paling panjang 2000 karakter.', `curl -X POST ${alamat}/api/v1/kirim \\\n  -H "Authorization: Bearer TOKEN" \\\n  -d '{"bot":"6281234567890","tujuan":"6289876543210","teks":"Halo"}'`, '{\n  "ok": true,\n  "data": { "terkirim": true, "id": "3EB0XXXX" }\n}'),
    panel(teks('h2', 'Kode kesalahan'), tabel(['Kode', 'Arti'], [['400', 'Isian salah, atau bot belum tersambung.'], ['401', 'Token salah atau sudah diganti.'], ['404', 'Bot, grup, atau alamat tidak ada.'], ['429', 'Terlalu banyak permintaan.'], ['500', 'Kesalahan di server.']], ''), teks('pre', '{ "ok": false, "message": "Token API tidak valid." }')));
}
