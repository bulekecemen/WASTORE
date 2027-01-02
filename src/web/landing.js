/* global IntersectionObserver */
/** Halaman masuk, daftar, dan daftar perintah untuk umum. Halaman depannya ada di depan.html. */
import { $, INFO, api, catatan, el, gambarSvg, isian, isianSandi, jalankan, nilai, pesan, teks, tombol } from './alat.js';
import { kotakManusia } from './cekManusia.js';
import { halaman } from './inti.js';
import { sapa, titipSapa } from './maskot.js';

/** Daftar semua perintah yang bisa dicari. Datanya diambil saat bagian ini mendekati layar. */
function cariPerintah() {
  const daftar = el('ul', { className: 'perintah' });
  const ket = teks('p', 'Memuat daftar perintah.', 'ket');
  const lagi = tombol('Tampilkan lebih banyak', () => { batas += 60; tampil(); });
  let semua = [];
  let batas = 12;
  const kotak = el('div', { className: 'saring' }, isian('cari-fitur', 'Cari perintah', { type: 'search', placeholder: 'stiker, tiktok, antilink', oninput: () => { batas = 12; tampil(); } }), isian('menu-fitur', 'Menu', { tag: 'select', onchange: () => { batas = 12; tampil(); } }));
  kotak.querySelector('select').append(el('option', { value: '', textContent: 'Semua menu' }), ...INFO.menu.map((menu) => el('option', { value: menu.nama, textContent: `${menu.nama} (${menu.jumlah})` })));
  const tampil = () => {
    const kata = nilai(kotak, 'cari-fitur').toLowerCase().replace(/^[.!#$/]/, '').trim();
    const menu = nilai(kotak, 'menu-fitur');
    const cocok = semua.filter((item) => (!menu || item.menu === menu) && (!kata || `${item.cmd} ${item.desc}`.toLowerCase().includes(kata)));
    daftar.replaceChildren(...cocok.slice(0, batas).map(({ cmd, desc }) => el('li', {}, teks('b', `!${cmd}`), teks('small', desc))));
    ket.textContent = cocok.length ? `${Math.min(batas, cocok.length)} dari ${cocok.length} perintah.` : 'Tidak ada yang cocok. Coba kata lain.';
    lagi.hidden = cocok.length <= batas;
  };
  lagi.hidden = true;
  const node = el('div', { className: 'susun' }, kotak, ket, daftar, el('div', {}, lagi));
  new IntersectionObserver(async ([entri], pengamat) => {
    if (!entri.isIntersecting) return;
    pengamat.disconnect();
    const list = await jalankan(null, () => api('perintah'));
    if (!list) { ket.textContent = 'Daftar perintah gagal dimuat. Muat ulang halaman ini.'; return; }
    semua = list.flatMap((menu) => menu.perintah.map((item) => ({ ...item, menu: menu.nama })));
    tampil();
  }, { rootMargin: '500px' }).observe(node);
  return node;
}

/** Daftar perintah untuk umum, tidak perlu masuk. */
export const halamanFitur = () => halaman('Perintah', `Semua perintah ${INFO.nama}. Cari dengan kata apa saja.`, el('div', { className: 'panel' }, cariPerintah()));

const LOGO_GOOGLE = 'M21 12.2c0-.7-.1-1.200-.2-1.800H12v3.600h5.100c-.3 1.500-1.700 3.300-5.100 3.300A5.300 5.300 0 0 1 12 6.700c1.700 0 2.800.7 3.500 1.300l2.500-2.400A9 9 0 1 0 12 21c5.200 0 9-3.600 9-8.800z';
const PESAN_MASUK = {
  gagal: 'Masuk dengan Google gagal. Coba lagi.',
  batal: 'Masuk dengan Google dibatalkan.',
  dipakai: 'Akun Google itu sudah terhubung ke akun lain di sini.',
  'belum-siap': 'Login Google belum diatur. Pakai kode WhatsApp dulu.'
};

const semuaNilai = (form) => Object.fromEntries([...form.querySelectorAll('input[name]')].map((input) => [input.name, input.value]));

/**
 * Formulir dua langkah: isian, lalu kode OTP dari WhatsApp. Nama isian sama dengan nama di API.
 * `untuk: 'masuk'` meminta server menolak nomor yang belum punya akun; `belumAda(nomor)` dipanggil bila ditolak.
 * @param {{bidang: Node[], kirim: string, jalurKode: string, periksa?: Function, jalur: string, tambahan?: Node[], tulisan: string, berhasil: Function}} opsi
 */
function duaLangkah({ bidang, kirim, jalurKode, untuk, belumAda = null, periksa = () => '', jalur, tambahan = [], tulisan, berhasil }) {
  const manusia = kotakManusia();
  const awal = el('form', { className: 'susun' }, ...bidang, manusia.node, el('div', {}, teks('button', kirim)));
  const tujuan = el('b');
  const akhir = el('form', { className: 'susun', hidden: true }, el('p', {}, 'Cek WhatsApp nomor ', tujuan, '. Bot mengirim kode 6 angka ke sana.'),
    isian('kode', 'Kode 6 angka', { type: 'text', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, required: true }), ...tambahan,
    el('div', { className: 'baris' }, teks('button', tulisan), el('button', { type: 'button', className: 'teks', textContent: 'Ubah data atau kirim ulang', onclick: () => { akhir.hidden = true; awal.hidden = false; } })));
  const jaga = (form, kerja) => {
    form.onsubmit = (event) => {
      event.preventDefault();
      void jalankan(event.submitter, async () => {
        const salah = periksa(form);
        if (salah) throw new Error(salah);
        try {
          await kerja();
        } catch (error) {
          if (error.status === 404 && belumAda) belumAda(nilai(awal, 'nomor'));
          else sapa('Coba lagi, ya!');
          throw error;
        }
      });
    };
  };
  jaga(awal, async () => {
    const hasil = await api(jalurKode, { ...semuaNilai(awal), untuk, manusia: await manusia.ambil() });
    $('nomor').value = hasil.nomor;
    tujuan.textContent = hasil.nomor;
    awal.hidden = true;
    akhir.hidden = false;
    $('kode').value = '';
    $('kode').focus({ preventScroll: true });
    akhir.scrollIntoView({ block: 'center' });
    sapa('Cek WhatsApp-mu!');
  });
  jaga(akhir, async () => berhasil(await api(jalur, { ...semuaNilai(awal), ...semuaNilai(akhir) })));
  return el('div', {}, awal, akhir);
}
const isianNomor = (label, ket) => isian('nomor', label, { type: 'tel', autocomplete: 'tel', placeholder: '081234567890', required: true }, ket);
const KET_KODE = `Bot ${INFO.nama} mengirim kode 6 angka ke nomor ini.`;

/** Masuk hanya dengan nomor dan kode OTP. `jalur` = API yang menerima kodenya. */
export const formOtp = (jalur, berhasil, tulisan = 'Masuk', opsi = {}) => duaLangkah({ bidang: [isianNomor('Nomor WhatsApp kamu', KET_KODE)], kirim: 'Kirim kode', jalurKode: 'otp', jalur, tulisan, berhasil, ...opsi });

const sandiCocok = (form) => {
  const ulang = form.querySelector('[name=ulang]');
  return ulang && ulang.value !== form.querySelector('[name=sandi], [name=baru]').value ? 'Kedua kata sandi tidak sama.' : '';
};
const sandiBaru = (nama) => [isianSandi(nama, 'Kata sandi', { minLength: 8, maxLength: 200, autocomplete: 'new-password' }, 'Minimal 8 karakter.'), isianSandi('ulang', 'Ulangi kata sandi', { minLength: 8, maxLength: 200, autocomplete: 'new-password' })];

const formDaftar = (berhasil) => duaLangkah({
  bidang: [
    isian('nama', 'Nama', { autocomplete: 'name', required: true, minLength: 2, maxLength: 60, placeholder: 'Budi Santoso' }),
    isian('username', 'Username', { autocomplete: 'username', required: true, minLength: 3, maxLength: 30, placeholder: 'budi.store', autocapitalize: 'none' }, 'Huruf, angka, titik, atau garis bawah. Diawali huruf.'),
    isianNomor('Nomor WhatsApp aktif', KET_KODE),
    isian('email', 'Email', { type: 'email', autocomplete: 'email', required: true, maxLength: 200, placeholder: 'nama@gmail.com' }, 'Bisa dipakai untuk masuk. Tidak ditampilkan ke pengguna lain.'),
    ...sandiBaru('sandi')
  ],
  kirim: 'Daftar', jalurKode: 'daftar', periksa: sandiCocok, jalur: 'daftar/selesai', tulisan: 'Selesaikan pendaftaran',
  berhasil: (data) => {
    if (!data.sudahAda) titipSapa('Akunmu sudah jadi!');
    berhasil(data);
    pesan(data.sudahAda ? 'Nomor ini sudah punya akun, jadi kamu langsung masuk. Data lamanya tidak diubah.' : 'Akun berhasil dibuat.');
  }
});
const formLupa = (berhasil, belumAda) => duaLangkah({
  untuk: 'masuk', belumAda,
  bidang: [isianNomor('Nomor WhatsApp akunmu', KET_KODE)], kirim: 'Kirim kode', jalurKode: 'otp', periksa: sandiCocok, jalur: 'lupa-sandi',
  tambahan: sandiBaru('baru'), tulisan: 'Simpan dan masuk',
  berhasil: (data) => { berhasil(data); pesan('Kata sandi diganti. Perangkat lain sudah dikeluarkan.'); }
});

const CARA = [['kode', 'Kode WhatsApp'], ['sandi', 'Masuk'], ['daftar', 'Daftar']];

export function halamanMasuk(berhasil, alasan = '') {
  const cara = el('div', { className: 'susun' });
  const tab = el('div', { className: 'tab', role: 'group', 'aria-label': 'Cara masuk' });
  const judul = teks('h1', '');
  const sandi = () => {
    const manusia = kotakManusia();
    const form = el('form', { className: 'susun' }, isian('siapa', 'Username, email, atau nomor WhatsApp', { required: true, autocomplete: 'username', autocapitalize: 'none' }), isianSandi('sandi', 'Kata sandi'), manusia.node,
      el('div', { className: 'baris' }, teks('button', 'Masuk'), tombol('Lupa kata sandi', () => pilih('lupa'), 'teks')));
    form.onsubmit = (event) => { event.preventDefault(); void jalankan(event.submitter, async () => {
      try {
        const hasil = await api('masuk-sandi', { siapa: nilai(form, 'siapa'), sandi: nilai(form, 'sandi'), manusia: await manusia.ambil() });
        if (hasil.perluKode) cara.replaceChildren(formKodeKedua(hasil));
        else berhasil(hasil);
      } catch (error) {
        sapa('Coba lagi, ya!');
        throw error;
      }
    }); };
    return form;
  };
  // Nomor yang belum terdaftar langsung dibawa ke formulir daftar.
  const keDaftar = (nomor) => { pilih('daftar'); $('nomor').value = nomor; $('nama').focus(); };
  const formKodeKedua = ({ tiket, nomor }) => {
    const form = el('form', { className: 'susun' }, teks('p', `Kata sandi benar. Kami mengirim kode 6 angka ke WhatsApp ${nomor}.`), isian('kode-dua', 'Kode dari WhatsApp', { required: true, inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 7 }, 'Berlaku 5 menit.'),
      el('div', { className: 'baris' }, teks('button', 'Masuk'), tombol('Ulangi dari awal', () => pilih('sandi'), 'teks')));
    form.onsubmit = (event) => {
      event.preventDefault();
      void jalankan(event.submitter, async () => { berhasil(await api('masuk-dua', { tiket, kode: nilai(form, 'kode-dua') })); });
    };
    return form;
  };
  const ISI = { kode: () => formOtp('masuk', berhasil, 'Masuk', { untuk: 'masuk', belumAda: keDaftar }), sandi, daftar: () => formDaftar(berhasil), lupa: () => formLupa(berhasil, keDaftar) };
  const SAPAAN = { kode: 'Cepat log in!', sandi: 'Masih ingat kata sandinya?', daftar: 'Ayo daftar dulu!', lupa: 'Tenang, kita ganti.' };
  const JUDUL = { daftar: 'Buat akun', lupa: 'Ganti kata sandi' };
  // Maskot di halaman depan sudah mengucapkan kalimat pertamanya.
  let diamDulu = Boolean(sessionStorage.getItem('dari-depan'));
  sessionStorage.removeItem('dari-depan');
  const pilih = (id) => {
    judul.textContent = JUDUL[id] || 'Masuk';
    tab.replaceChildren(...CARA.map(([kunci, nama]) => el('button', { type: 'button', textContent: nama, 'aria-pressed': String(kunci === id || (id === 'lupa' && kunci === 'sandi')), onclick: () => pilih(kunci) })));
    cara.replaceChildren(ISI[id]());
    if (!diamDulu) sapa(SAPAAN[id]);
    diamDulu = false;
  };
  pilih(Object.hasOwn(ISI, alasan) ? alasan : 'kode');
  return el('div', { className: 'ruang' }, el('div', { className: 'pintu' },
    el('div', { className: 'susun polos-isi' }, judul, PESAN_MASUK[alasan] && catatan(PESAN_MASUK[alasan], 'perlu'), tab, cara,
      INFO.google && el('a', { className: 'tombol polos google', href: '/auth/google' }, gambarSvg(LOGO_GOOGLE, 'currentColor'), 'Lanjutkan dengan Google'),
      teks('p', 'Masuk hanya untuk yang sudah punya akun. Belum punya? Pilih Daftar.'),
      catatan('Nomor yang dijadikan bot tertaut ke server seperti WhatsApp Web. Server bisa membaca dan mengirim pesan dari nomor itu, dan WhatsApp bisa memblokirnya. Pakai nomor cadangan. Tautannya bisa diputus kapan saja dari Perangkat Tertaut.')),
    el('img', { className: 'hias', src: '/gambar', alt: '' })));
}
