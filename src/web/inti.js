/* global document, location, confirm */
/** Data akun yang sedang masuk, pembaruannya, dan komponen yang dipakai banyak halaman. */
import { $, INFO, api, baris, catatan, dialog, el, isian, jalankan, nilai, panel, pesan, pilihan, teks, tombol, waktu } from './alat.js';
import { cap, hidupkanAngka } from './gerak.js';
import { sapa, titipSapa } from './maskot.js';

/** `data` dari server; `bot` = nomor bot yang sedang dipilih di halaman pengaturan. */
export const S = { data: null, bot: '', draf: null, perbarui: null };
let selisih = 0;
let jeda = 0;
let saatKeluar = () => {};
export const aturKeluar = (fn) => { saatKeluar = fn; };
let saatTerima = () => {};
/** Dipanggil setiap data akun diperbarui. */
export const aturTerima = (fn) => { saatTerima = fn; };
export const drafBaru = () => ({ langkah: 1, nama: '', nomor: '', paket: 'trial', cara: 'kode' });
S.draf = drafBaru();

export const STATUS = {
  aktif: ['Menyala', 'nyala'], menyambung: ['Menyambung', 'perlu'], menautkan: ['Menunggu ditautkan', 'perlu'], 'belum-tertaut': ['Belum ditautkan', 'perlu'],
  'pilih-paket': ['Pilih paket', 'perlu'], berhenti: ['Dihentikan', ''], dihentikan: ['Dihentikan owner', 'salah'], habis: ['Masa aktif habis', 'salah'], belum: ['Belum aktif', '']
};
export const PAKET = INFO.paket.map((paket) => ({ id: paket.id, judul: paket.nama, ket: paket.harga }));
export const tanda = (label, warna = '') => teks('span', label, `tanda ${warna}`);
export const tandaBot = (bot) => tanda(...(STATUS[bot.status] || [bot.status, '']));
/** Jadibot saja, tanpa bot utama yang tidak memakai paket. */
export const jadibot = () => S.data.bot.filter((bot) => !bot.utama);
export const botDari = (nomor) => S.data?.bot.find((bot) => bot.nomor === nomor);
export const rangka = () => [teks('small', 'Memuat.'), ...[1, 2, 3].map(() => el('div', { className: 'rangka', 'aria-hidden': 'true' }))];

export const isi = (...nodes) => $('isi').replaceChildren(...nodes.flat().filter(Boolean));
export const halaman = (judul, ket, ...nodes) => {
  isi(el('div', { className: 'ruang' }, el('div', { className: 'rapat' }, teks('h1', judul), ket && teks('p', ket, 'ket')), ...nodes));
  hidupkanAngka($('isi'));
};

export function keluar() {
  titipSapa('Sampai nanti!');
  S.data = null;
  clearTimeout(jeda);
  S.draf = drafBaru();
  saatKeluar();
}
function atur() {
  clearTimeout(jeda);
  if (!S.data) return;
  const cepat = S.data.bot.some((bot) => ['menautkan', 'menyambung'].includes(bot.status));
  jeda = setTimeout(segarkan, cepat ? 2500 : S.data.bot.some((bot) => bot.order?.otomatis) ? 5000 : 15000);
}
export async function segarkan() {
  if (document.hidden) return atur();
  try {
    terima(await api('bot'));
  } catch (error) {
    if (error.status === 401) {
      keluar();
      pesan('Silakan masuk lagi.', true);
    } else atur();
  }
}
export function terima(baru) {
  for (const bot of baru.bot) {
    const lama = botDari(bot.nomor);
    if (lama?.order && !bot.order && bot.sampai > lama.sampai) {
      cap('Lunas');
      sapa('Pembayaran masuk. Makasih!');
    }
    if (bot.status === 'aktif' && ['menautkan', 'pilih-paket'].includes(botDari(bot.nomor)?.status)) {
      pesan(`${bot.nama} sudah menyala.`);
      cap('Menyala');
      sapa('Botmu sudah menyala!');
    }
  }
  S.data = baru;
  if (!botDari(S.bot)) S.bot = (baru.bot.find((bot) => bot.status === 'aktif') || baru.bot[0])?.nomor || '';
  selisih = baru.sekarang - Date.now();
  S.perbarui?.();
  saatTerima();
  atur();
}
export const ubah = (button, jalur, body, sukses) => jalankan(button, async () => {
  terima(await api(jalur, body));
  if (sukses) pesan(sukses);
  return true;
});

/** Gambar ulang wadah hanya bila datanya berubah, supaya QR dan fokus tidak berkedip. */
export function wadahHidup(ambil, gambar) {
  const wadah = el('div', { className: 'susun' });
  let terakhir = '';
  const segar = () => {
    const nilaiBaru = ambil();
    const kunci = JSON.stringify(nilaiBaru, (key, value) => (key === 'tunggu' ? Math.ceil(value / 60000) : value)) ?? '';
    if (kunci !== terakhir) {
      terakhir = kunci;
      wadah.replaceChildren(...[gambar(nilaiBaru)].flat().filter(Boolean));
    }
    hitung();
  };
  S.perbarui = segar;
  segar();
  return wadah;
}
export function hitung() {
  for (const node of document.querySelectorAll('[data-sampai]')) {
    const detik = Math.max(0, Math.round((Number(node.dataset.sampai) - Date.now() - selisih) / 1000));
    node.textContent = detik ? `Berlaku ${detik} detik lagi. Kode baru muncul otomatis.` : 'Membuat kode baru.';
  }
}

// ---------- Kartu bot ----------
const SETELAN = 'Setelan, Perangkat Tertaut, Tautkan Perangkat';
function tautan(bot) {
  const { tautan: link } = bot;
  if (!link || bot.status !== 'menautkan') return [];
  if (link.kode) {
    return [teks('p', link.kode, 'kode'), el('small', { data: { sampai: link.sampai } }),
      el('p', {}, `Di HP dengan nomor ${bot.nomor}, buka WhatsApp, ${SETELAN}, lalu Tautkan dengan nomor telepon. Masukkan kode di atas.`),
      el('div', {}, tombol('Salin kode', async () => {
        try {
          await navigator.clipboard.writeText(link.kode.replace('-', ''));
          pesan('Kode disalin.');
        } catch {
          pesan('Salin kodenya secara manual.', true);
        }
      }))];
  }
  if (link.qr) return [el('img', { className: 'qr', alt: 'Kode QR untuk menautkan bot', src: `/api/qr?nomor=${bot.nomor}&v=${link.qr}` }), el('p', {}, `Di HP dengan nomor ${bot.nomor}, buka WhatsApp, ${SETELAN}. Arahkan kamera ke QR ini.`)];
  return [teks('p', link.mode === 'restore' ? 'Berhasil ditautkan, sedang menyambung.' : 'Menyiapkan, tunggu beberapa detik.')];
}
let buktiNomor = '';
export function pasangBukti() {
  $('berkas').onchange = (event) => {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 5242880) return pesan('Foto paling besar 5 MB.', true);
    pesan('Mengirim bukti.');
    void ubah(null, `bukti?nomor=${encodeURIComponent(buktiNomor)}`, file, 'Bukti terkirim. Tunggu konfirmasi owner.');
  };
}
export function tagihanBot(bot) {
  const { order } = bot;
  if (!order) return [];
  const nama = ` untuk ${order.paket}`;
  if (order.otomatis) {
    return [el('div', {}, el('p', {}, teks('b', `Bayar ${order.harga}`), `${nama} dengan QRIS. Nominal di aplikasi bisa ditambah biaya layanan. Aktif otomatis setelah pembayaran masuk.`), teks('small', `ID order: ${order.id}`)),
      el('img', { className: 'qr', alt: `QRIS untuk membayar ${order.paket}`, src: `/api/qris?nomor=${bot.nomor}&v=${order.id}` }),
      order.link && el('a', { href: order.link, target: '_blank', rel: 'noopener noreferrer', textContent: 'Buka halaman pembayaran' })];
  }
  if (order.bukti) return [catatan(`Bukti pembayaran ${order.paket} (${order.harga}) sedang diperiksa owner.`)];
  return [el('div', {}, el('p', {}, teks('b', `Bayar ${order.harga}`), `${nama}. ${INFO.caraBayar}`), teks('small', `ID order: ${order.id}`)),
    el('div', {}, tombol('Kirim foto bukti', () => { buktiNomor = bot.nomor; $('berkas').value = ''; $('berkas').click(); }, ''))];
}
/** `paket` = pilihan awal; 'store' untuk add-on toko. */
export function beli(bot, paket = '') {
  const store = paket === 'store';
  const isiDialog = el('div', { className: 'susun' }, teks('p', `Untuk ${bot.nama} (${bot.nomor})`), store ? teks('p', `Fitur Store ${INFO.addon.harga} untuk ${INFO.addon.hari} hari.`) : pilihan('beli', PAKET, paket || PAKET[0]?.id),
    INFO.otomatis && el('fieldset', {}, teks('legend', 'Cara bayar'), pilihan('metode', [{ id: 'auto', judul: 'QRIS', ket: 'Aktif otomatis' }, { id: 'manual', judul: 'Transfer', ket: 'Dicek owner' }], 'auto')));
  dialog(store ? 'Beli fitur Store' : 'Pilih paket', isiDialog, 'Buat tagihan', async (form) => {
    terima(await api('pesan', { nomor: bot.nomor, paket: store ? 'store' : nilai(form, 'beli'), metode: nilai(form, 'metode') || 'manual' }));
    S.bot = bot.nomor;
    location.hash = '#/tagihan';
    return true;
  });
}
export function kartuBot(bot, { kendali = true } = {}) {
  if (bot.utama) {
    return el('article', { className: 'panel' }, el('div', { className: 'baris ujung' }, teks('h2', bot.nama), tandaBot(bot)),
      teks('p', `Bot utama${bot.telepon ? `, nomor ${bot.telepon}` : ''}. Selalu aktif dan tidak memakai paket.`),
      bot.status === 'aktif' ? el('p', {}, 'Kirim ', teks('b', `${bot.prefix}menu`), ' ke nomor bot untuk mulai.') : catatan('Bot sedang menyambung ke WhatsApp. Kalau lama, periksa Console di panel server.', 'perlu'),
      baris([['perintah', 'Perintah'], ['pengaturan', 'Pengaturan'], ['grup', 'Penjaga grup']].map(([id, nama]) => el('a', { className: 'tombol polos', href: `#/${id}`, textContent: nama }))));
  }
  const berjalan = bot.sampai > S.data.sekarang;
  const kirim = (nama, sukses, body = {}) => (b) => ubah(b, nama, { nomor: bot.nomor, ...body }, sukses);
  const aksi = [];
  if (bot.status === 'menautkan' && bot.tautan?.mode !== 'restore') aksi.push(tombol('Batalkan', kirim('batal', 'Penautan dibatalkan.')));
  if (bot.status === 'belum-tertaut' && !bot.tunggu) aksi.push(tombol('Tautkan dengan kode', kirim('mulai', '', { cara: 'kode' }), ''), tombol('Pakai QR', kirim('mulai', '', { cara: 'qr' })));
  if (bot.status === 'pilih-paket' && bot.bolehTrial) aksi.push(tombol(`Mulai trial ${INFO.trialJam} jam`, kirim('mulai', '', { paket: 'trial' }), ''));
  if (bot.status === 'berhenti') aksi.push(tombol('Nyalakan', kirim('nyalakan', 'Bot dinyalakan.'), ''));
  if (['belum', 'habis'].includes(bot.status) && bot.bolehTrial) aksi.push(tombol('Lanjut buat bot', () => { S.draf = { ...drafBaru(), nomor: bot.nomor, nama: bot.nama === INFO.nama ? '' : bot.nama }; location.hash = '#/buat'; }, ''));
  if (!bot.order?.bukti && !['menautkan', 'dihentikan'].includes(bot.status) && PAKET.length) aksi.push(tombol(berjalan && !bot.trial ? 'Perpanjang' : bot.order ? 'Ganti paket' : 'Beli paket', () => beli(bot)));
  if (kendali && ['aktif', 'menyambung'].includes(bot.status)) {
    aksi.push(tombol('Nyalakan ulang', kirim('restart', 'Bot sedang dinyalakan ulang.')),
      tombol('Hentikan', (b) => confirm(`Hentikan ${bot.nama}? Masa aktifnya tetap berjalan, dan bisa dinyalakan lagi tanpa ditautkan ulang.`) && kirim('hentikan', 'Bot dihentikan.')(b)),
      tombol('Putuskan WhatsApp', (b) => confirm(`Putuskan tautan WhatsApp ${bot.nama}? Setelah ini nomornya harus ditautkan ulang. Paket tidak hilang.`) && kirim('putuskan', 'Tautan WhatsApp diputus.')(b), 'bahaya'));
  }
  if (kendali && !berjalan && ['belum', 'habis'].includes(bot.status)) aksi.push(tombol('Hapus bot', (b) => confirm(`Hapus ${bot.nama} (${bot.nomor}) dari akun ini? Pengaturannya ikut terhapus.`) && kirim('hapus-bot', 'Bot dihapus.')(b), 'bahaya'));
  return el('article', { className: 'panel' },
    el('div', { className: 'baris ujung' }, teks('h2', bot.nama), tandaBot(bot)),
    el('p', {}, `Nomor ${bot.nomor}`, bot.paket && `, ${bot.paket}`, berjalan && `, aktif sampai ${waktu(bot.sampai)}`),
    bot.status === 'aktif' && el('p', {}, 'Kirim ', teks('b', `${bot.prefix}menu`), ` ke nomor bot untuk mulai. Watermark: ${bot.watermark}`),
    bot.status === 'menyambung' && teks('p', 'Bot sedang menyambung ke WhatsApp.'),
    bot.status === 'dihentikan' && catatan('Bot ini dihentikan owner. Hubungi owner untuk menyalakannya lagi.', 'salah'),
    bot.tunggu > 0 && catatan(`Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(bot.tunggu / 60000)} menit.`, 'perlu'),
    ...tautan(bot), ...tagihanBot(bot), aksi.length > 0 && baris(aksi));
}
export const kosong = (kalimat) => el('div', { className: 'panel gelap' }, teks('h2', 'Belum ada bot'), teks('p', kalimat), el('div', {}, el('a', { className: 'tombol', href: '#/buat', textContent: 'Buat bot' })));

/** Pilihan bot di atas halaman pengaturan. Tidak ditampilkan bila botnya hanya satu. */
export function pilihBot(list, saat) {
  if (list.length < 2) return null;
  const kotak = isian('pilih-bot', 'Bot', { tag: 'select', onchange: (event) => { S.bot = event.target.value; saat(); } });
  const select = kotak.querySelector('select');
  select.append(...list.map((bot) => el('option', { value: bot.nomor, textContent: `${bot.nama} (${bot.utama ? 'bot utama' : bot.nomor})` })));
  select.value = S.bot;
  return kotak;
}

/**
 * Halaman yang mengatur satu bot. `gambar(atur, simpan, bot)` dipanggil setelah datanya dimuat.
 * `simpan(bagian, isi, tombol, sukses)` mengembalikan data terbaru, atau undefined bila gagal.
 */
export async function halamanBot(judul, ket, gambar, { online = false } = {}) {
  const semua = S.data.bot;
  if (!semua.length) return halaman(judul, ket, kosong('Buat bot dulu, lalu pengaturannya muncul di sini.'));
  const list = online ? semua.filter((bot) => bot.status === 'aktif') : semua;
  if (!list.length) {
    return halaman(judul, ket, panel(teks('h2', 'Bot belum tersambung'), teks('p', 'Silakan sambungkan bot terlebih dahulu. Halaman ini mengambil data langsung dari bot yang sedang menyala.'), el('div', {}, el('a', { className: 'tombol', href: '#/kendali', textContent: 'Buka Kendali' }))));
  }
  if (!list.some((bot) => bot.nomor === S.bot)) S.bot = list[0].nomor;
  const wadah = el('div', { className: 'susun' }, rangka());
  const muat = async () => {
    const nomor = S.bot;
    const atur = await jalankan(null, () => api(`atur?nomor=${nomor}`));
    if (nomor !== S.bot || !wadah.isConnected) return;
    if (!atur) return wadah.replaceChildren(panel(teks('p', 'Data gagal dimuat.'), el('div', {}, tombol('Muat ulang', muat))));
    const simpan = (bagian, body, button, sukses = 'Tersimpan.') => jalankan(button, async () => {
      const baru = await api(`atur/${bagian}`, { nomor, ...body });
      if (sukses) pesan(sukses);
      return baru;
    });
    wadah.replaceChildren(...[await gambar(atur, simpan, botDari(nomor), muat)].flat().filter(Boolean));
    hidupkanAngka(wadah);
  };
  halaman(judul, ket, pilihBot(list, muat), wadah);
  await muat();
}

/** Daftar grup untuk dicentang. Mengembalikan elemen dan fungsi pembaca pilihan. */
export async function pilihGrup(nomor, awal = []) {
  const list = await jalankan(null, () => api(`grup?nomor=${nomor}`));
  const terpilih = new Set(awal);
  const wadah = el('div', { className: 'centang' });
  const hitungan = teks('small', '');
  const gambar = (kata = '') => {
    wadah.replaceChildren(...(list || []).filter((grup) => grup.nama.toLowerCase().includes(kata)).map((grup) => el('label', {},
      el('input', { type: 'checkbox', checked: terpilih.has(grup.id), onchange: (event) => { terpilih[event.target.checked ? 'add' : 'delete'](grup.id); tulis(); } }), teks('span', grup.nama))));
  };
  const tulis = () => { hitungan.textContent = `${terpilih.size} dari ${(list || []).length} grup dipilih.`; };
  const semua = (pilih) => { for (const grup of list || []) terpilih[pilih ? 'add' : 'delete'](grup.id); gambar(); tulis(); };
  gambar();
  tulis();
  const cari = isian('cari-grup', 'Pilih grup', { type: 'search', placeholder: 'Cari nama grup', oninput: (event) => gambar(event.target.value.toLowerCase()) });
  const node = !list ? catatan('Daftar grup gagal dimuat. Pastikan bot menyala.', 'perlu') : list.length ? el('div', { className: 'susun' }, cari, baris(tombol('Pilih semua', () => semua(true)), tombol('Kosongkan', () => semua(false)), hitungan), wadah) : catatan('Bot belum masuk grup mana pun.', 'perlu');
  return { node, list: list || [], baca: () => [...terpilih] };
}
