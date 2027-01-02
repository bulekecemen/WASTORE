/** Store Topup: pilih produk, isi tujuan, bayar QRIS. Pesanan dibuat otomatis setelah lunas. */
import { api, baris, catatan, dialog, el, isian, jalankan, nilai, panel, pesan, tabel, teks, tombol, unggah, waktu } from '../alat.js';
import { gambarProduk } from '../gambarProduk.js';
import { cap } from '../gerak.js';
import { S, halaman, rangka, tanda } from '../inti.js';
import { sapa } from '../maskot.js';

const rupiah = (angka) => `Rp ${Number(angka).toLocaleString('id-ID')}`;
const WARNA = { Selesai: 'nyala', Menunggu: 'perlu', Diproses: 'perlu', Diperiksa: 'perlu', Gagal: 'salah', Dibatalkan: 'salah', 'Diproses ulang': 'perlu', 'Hubungi admin': 'salah' };
const SEKALI_TAMPIL = 48;

export async function topup() {
  const isiToko = el('div', { className: 'susun' });
  const isiPesanan = el('div', { className: 'susun' });
  halaman('Store Topup', 'Bayar dengan QRIS. Pesanan diproses otomatis dan hasilnya dikirim ke WhatsApp-mu.', isiPesanan, isiToko);

  // ---------- Tagihan dan riwayat ----------
  let terakhir = '';
  let sebelum = null;
  const tampilPesanan = (data) => {
    if (sebelum && data.riwayat.some((item) => !sebelum.includes(item.id)) && !data.baru) {
      cap('Lunas');
      sapa('Pembayaran masuk. Makasih!');
    }
    sebelum = data.riwayat.map((item) => item.id);
    const kunci = JSON.stringify([data.tagihan, data.riwayat]);
    if (kunci === terakhir) return;
    terakhir = kunci;
    const kartu = data.tagihan.map((item) => el('article', { className: 'panel', id: `tagihan-${item.id}` },
      el('div', { className: 'baris ujung' }, teks('h2', item.menunggu ? `Bayar ${item.bayar}` : item.nama), tanda(item.status, WARNA[item.status] || '')),
      el('p', {}, teks('b', item.menunggu ? item.nama : item.harga), item.jumlah > 1 && ` x ${item.jumlah}`, item.tujuan && `, tujuan ${item.tujuan}`),
      item.menunggu && el('img', { className: 'qr', alt: `QRIS untuk membayar ${item.nama}`, src: `/api/topup/qr?id=${encodeURIComponent(item.id)}` }),
      item.menunggu && teks('small', `Harga ${item.harga}, selebihnya biaya layanan atau kode unik. Bayar persis sesuai nominal sebelum ${waktu(item.sampai)}.`),
      !item.menunggu && teks('p', item.status === 'Hubungi admin' ? 'Pembayaranmu sudah masuk, tetapi pesanannya belum berhasil dibuat. Admin sudah dikabari.' : 'Pembayaranmu sudah masuk dan pesanan sedang dibuat.'),
      item.link && el('a', { href: item.link, target: '_blank', rel: 'noopener noreferrer', textContent: 'Buka halaman pembayaran' }),
      teks('small', `ID tagihan: ${item.id}`),
      item.menunggu && el('div', {}, tombol('Batalkan', async (b) => { const baru = await jalankan(b, () => api('topup/batal', { id: item.id })); if (baru) { tampilPesanan(baru); pesan('Tagihan dibatalkan.'); } }))));
    const gagal = data.riwayat.filter((item) => item.ulang).map((item) => el('article', { className: 'panel' },
      el('div', { className: 'baris ujung' }, teks('h2', item.nama), tanda('Gagal', 'salah')),
      teks('p', `${item.ulang.alasan ? `Alasan: ${item.ulang.alasan}. ` : ''}Uangmu tidak hangus. Periksa tujuannya, lalu proses ulang tanpa membayar lagi.`),
      item.ulang.tujuan && el('p', {}, 'Tujuan yang dikirim: ', teks('b', item.ulang.tujuan)),
      teks('small', `${item.harga}, ID: ${item.id}`), el('div', {}, tombol('Proses ulang', () => prosesUlang(item), ''))));
    isiPesanan.replaceChildren(...kartu, ...gagal, ...(data.riwayat.length ? [panel(el('details', {}, teks('summary', `Riwayat pesanan (${data.riwayat.length})`), tabel(['Produk', 'Total', 'Tanggal', 'Status', 'ID'], data.riwayat.map((item) => [`${item.nama}${item.jumlah > 1 ? ` x ${item.jumlah}` : ''}`, item.harga, waktu(item.at, false), tanda(item.status, WARNA[item.status] || ''), item.id]), '')))] : []));
  };
  const prosesUlang = (item) => dialog(`Proses ulang ${item.nama}`, el('div', { className: 'susun' }, item.ulang.alasan && catatan(`Alasan gagal: ${item.ulang.alasan}`, 'perlu'),
    ...item.ulang.isian.map((isi, index) => isian(`ulang-${index}`, isi.label, { value: isi.nilai, required: isi.wajib, maxLength: 200, autocomplete: 'off', autocapitalize: 'none' }))), 'Proses ulang', async (form) => {
    tampilPesanan({ ...(await api('topup/ulang', { id: item.id, isian: Object.fromEntries(item.ulang.isian.map((isi, index) => [isi.id, nilai(form, `ulang-${index}`)])) })), baru: true });
    pesan('Pesanan diproses ulang. Hasilnya dikirim ke WhatsApp.');
    return true;
  });
  const muatPesanan = async () => {
    try {
      const data = await api('topup/pesanan');
      if (isiPesanan.isConnected) tampilPesanan(data);
      return data;
    } catch {
      return null;
    }
  };
  // Ikut jadwal pembaruan panel; selama ada tagihan, diperiksa lebih sering.
  const pantau = async () => {
    const data = await muatPesanan();
    if (isiPesanan.isConnected) setTimeout(() => { if (isiPesanan.isConnected) void pantau(); }, data?.tagihan.length && !globalThis.document.hidden ? 5000 : 20000);
  };

  // ---------- Katalog ----------
  let katalog = [];
  let aktif = '';
  const buka = async () => {
    isiToko.replaceChildren(...rangka());
    const hasil = await jalankan(null, () => api('topup'));
    if (!hasil) return isiToko.replaceChildren(panel(teks('p', 'Katalog gagal dimuat.'), el('div', {}, tombol('Muat ulang', buka))));
    katalog = hasil;
    aktif = katalog[0]?.id || '';
    daftar();
  };
  const daftar = (kata = '') => {
    if (!katalog.length) return isiToko.replaceChildren(panel(teks('p', 'Belum ada produk yang dijual.')));
    let batas = SEKALI_TAMPIL;
    const kisi = el('div', { className: 'etalase' });
    const bawah = el('div', {});
    const tab = el('div', { className: 'tab' });
    const gambar = () => {
      // Pencarian mencari di semua kategori.
      const cocok = katalog.filter((item) => kata || item.id === aktif).flatMap((item) => item.produk.filter((produk) => produk.nama.toLowerCase().includes(kata)).map((produk) => ({ ...produk, kategori: item })));
      tab.replaceChildren(...katalog.map((item) => el('button', { type: 'button', 'aria-pressed': String(!kata && item.id === aktif), onclick: () => { aktif = item.id; kata = ''; cari.querySelector('input').value = ''; batas = SEKALI_TAMPIL; gambar(); } }, item.nama)));
      kisi.replaceChildren(...cocok.slice(0, batas).map((produk) => el('button', { type: 'button', onclick: (event) => void pilih(event.currentTarget, produk.kategori.id, produk.nama) },
        gambarProduk(produk.nama, produk.kategori.id, produk.logo), teks('b', produk.nama), teks('small', kata ? produk.kategori.nama : `${produk.pilihan} pilihan`), teks('span', `Mulai ${rupiah(produk.mulai)}`))));
      if (!cocok.length) kisi.replaceChildren(teks('p', 'Tidak ada produk yang cocok. Coba kata lain.'));
      bawah.replaceChildren(...(cocok.length > batas ? [tombol(`Tampilkan lagi (${cocok.length - batas})`, () => { batas += SEKALI_TAMPIL; gambar(); })] : []));
    };
    const cari = isian('cari-produk', 'Cari produk', { type: 'search', placeholder: 'Mobile Legends, pulsa, token PLN', value: kata, oninput: (event) => { kata = event.target.value.trim().toLowerCase(); batas = SEKALI_TAMPIL; gambar(); } });
    isiToko.replaceChildren(cari, tab, kisi, bawah);
    gambar();
  };

  const pilih = async (button, kategori, nama) => {
    const produk = await jalankan(button, () => api(`topup/produk?kategori=${encodeURIComponent(kategori)}&nama=${encodeURIComponent(nama)}`));
    if (!produk || !isiToko.isConnected) return;
    const gantiGambar = async (button, file) => {
      const baru = await jalankan(button, () => api(`topup/logo?kategori=${encodeURIComponent(kategori)}&nama=${encodeURIComponent(nama)}`, file));
      if (!baru || !isiToko.isConnected) return;
      pesan('Gambar produk diperbarui.');
      const asal = katalog.find((item) => item.id === kategori)?.produk.find((item) => item.nama === nama);
      if (asal) asal.logo = baru.logo;
      void pilih(null, kategori, nama);
    };
    const kotakIsi = el('div', { className: 'susun' });
    const isianLama = {};
    const pasang = (id) => {
      const item = produk.pilihan.find((entry) => entry.id === id);
      if (!item) return kotakIsi.replaceChildren(teks('p', 'Pilih salah satu dulu.'));
      const jenis = (isi) => (isi.id === 'comment_smm' ? { tag: 'textarea' } : isi.angka ? { type: 'number', inputMode: 'numeric', min: isi.min ?? 1, ...(isi.maks ? { max: isi.maks } : {}), step: isi.kelipatan || 1 } : { autocomplete: 'off', autocapitalize: 'none', maxLength: 200 });
      const batas = (isi) => (isi.angka && (isi.min || isi.maks) ? [isi.min && `Paling sedikit ${Number(isi.min).toLocaleString('id-ID')}.`, isi.maks && `Paling banyak ${Number(isi.maks).toLocaleString('id-ID')}.`].filter(Boolean).join(' ') : isi.wajib ? '' : 'Boleh dikosongkan.');
      kotakIsi.replaceChildren(...[item.catatan && catatan(item.catatan), ...item.isian.map((isi, index) => isian(`isian-${index}`, isi.label, { ...jenis(isi), required: isi.wajib, value: isianLama[isi.id] || '', oninput: (event) => { isianLama[isi.id] = event.target.value; } }, batas(isi))),
        item.jumlah && isian('jumlah', 'Jumlah', { type: 'number', min: 1, value: 1, required: true, inputMode: 'numeric' }), el('div', {}, teks('button', 'Periksa pesanan'))].filter(Boolean));
    };
    const form = el('form', { className: 'dua' },
      panel(gambarProduk(produk.nama, kategori, produk.logo), teks('h2', produk.nama), produk.owner && el('details', {}, teks('summary', 'Ganti gambar (hanya owner)'), unggah(['Pilih gambar', 'JPG, PNG, atau WEBP. Paling besar 1 MB, sebaiknya persegi.'], 'image/jpeg,image/png,image/webp', (file) => (file.size > 1048576 ? pesan('Gambar paling besar 1 MB.', true) : void gantiGambar(null, file))), produk.logoSendiri && el('div', {}, tombol('Pakai logo otomatis', (b) => void gantiGambar(b, new Blob([])))) ), el('div', { className: 'pilih etalase-pilihan' }, produk.pilihan.map((item) => el('label', {}, el('input', { type: 'radio', name: 'varian', value: item.id, disabled: item.habis }), el('span', {}, teks('b', item.nama), item.habis ? 'Stok habis' : item.bebas ? 'Isi nominal sendiri' : rupiah(item.harga)))))),
      panel(teks('h2', 'Tujuan'), kotakIsi));
    form.onchange = (event) => { if (event.target.name === 'varian') pasang(event.target.value); };
    form.onsubmit = async (event) => {
      event.preventDefault();
      const item = produk.pilihan.find((entry) => entry.id === nilai(form, 'varian'));
      if (!item) return pesan('Pilih produknya dulu.', true);
      const isi = { id: item.id, jumlah: Number(nilai(form, 'jumlah') || 1), isian: Object.fromEntries(item.isian.map((entry, index) => [entry.id, nilai(form, `isian-${index}`)])) };
      const hasil = await jalankan(event.submitter, () => api('topup/cek', isi));
      if (hasil) tinjau(isi, item, hasil);
    };
    const tinjau = (isi, item, hasil) => {
      const rinci = [['Produk', hasil.nama], hasil.jumlah > 1 && ['Jumlah', String(hasil.jumlah)], ...item.isian.map((entry) => isi.isian[entry.id] && [entry.label, isi.isian[entry.id]]), hasil.akun && ['Nama akun', hasil.akun], ['Total', hasil.totalTeks]].filter(Boolean);
      isiToko.replaceChildren(panel(teks('h2', 'Periksa pesanan'), el('ul', { className: 'daftar' }, rinci.map(([label, isiRinci]) => el('li', { className: 'baris ujung' }, teks('span', label), teks('b', isiRinci)))), teks('small', 'Pastikan tujuannya benar. Pesanan yang sudah diproses tidak bisa ditarik. Biaya layanan atau kode unik kecil ditambahkan di tagihan.'),
        baris(tombol('Buat tagihan QRIS', async (b) => {
          const baru = await jalankan(b, () => api('topup/bayar', { ...isi, total: hasil.total }));
          if (!baru) return;
          tampilPesanan(baru);
          daftar();
          globalThis.document.getElementById(`tagihan-${baru.baru}`)?.scrollIntoView({ block: 'start' });
          pesan('Tagihan dibuat. Scan QRIS-nya untuk membayar.');
        }, ''), tombol('Ubah', () => kembaliKeForm()))));
      isiToko.scrollIntoView({ block: 'start' });
    };
    const kembaliKeForm = () => isiToko.replaceChildren(el('div', {}, tombol('Kembali ke daftar', () => daftar())), form);
    kembaliKeForm();
    const siap = produk.pilihan.filter((item) => !item.habis);
    if (siap.length === 1) [...form.querySelectorAll('input[name=varian]')].find((input) => input.value === siap[0].id).checked = true;
    pasang(siap.length === 1 ? siap[0].id : '');
    isiToko.scrollIntoView({ block: 'start' });
  };

  if (S.data) void pantau();
  await buka();
}
