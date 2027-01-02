/* global document, location, confirm, createImageBitmap */
/** Halaman owner dan admin. Aksi khusus owner juga diperiksa ulang di server. */
import { INFO, api, baris, catatan, dialog, el, isian, isianSandi, jalankan, nilai, panel, pesan, saklar, tabel, teks, tombol, waktu } from '../alat.js';
import { kotakManusia } from '../cekManusia.js';
import { hidupkanAngka } from '../gerak.js';
import { S, halaman, rangka, tanda } from '../inti.js';
import { angka, grafik } from './utama.js';

const rupiah = (angkaUang) => `Rp ${Number(angkaUang).toLocaleString('id-ID')}`;

/** Unduh tabel sebagai CSV yang aman dibuka di Excel. */
function unduhCsv(nama, kepala, isi) {
  const sel = (nilaiSel) => `"${String(nilaiSel ?? '').replace(/^([=+\-@\t])/, "'$1").replaceAll('"', '""')}"`;
  const alamat = URL.createObjectURL(new Blob([`\ufeff${[kepala, ...isi].map((kolom) => kolom.map(sel).join(';')).join('\r\n')}`], { type: 'text/csv' }));
  const link = el('a', { href: alamat, download: nama });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(alamat), 10_000);
}

const contohJual = (persen) => `Contoh: harga penyedia Rp 20.000 dijual ${rupiah(Math.ceil(20000 * (1 + (Number(persen) || 0) / 100) - 1e-6))}.`;
const contoh = teks('p', '');
const contohUntung = (persen) => { contoh.textContent = contohJual(persen); return contoh; };
const TAB = ['Ringkasan', 'Pembayaran', 'Pembeli', 'Bot', 'Pengguna', 'Harga & Voucher', 'Pengumuman', 'Tampilan', 'Maintenance', 'Cadangan', 'Keamanan', 'Log'];
let aktif = TAB[0];
let versiIkon = new URL(document.querySelector('link[rel=icon]').href).searchParams.get('v');

export async function admin() {
  const wadah = el('div', { className: 'susun' }, rangka());
  const tab = el('div', { className: 'tab', role: 'group', 'aria-label': 'Bagian admin' });
  halaman('Panel Admin', 'Hanya untuk owner dan admin.', tab, wadah);
  if (!S.data.admin) {
    return wadah.replaceChildren(panel(teks('h2', 'Akun ini bukan admin'), teks('p', S.data.nomor ? `Kamu masuk dengan nomor ${S.data.nomor}. Masuk dengan nomor owner, atau minta owner menjadikan akun ini admin.` : 'Akun ini belum punya nomor WhatsApp. Hubungkan nomormu dulu.'),
      el('div', {}, el('a', { className: 'tombol', href: S.data.nomor ? '#/profil' : '#/beranda', textContent: S.data.nomor ? 'Buka Profil' : 'Hubungkan nomor' }))));
  }
  let semua = await jalankan(null, () => api('admin'));
  if (!semua) return wadah.replaceChildren(panel(teks('p', 'Data gagal dimuat.'), el('div', {}, tombol('Muat ulang', admin))));
  const kirim = (button, nama, body, sukses) => jalankan(button, async () => { semua = await api(`admin/${nama}`, body); pesan(...(typeof sukses === 'function' ? sukses(semua) : [sukses])); gambar(); return true; });
  const form = (judul, nama, ambil, sukses, tulisan, ...bidang) => el('form', { className: 'panel', onsubmit: (event) => { event.preventDefault(); void kirim(event.submitter, nama, ambil(event.target), sukses); } }, teks('h2', judul), ...bidang, el('div', {}, teks('button', tulisan)));
  const kartuTunggu = () => panel(teks('h2', 'Menunggu diperiksa'), semua.tunggu.length ? el('div', { className: 'dua' }, semua.tunggu.map((item) => el('div', { className: 'susun' },
      item.gambar ? el('a', { href: `/api/admin/bukti?id=${item.id}`, target: '_blank' }, el('img', { className: 'qr', alt: `Bukti ${item.id}`, src: `/api/admin/bukti?id=${item.id}` })) : teks('p', 'Bukti berupa dokumen. Buka di chat WhatsApp.'),
      el('p', {}, teks('b', item.harga), ` ${item.paket} untuk ${item.nomor}`, el('br'), teks('small', item.id)),
      baris(tombol('Terima', (b) => kirim(b, 'terima', { id: item.id }, 'Pembayaran diterima.'), ''), tombol('Tolak', (b) => confirm(`Tolak pembayaran ${item.id}?`) && kirim(b, 'tolak', { id: item.id }, 'Pembayaran ditolak.'), 'bahaya'))))) : teks('p', 'Tidak ada bukti yang perlu diperiksa.'));
  const kartuGagal = () => {
    const isiKartu = el('div', { className: 'susun' }, teks('p', 'Memuat dari penyedia.'));
    const tampil = (list) => isiKartu.replaceChildren(list.length ? el('ul', { className: 'daftar' }, list.map((item) => el('li', { className: 'rapat' },
      el('div', { className: 'baris ujung' }, teks('b', item.nama), tanda(item.status, item.status === 'Gagal' ? 'salah' : 'perlu')),
      item.alasan && teks('p', `Alasan: ${item.alasan}`),
      item.terkirim && el('p', {}, 'Yang diterima penyedia: ', teks('b', item.terkirim)),
      teks('small', `${item.harga}, pembeli ${item.nomor}${item.tujuan ? `, tujuan ${item.tujuan}` : ''}, ${waktu(item.at)}, ID ${item.id}`),
      item.ulang && el('div', {}, tombol('Proses ulang', () => dialog(`Proses ulang ${item.nama}`, el('div', { className: 'susun' }, teks('p', 'Dikirim lagi memakai saldo penyedia, tanpa menagih pembeli.'), ...item.ulang.isian.map((isi, index) => isian(`ulang-${index}`, isi.label, { value: isi.nilai, required: isi.wajib, maxLength: 200, autocomplete: 'off' }))), 'Proses ulang', async (form) => {
        tampil(await api('admin/topup-ulang', { id: item.id, isian: Object.fromEntries(item.ulang.isian.map((isi, index) => [isi.id, nilai(form, `ulang-${index}`)])) }));
        pesan('Pesanan dikirim ulang.');
        return true;
      }), 'teks'))))) : teks('p', 'Tidak ada pesanan bermasalah dalam 30 hari terakhir.'));
    void api('admin/topup').then(tampil, (error) => isiKartu.replaceChildren(teks('p', error.message)));
    return panel(teks('h2', 'Pesanan topup bermasalah'), isiKartu);
  };
  const kartuCasaku = (casaku) => {
    const pilih = isian('casaku-aplikasi', 'Aplikasi penerima uang', { tag: 'select' }, 'Aplikasi yang memiliki QRIS-mu dan terpasang di HP.');
    pilih.querySelector('select').append(...casaku.pilihan.map(([id, nama]) => el('option', { value: id, textContent: nama, selected: id === casaku.aplikasi })));
    const tersimpan = (ada) => (ada ? 'Sudah tersimpan. Kosongkan bila tidak diganti.' : 'Ada di halaman API Keys di casaku.id.');
    return el('form', { className: 'panel', onsubmit: (event) => { event.preventDefault(); const f = event.target; void kirim(event.submitter, 'casaku', { lisensi: nilai(f, 'casaku-lisensi'), qrId: nilai(f, 'casaku-qr'), aplikasi: nilai(f, 'casaku-aplikasi'), rahasia: nilai(f, 'casaku-rahasia') }, 'Casaku aktif. Tagihan baru memakai QRIS-mu.'); } },
      el('div', { className: 'baris ujung' }, teks('h2', 'Pembayaran Casaku'), tanda(casaku.aktif ? 'Dipakai' : 'Tidak dipakai', casaku.aktif ? 'nyala' : '')),
      teks('p', 'Pembeli membayar ke QRIS milikmu sendiri dan uangnya langsung masuk ke aplikasimu. Saldo penyedia harus kamu isi sendiri, karena pesanan topup tetap memotong saldo itu.'),
      catatan('HP dengan aplikasi Casaku harus selalu menyala dan tersambung internet. Kalau Casaku bermasalah atau saldo penyedia kurang, pembeli otomatis memakai QRIS penyedia.', 'perlu'),
      casaku.aktif && casaku.alih > 0 && teks('small', `Terakhir dialihkan ke QRIS penyedia ${waktu(casaku.alih)}: ${casaku.alasan}.`),
      isianSandi('casaku-lisensi', 'License Key', { required: !casaku.punyaLisensi, autocomplete: 'off', maxLength: 300 }, tersimpan(casaku.punyaLisensi)),
      isian('casaku-qr', 'ID QRIS', { required: true, value: casaku.qrId, maxLength: 64, autocomplete: 'off', autocapitalize: 'none' }, 'Ada di halaman QRIS Saya di casaku.id.'), pilih,
      isianSandi('casaku-rahasia', 'Webhook Secret', { required: false, autocomplete: 'off', maxLength: 300 }, `${tersimpan(casaku.punyaRahasia)} Boleh menyusul, pembayaran tetap dicek berkala.`),
      casaku.alamat && el('div', {}, teks('b', 'Alamat webhook untuk ditempel di Casaku'), teks('p', casaku.alamat, 'token')),
      casaku.webhook > 0 && teks('small', `Kabar pembayaran terakhir ${waktu(casaku.webhook)}.`),
      baris(teks('button', casaku.aktif ? 'Simpan' : 'Simpan dan pakai'), casaku.punyaLisensi && tombol('Cek sambungan', (b) => kirim(b, 'casaku-cek', {}, 'Casaku dan HP pendeteksi menjawab.')),
        casaku.aktif && tombol('Berhenti memakai', (b) => confirm('Kembali memakai QRIS penyedia? Tagihan Casaku yang sudah dibuat tetap diperiksa.') && kirim(b, 'casaku-mati', {}, 'Kembali memakai QRIS penyedia.'))));
  };
  const kartuWebhook = (hook) => {
    const pasang = (tulisan, ganti, utama) => tombol(tulisan, (b) => (!ganti || confirm(`Ganti webhook ${hook.bentrok} dengan alamat web ini? Aplikasi yang memakai alamat lama tidak akan dikabari lagi.`)) && kirim(b, 'webhook', { ganti }, hasil), utama ? '' : 'polos');
    const siap = hook.dipasang > 0;
    const hasil = ({ webhook }) => (webhook.bentrok ? ['Ada webhook lain di akun penyedia.', true] : webhook.gagal ? ['Uji coba gagal. Alasannya ada di kartu.', true] : ['Uji coba diterima.']);
    const ALASAN = { 'tanpa-kunci': 'bot belum punya kunci rahasianya. Tekan Pasang otomatis, atau tempel kuncinya di bawah.', 'kunci-beda': 'kunci di bot tidak sama dengan di penyedia. Tekan Pasang ulang, atau tempel kunci yang terbaru di bawah.', 'tanpa-tanda': 'kirimannya tidak membawa tanda tangan, jadi kemungkinan bukan dari penyedia.' };
    const ditolak = hook.ditolak > Math.max(hook.diuji, hook.terakhir);
    return panel(el('div', { className: 'baris ujung' }, teks('h2', 'Webhook status pesanan'), tanda(!siap ? 'Belum dipasang' : hook.diuji >= hook.dipasang ? 'Aktif' : 'Belum teruji', siap && hook.diuji >= hook.dipasang ? 'nyala' : 'perlu')),
      teks('p', 'Penyedia langsung mengabari bot saat pesanan selesai, dibatalkan, atau kodenya terkirim, jadi pembeli dikabari lebih cepat. Bot memasangnya sendiri di akun penyediamu.'),
      hook.alamat && teks('p', hook.alamat, 'token'),
      ditolak && catatan(`Kiriman terakhir ditolak ${waktu(hook.ditolak)}: ${ALASAN[hook.alasan]}`, 'salah'),
      hook.gagal && catatan(`Uji coba gagal: ${hook.gagal}`, 'salah'),
      ditolak && hook.bentuk && teks('small', `Yang diterima: ${hook.bentuk}`),
      siap && hook.diuji >= hook.dipasang && !hook.tanda && !ditolak && teks('p', 'Kiriman penyedia sudah sampai. Uji cobanya tidak memuat nomor pesanan, jadi tanda tangannya baru bisa dipastikan saat pesanan pertama masuk.'),
      hook.bentrok && catatan(`Akun penyedia sudah memakai webhook lain: ${hook.bentrok}`, 'perlu'),
      siap && teks('small', `Dipasang ${waktu(hook.dipasang)}. ${hook.diuji ? `Uji coba terakhir diterima ${waktu(hook.diuji)}. ` : 'Uji coba belum diterima. '}${hook.terakhir ? `Kabar pesanan terakhir ${waktu(hook.terakhir)}.` : 'Belum ada kabar pesanan.'}`),
      baris(hook.bentrok ? pasang('Ganti dengan alamat ini', true, true) : pasang(siap ? 'Pasang ulang' : 'Pasang otomatis', false, !siap), siap && tombol('Kirim uji coba', (b) => kirim(b, 'webhook-uji', {}, hasil))),
      el('details', {}, teks('summary', 'Pasang sendiri dengan kunci'), el('form', { className: 'susun', onsubmit: (event) => { event.preventDefault(); void kirim(event.submitter, 'webhook-kunci', { kunci: nilai(event.target, 'kunci-webhook') }, 'Kunci disimpan. Sekarang kirim uji coba.'); } },
        teks('p', 'Tempel alamat di atas ke kolom webhook penyedia, buat kunci rahasianya (secret) di sana, lalu tempel kuncinya di sini.'), isianSandi('kunci-webhook', 'Kunci rahasia webhook', { autocomplete: 'off', maxLength: 200 }, 'Ini bukan kunci API. Kunci hanya ditampilkan sekali oleh penyedia.'), el('div', {}, teks('button', 'Simpan kunci')))));
  };
  const bagian = {
    Pembeli: () => {
      const daftar = el('div', { className: 'susun' });
      const tampil = (kata = '') => {
        const cocok = semua.pembeli.filter((item) => `${item.nomor} ${item.nama} ${item.email}`.toLowerCase().includes(kata));
        daftar.replaceChildren(tabel(['Pembeli', 'Nomor', 'Bot', 'Pembelian', 'Total belanja', 'Terakhir', 'Riwayat'], cocok.slice(0, 100).map((item) => [item.nama || item.email || 'Tanpa nama', item.nomor, String(item.bot), String(item.jumlah), rupiah(item.total), waktu(item.terakhir, false),
          tombol('Lihat', () => dialog(`Riwayat ${item.nama || item.nomor}`, el('ul', { className: 'daftar' }, item.riwayat.map((beli) => el('li', { className: 'baris ujung' }, el('span', {}, teks('b', beli.produk), el('br'), teks('small', waktu(beli.at))), teks('span', rupiah(beli.harga)))))), 'teks')]), semua.pembeli.length ? 'Tidak ada yang cocok.' : 'Belum ada pembelian yang lunas.'), cocok.length > 100 ? teks('small', `Menampilkan 100 dari ${cocok.length}. Pakai pencarian untuk mempersempit.`) : '');
      };
      tampil();
      return [el('div', { className: 'empat' }, angka(semua.pembeli.length, 'Pembeli'), angka(semua.pembeli.reduce((sum, item) => sum + item.jumlah, 0), 'Pembelian lunas'), angka(rupiah(semua.pembeli.reduce((sum, item) => sum + item.total, 0)), 'Total belanja'), angka(semua.pembeli.filter((item) => item.jumlah > 1).length, 'Beli lebih dari sekali')),
        panel(el('div', { className: 'baris ujung' }, teks('h2', 'Daftar pembeli'), tombol('Unduh CSV', () => unduhCsv('pembeli.csv', ['Nomor', 'Nama', 'Email', 'Jumlah bot', 'Pembelian', 'Total belanja', 'Terakhir beli'], semua.pembeli.map((item) => [item.nomor, item.nama, item.email, item.bot, item.jumlah, item.total, new Date(item.terakhir).toISOString().slice(0, 10)])))),
          isian('cari-pembeli', 'Cari', { type: 'search', placeholder: 'Nomor, nama, atau email', oninput: (event) => tampil(event.target.value.toLowerCase()) }), daftar)];
    },
    Tampilan: () => (semua.owner ? kartuLogo() : panel(teks('p', 'Logo web hanya bisa diganti owner.'))),
    Ringkasan: () => [semua.database.masalah && catatan(`MySQL belum tersambung: ${semua.database.masalah}. Data tetap aman di berkas server.`, 'perlu'), el('div', { className: 'empat' }, angka(`${semua.ringkas.menyala} / ${semua.ringkas.batas}`, 'Bot menyala'), angka(semua.akun.length, 'Akun web'), angka(semua.ringkas.bulan, 'Pemasukan 30 hari'), angka(semua.ringkas.semua, 'Total pemasukan')),
      el('div', { className: 'dua' }, panel(teks('h2', 'Perintah 7 hari'), grafik(semua.harian, (hari) => hari.perintah)), panel(teks('h2', 'Akun baru 7 hari'), grafik(semua.harian, (hari) => hari.akun))),
      panel(teks('h2', 'Penyimpanan data'), el('p', {}, teks('b', semua.database.jenis), semua.database.tersambung ? `, tersambung ke ${semua.database.alamat}${semua.database.terakhir ? `. Terakhir disimpan ${waktu(semua.database.terakhir)}` : ''}.` : semua.database.aktif ? ', belum tersambung.' : '. Data disimpan di berkas data/db.json di server bot.'))],
    Pembayaran: () => [kartuTunggu(), semua.webhook && kartuGagal(), semua.casaku && kartuCasaku(semua.casaku), semua.webhook && kartuWebhook(semua.webhook)],
    Bot: () => panel(tabel(['Bot', 'Nomor', 'Pemilik', 'Paket', 'Aktif sampai', 'Status', 'Aksi'], semua.bot.map((item) => [item.nama, item.nomor, item.pemilik, item.paket || '-', item.sampai ? waktu(item.sampai) : '-', tanda(item.menyala ? 'Menyala' : item.aktif ? 'Tidak tersambung' : 'Mati', item.menyala ? 'nyala' : ''),
      !semua.owner ? '-' : item.aktif ? tombol('Hentikan', (b) => confirm(`Hentikan ${item.nama} (${item.nomor})?`) && kirim(b, 'hentikan', { nomor: item.nomor }, 'Bot dihentikan.'), 'teks') : item.sampai > Date.now() ? tombol('Nyalakan', (b) => kirim(b, 'nyalakan', { nomor: item.nomor }, 'Bot dinyalakan.'), 'teks') : '-']), 'Belum ada bot.')),
    Pengguna: () => panel(tabel(['Akun', 'Nomor', 'Peran', 'Terakhir masuk', 'Aksi'], semua.akun.map((item) => [item.nama ? `${item.nama}${item.username ? ` (@${item.username})` : ''}` : item.username || item.email || 'Tanpa nama', item.nomor || 'Belum ada', tanda(item.diblokir ? 'Diblokir' : { owner: 'Owner', admin: 'Admin', user: 'User' }[item.peran], item.diblokir ? 'salah' : item.peran === 'user' ? '' : 'nyala'), item.masuk ? waktu(item.masuk) : '-',
      item.peran === 'owner' ? '-' : baris(semua.owner && tombol(item.peran === 'admin' ? 'Cabut admin' : 'Jadikan admin', (b) => confirm(`${item.peran === 'admin' ? 'Cabut' : 'Beri'} hak admin untuk ${item.username || item.nomor || item.email}?`) && kirim(b, 'peran', { id: item.id, admin: item.peran !== 'admin' }, 'Peran diubah.'), 'teks'),
        item.nomor && tombol(item.diblokir ? 'Buka blokir' : 'Blokir', (b) => confirm(`${item.diblokir ? 'Buka blokir' : 'Blokir'} ${item.username || item.nomor}? Berlaku di web dan di bot utama.`) && kirim(b, 'blokir', { id: item.id, blokir: !item.diblokir }, item.diblokir ? 'Blokir dibuka.' : 'Akun diblokir.'), 'teks'))]), 'Belum ada akun.')),
    'Harga & Voucher': () => (semua.owner ? [
      semua.untung && form('Keuntungan Store Topup', 'untung', (f) => ({ persen: nilai(f, 'persen') }), 'Keuntungan disimpan.', 'Simpan keuntungan',
        isian('persen', 'Tambahan dari harga penyedia (%)', { type: 'number', min: 0, max: 100, step: 0.01, inputMode: 'decimal', value: semua.untung.persen, required: true, oninput: (event) => { contoh.textContent = contohJual(event.target.value); } }, 'Berlaku untuk web dan chat. Isi 0 untuk menjual seharga penyedia.'),
        contohUntung(semua.untung.persen), teks('p', `Keuntungan 30 hari terakhir: ${semua.untung.bulan}`)),
      form('Harga paket', 'harga', (f) => ({ harga: Object.fromEntries(semua.harga.map((paket) => [paket.id, Number(nilai(f, `harga-${paket.id}`))])) }), 'Harga disimpan.', 'Simpan harga', el('div', { className: 'dua' }, semua.harga.map((paket) => isian(`harga-${paket.id}`, paket.nama, { type: 'number', min: 0, value: paket.harga, required: true })))),
      form('Voucher baru', 'voucher', (f) => ({ kode: nilai(f, 'kode-baru'), hari: Number(nilai(f, 'hari')), kuota: Number(nilai(f, 'kuota')), berlaku: Number(nilai(f, 'berlaku')) }), 'Voucher dibuat.', 'Buat voucher',
        el('div', { className: 'dua' }, isian('kode-baru', 'Kode', { maxLength: 20, autocomplete: 'off' }, 'Kosongkan untuk kode acak.'), isian('hari', 'Masa aktif bot (hari)', { type: 'number', min: 1, max: 365, value: 7, required: true }), isian('kuota', 'Bisa dipakai berapa akun', { type: 'number', min: 1, max: 10000, value: 1, required: true }), isian('berlaku', 'Kode berlaku (hari)', { type: 'number', min: 1, max: 365, value: 30, required: true }))),
      panel(teks('h2', 'Daftar voucher'), tabel(['Kode', 'Masa aktif', 'Terpakai', 'Berlaku sampai', 'Aksi'], semua.voucher.map((item) => [item.kode, `${item.hari} hari`, `${item.dipakai} dari ${item.kuota}`, waktu(item.sampai, false), tombol('Hapus', (b) => confirm(`Hapus voucher ${item.kode}?`) && kirim(b, 'hapus-voucher', { kode: item.kode }, 'Voucher dihapus.'), 'teks')]), 'Belum ada voucher.'))] : panel(teks('p', 'Bagian ini khusus owner.'))),
    Pengumuman: () => form('Pengumuman', 'pengumuman', (f) => ({ teks: nilai(f, 'pengumuman') }), 'Pengumuman disimpan.', 'Simpan pengumuman', isian('pengumuman', 'Masuk ke lonceng notifikasi semua pengguna', { tag: 'textarea', value: semua.pengumuman, maxLength: 500 }, 'Kosongkan untuk menghapus.')),
    Maintenance: () => {
      if (!semua.owner) return panel(teks('p', 'Maintenance hanya bisa diatur owner.'));
      const { pesan: isiPesan, tutup } = semua.perawatan;
      return [
        isiPesan ? panel(teks('h2', 'Bot sedang maintenance'), teks('p', isiPesan), teks('small', 'Hanya owner yang bisa memakai bot dan masuk ke web. Yang tadi mencoba memakai bot dikabari saat dibuka lagi.'), el('div', {}, tombol('Buka bot lagi', (b) => kirim(b, 'maintenance', { nyala: false }, 'Bot dibuka lagi.'), '')))
          : form('Tutup seluruh bot', 'maintenance', (f) => ({ nyala: true, pesan: nilai(f, 'pesan-mt') }), 'Maintenance aktif.', 'Mulai maintenance', isian('pesan-mt', 'Pesan untuk pengguna', { tag: 'textarea', maxLength: 300, placeholder: 'Ganti server sebentar, kira-kira 30 menit' }, 'Boleh dikosongkan. Pesan ini juga muncul di lonceng notifikasi.')),
        el('div', { className: 'dua' }, form('Tutup satu fitur atau menu', 'tutup', (f) => ({ nama: nilai(f, 'nama-tutup'), tutup: true }), 'Ditutup sementara.', 'Tutup', isian('nama-tutup', 'Nama perintah atau menu', { required: true, maxLength: 40, autocapitalize: 'none', placeholder: 'sticker' }, 'Untuk satu menu penuh, tulis misalnya: menu sticker')),
          panel(teks('h2', `Sedang ditutup (${tutup.length})`), tutup.length ? el('ul', { className: 'daftar' }, tutup.map((item) => el('li', { className: 'baris ujung' }, teks('span', item.label), tombol('Buka lagi', (b) => kirim(b, 'tutup', { nama: item.nama, tutup: false }, `${item.label} dibuka lagi.`), 'teks')))) : teks('p', 'Semua fitur terbuka.')))];
    },
    Cadangan: () => (semua.owner ? panel(teks('h2', 'Cadangan ke WhatsApp owner'), teks('p', 'Berisi user, pembeli, pesanan, dan pengaturan. Dikirim ke chat pribadi owner pertama, jadi tetap ada walaupun VPS hilang.'),
      saklar('Kirim otomatis setiap hari', semua.cadangan.terakhir ? `Terakhir dikirim ${waktu(semua.cadangan.terakhir)}.` : 'Belum pernah dikirim.', semua.cadangan.aktif, async (nyala, input) => Boolean(await kirim(input, 'cadangan-otomatis', { nyala }, nyala ? 'Cadangan harian aktif.' : 'Cadangan harian dimatikan.'))),
      el('div', {}, tombol('Kirim sekarang', (b) => kirim(b, 'cadangan', {}, 'Cadangan dikirim ke WhatsApp owner.'), ''))) : panel(teks('p', 'Cadangan hanya bisa diatur owner.'))),
    Keamanan: () => {
      if (!semua.keamanan) return panel(teks('p', 'Keamanan hanya bisa dilihat owner.'));
      const { skor, periksa, diaudit, catatan: daftarCatatan } = semua.keamanan;
      const perbaiki = {
        audit: () => tombol('Periksa sekarang', (b) => kirim(b, 'audit', {}, 'Library selesai diperiksa.'), 'teks'),
        profil: () => el('a', { href: '#/profil', textContent: 'Buka Profil' }),
        cadangan: () => tombol('Buka Cadangan', () => { aktif = 'Cadangan'; gambar(); }, 'teks')
      };
      const JENIS = { masuk: ['Masuk', 'nyala'], 'sandi-salah': ['Kata sandi salah', 'salah'], 'kode-salah': ['Kode salah', 'salah'], peringatan: ['Owner dikabari', 'perlu'], 'sandi-diganti': ['Kata sandi diganti', 'perlu'], 'dua-langkah-nyala': ['Dua langkah menyala', 'nyala'], 'dua-langkah-mati': ['Dua langkah dimatikan', 'perlu'] };
      return [
        panel(el('div', { className: 'baris ujung' }, teks('h2', skor === periksa.length ? 'Semua pemeriksaan lolos' : `${periksa.length - skor} hal perlu dibereskan`), teks('div', `${skor}/${periksa.length}`, 'angka')),
          el('ul', { className: 'daftar' }, [...periksa].sort((a, b) => Number(a.lolos) - Number(b.lolos)).map((item) => el('li', { className: 'rapat' }, el('div', { className: 'baris ujung' }, teks('b', item.nama), tanda(item.lolos ? 'Lolos' : 'Perlu dibereskan', item.lolos ? 'nyala' : 'perlu')), teks('p', item.ket), item.buka && perbaiki[item.buka] && el('div', {}, perbaiki[item.buka]())))),
          el('div', { className: 'baris' }, tombol('Periksa library lagi', (b) => kirim(b, 'audit', {}, 'Library selesai diperiksa.')), diaudit ? teks('small', `Terakhir ${waktu(diaudit)}.`) : '')),
        semua.turnstile && kartuTurnstile(semua.turnstile),
        panel(teks('h2', 'Catatan masuk'), tabel(['Waktu', 'Kejadian', 'Akun', 'Alamat IP'], daftarCatatan.map((item) => [waktu(item.at), tanda(...(JENIS[item.jenis] || [item.jenis, ''])), item.akun, item.ip]), 'Belum ada catatan.'))];
    },
    Log: () => panel(teks('h2', 'Kesalahan terbaru'), tabel(['Waktu', 'Bagian', 'Pesan'], semua.masalah.map((item) => [waktu(item.at), item.asal, item.pesan]), 'Tidak ada kesalahan tercatat.'))
  };
  const kartuTurnstile = (data) => {
    const uji = el('div', {});
    const ulang = (f) => { const kunci = nilai(f, 'ts-site'); if (uji.dataset.kunci === kunci && uji.kotak) return uji.kotak; uji.dataset.kunci = kunci; uji.kotak = kotakManusia(kunci); uji.replaceChildren(uji.kotak.node); return uji.kotak; };
    const simpan = async (event) => {
      event.preventDefault();
      const f = event.target;
      const token = await jalankan(event.submitter, () => ulang(f).ambil());
      if (!token) return;
      if (await kirim(event.submitter, 'turnstile', { siteKey: nilai(f, 'ts-site'), rahasia: nilai(f, 'ts-rahasia'), token }, 'Turnstile lolos uji dan sekarang dipakai.')) INFO.turnstile = semua.turnstile.siteKey;
    };
    return el('form', { className: 'panel', onsubmit: (event) => void simpan(event) },
      el('div', { className: 'baris ujung' }, teks('h2', 'Cloudflare Turnstile'), tanda(data.aktif ? 'Dipakai' : 'Tidak dipakai', data.aktif ? 'nyala' : '')),
      teks('p', 'Menahan bot dan percobaan massal di halaman Masuk, Daftar, dan Lupa kata sandi.'),
      data.aktif && data.masalah && catatan(`${data.masalah}. Selama itu orang tetap bisa masuk tanpa verifikasi.`, 'perlu'),
      el('p', {}, 'Buat widget di dash.cloudflare.com, menu Turnstile. Di kolom hostname isi ', teks('b', data.domain || location.hostname), ', lalu salin kedua kuncinya ke sini.'),
      isian('ts-site', 'Site Key', { required: true, value: data.siteKey, maxLength: 100, autocomplete: 'off', autocapitalize: 'none', placeholder: '0x4AAA...' }),
      isianSandi('ts-rahasia', 'Secret Key', { required: !data.punyaRahasia, maxLength: 100, autocomplete: 'off' }, data.punyaRahasia ? 'Sudah tersimpan. Kosongkan bila tidak diganti.' : 'Hanya disimpan di server.'),
      uji, teks('small', 'Kuncinya diuji dulu di sini. Bila gagal, tidak ada yang berubah.'),
      baris(teks('button', data.aktif ? 'Uji dan simpan' : 'Uji dan pakai'), data.aktif && tombol('Berhenti memakai', async (b) => { if (confirm('Matikan Turnstile?') && await kirim(b, 'turnstile-mati', {}, 'Turnstile dimatikan.')) INFO.turnstile = ''; }, 'teks')));
  };
  /** Logo diubah menjadi PNG persegi 512 piksel di browser, tanpa memotong gambarnya. */
  const siapkanLogo = async (file) => {
    const gambarAsli = await createImageBitmap(file).catch(() => { throw new Error('File ini bukan gambar yang bisa dibuka.'); });
    const kanvas = el('canvas', { width: 512, height: 512 });
    const skala = Math.min(512 / gambarAsli.width, 512 / gambarAsli.height);
    const [lebar, tinggi] = [gambarAsli.width * skala, gambarAsli.height * skala];
    const kuas = kanvas.getContext('2d');
    kuas.imageSmoothingQuality = 'high';
    kuas.drawImage(gambarAsli, (512 - lebar) / 2, (512 - tinggi) / 2, lebar, tinggi);
    return new Promise((selesai) => { kanvas.toBlob(selesai, 'image/png'); });
  };
  const kartuLogo = () => {
    const ganti = (button, ambil, sukses) => jalankan(button, async () => {
      const hasil = await api('admin/ikon', await ambil());
      INFO.ikonSendiri = hasil.sendiri;
      for (const link of document.querySelectorAll('link[rel=icon], link[rel=apple-touch-icon]')) link.href = `${link.href.split('?')[0]}?v=${hasil.ikon}`;
      versiIkon = hasil.ikon;
      pesan(sukses);
      gambar();
    });
    const berkas = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, 'aria-label': 'Logo web', onchange: () => berkas.files[0] && ganti(pilihLogo, () => siapkanLogo(berkas.files[0]), 'Logo web diganti.') });
    const pilihLogo = tombol('Ganti logo', () => berkas.click(), '');
    return panel(teks('h2', 'Logo web'), el('div', { className: 'baris' }, el('img', { className: 'logo-web', src: `/ikon-512.png?v=${versiIkon}`, alt: 'Logo web sekarang' }),
      el('div', { className: 'susun' }, teks('p', 'Tampil di tab browser, di layar utama HP, dan saat link web dibagikan di WhatsApp. Paling bagus gambar persegi.'), baris(pilihLogo, INFO.ikonSendiri && tombol('Pakai logo bawaan', (b) => ganti(b, async () => new Blob([]), 'Kembali ke logo bawaan.'), 'teks')))), berkas);
  };
  let digambar = '';
  function gambar() {
    tab.replaceChildren(...TAB.map((nama) => el('button', { type: 'button', textContent: nama === 'Pembayaran' && semua.tunggu.length ? `${nama} (${semua.tunggu.length})` : nama, 'aria-pressed': String(nama === aktif), onclick: () => { aktif = nama; gambar(); } })));
    wadah.replaceChildren(...[bagian[aktif]()].flat().filter(Boolean));
    if (aktif !== digambar) hidupkanAngka(wadah);
    digambar = aktif;
  }
  gambar();
}
