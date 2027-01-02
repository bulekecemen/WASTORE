/* global location, IntersectionObserver */
/** Halaman depan dan halaman masuk. */
import { $, INFO, api, catatan, contohMenu, el, gambarSvg, isian, isianSandi, jalankan, karcis, nilai, pesan, teks, tombol } from './alat.js';
import { S } from './inti.js';
import { sapa, titipSapa } from './maskot.js';

const TANYA = [
  ['Apakah nomor utama saya aman dipakai?', 'Sebaiknya pakai nomor cadangan. Bot tertaut seperti WhatsApp Web, jadi server bisa membaca dan mengirim pesan dari nomor itu. WhatsApp juga bisa memblokir nomor yang dipakai sebagai bot.'],
  ['Apakah HP harus selalu menyala?', 'Tidak. Setelah tertaut, bot berjalan di server. Buka WhatsApp di HP sesekali supaya tautannya tidak diputus WhatsApp.'],
  ['Apa bedanya trial dan paket?', `Fiturnya sama. Saat trial, tulisan di bawah menu dan di stiker tetap memakai nama ${INFO.nama}. Dengan paket, semuanya memakai nama botmu.`],
  ['Bagaimana cara memutuskan bot?', 'Tekan Putuskan WhatsApp di halaman Kendali, atau buka WhatsApp, Setelan, Perangkat Tertaut, lalu keluarkan perangkatnya.'],
  ['Bisakah memakai grup yang sudah ada?', 'Bisa. Masukkan nomor bot ke grup. Jadikan admin bila ingin memakai fitur seperti antilink, kick, dan buka tutup grup.']
];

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

export function halamanDepan(sudahMasuk) {
  const total = INFO.menu.reduce((sum, menu) => sum + menu.jumlah, 0);
  const tujuan = sudahMasuk ? '#/buat' : '#/masuk/daftar';
  const namaKarcis = teks('p', '');
  const obrolan = el('div', { className: 'obrolan' });
  const cetak = (nama) => {
    namaKarcis.textContent = nama || 'Nama botmu';
    obrolan.replaceChildren(...contohMenu(nama || 'Nama botmu', false));
  };
  const form = el('form', {}, isian('nama-depan', 'Nama botmu', { maxLength: 30, autocomplete: 'off', value: S.draf.nama, placeholder: 'contoh: Budi Bot', oninput: (event) => { S.draf.nama = event.target.value; cetak(event.target.value.trim()); } }),
    el('div', { className: 'baris' }, teks('button', 'Buat bot ini'), teks('small', `Gratis ${INFO.trialJam} jam. Cukup satu nomor WhatsApp.`)));
  form.onsubmit = (event) => { event.preventDefault(); location.hash = tujuan; };
  cetak(S.draf.nama.trim());
  const bagian = (kelas, id, ...isi) => el('section', { className: `bagian ${kelas}`, id }, el('div', { className: 'lebar' }, ...isi));
  return [
    el('section', { className: 'muka' }, el('div', { className: 'lebar' },
      el('div', { className: 'susun' }, teks('h1', 'Beri nama, jadilah bot'), teks('p', `${INFO.brand} mengubah nomor WhatsApp-mu menjadi bot dengan nama pilihanmu. Perintah dan grupnya diatur dari HP.`), form),
      el('div', { className: 'cetakan' }, karcis([el('img', { src: '/gambar', alt: `Gambar menu ${INFO.nama}` }), namaKarcis], [teks('small', 'Trial'), teks('div', `${INFO.trialJam} jam`, 'angka'), teks('small', 'Gratis')]), obrolan))),
    bagian('putih', 'fitur', teks('h2', `Cari dari ${total} perintah`), cariPerintah()),
    bagian('samping', 'cara', teks('h2', 'Menyala dalam empat langkah'), el('ol', { className: 'langkah' },
      [['Masuk', 'Bot mengirim kode ke WhatsApp nomormu.'], ['Beri nama', 'Pilih nama bot dan nomor yang dipakai.'], ['Pilih paket', 'Mulai dari trial, atau langsung paket.'], ['Tautkan', 'Masukkan kode 8 digit di WhatsApp, atau scan QR.']]
        .map(([judul, ket]) => el('li', {}, teks('h3', judul), teks('p', ket))))),
    bagian('putih harga-depan', 'harga', teks('h2', 'Harga'), teks('p', `Fitur trial dan paket sama. Bedanya, saat trial tulisan di bawah menu dan stiker memakai nama ${INFO.nama}. Dengan paket, semuanya memakai nama botmu.`),
      el('div', { className: 'harga' }, karcis([teks('h3', 'Trial'), teks('small', `Aktif ${INFO.trialJam} jam, sekali untuk tiap nomor.`)], [teks('div', 'Gratis', 'angka')], 'trial'),
        INFO.paket.map((paket) => karcis([teks('h3', paket.nama), teks('small', 'Nama dan watermark sendiri, bisa diperpanjang.')], [teks('div', paket.harga, 'angka')])))),
    bagian('samping', 'tanya', el('div', { className: 'susun' }, teks('h2', 'Tanya jawab'), el('div', {}, el('a', { className: 'tombol', href: tujuan, textContent: 'Buat bot' }))), el('div', {}, TANYA.map(([tanya, jawab]) => el('details', {}, teks('summary', tanya), teks('p', jawab)))))
  ];
}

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
  const awal = el('form', { className: 'susun' }, ...bidang, el('div', {}, teks('button', kirim)));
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
    const hasil = await api(jalurKode, { ...semuaNilai(awal), untuk });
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

const CARA = [['kode', 'Kode WhatsApp'], ['sandi', 'Kata sandi'], ['daftar', 'Daftar']];

export function halamanMasuk(berhasil, alasan = '') {
  const cara = el('div', { className: 'susun' });
  const tab = el('div', { className: 'tab', role: 'group', 'aria-label': 'Cara masuk' });
  const judul = teks('h1', '');
  const sandi = () => {
    const form = el('form', { className: 'susun' }, isian('siapa', 'Username, email, atau nomor WhatsApp', { required: true, autocomplete: 'username', autocapitalize: 'none' }), isianSandi('sandi', 'Kata sandi'),
      el('div', { className: 'baris' }, teks('button', 'Masuk'), tombol('Lupa kata sandi', () => pilih('lupa'), 'teks')));
    form.onsubmit = (event) => { event.preventDefault(); void jalankan(event.submitter, async () => {
      try {
        berhasil(await api('masuk-sandi', { siapa: nilai(form, 'siapa'), sandi: nilai(form, 'sandi') }));
      } catch (error) {
        sapa('Coba lagi, ya!');
        throw error;
      }
    }); };
    return form;
  };
  // Nomor yang belum terdaftar langsung dibawa ke formulir daftar.
  const keDaftar = (nomor) => { pilih('daftar'); $('nomor').value = nomor; $('nama').focus(); };
  const ISI = { kode: () => formOtp('masuk', berhasil, 'Masuk', { untuk: 'masuk', belumAda: keDaftar }), sandi, daftar: () => formDaftar(berhasil), lupa: () => formLupa(berhasil, keDaftar) };
  const SAPAAN = { kode: 'Cepat log in!', sandi: 'Masih ingat kata sandinya?', daftar: 'Ayo daftar dulu!', lupa: 'Tenang, kita ganti.' };
  const JUDUL = { daftar: 'Buat akun', lupa: 'Ganti kata sandi' };
  const pilih = (id) => {
    judul.textContent = JUDUL[id] || 'Masuk';
    tab.replaceChildren(...CARA.map(([kunci, nama]) => el('button', { type: 'button', textContent: nama, 'aria-pressed': String(kunci === id || (id === 'lupa' && kunci === 'sandi')), onclick: () => pilih(kunci) })));
    cara.replaceChildren(ISI[id]());
    sapa(SAPAAN[id]);
  };
  pilih(Object.hasOwn(ISI, alasan) ? alasan : 'kode');
  return el('div', { className: 'ruang' }, el('div', { className: 'pintu' },
    el('div', { className: 'susun polos-isi' }, judul, PESAN_MASUK[alasan] && catatan(PESAN_MASUK[alasan], 'perlu'), tab, cara,
      INFO.google && el('a', { className: 'tombol polos google', href: '/auth/google' }, gambarSvg(LOGO_GOOGLE, 'currentColor'), 'Lanjutkan dengan Google'),
      teks('p', 'Kode WhatsApp dan kata sandi hanya untuk yang sudah punya akun. Belum punya? Pilih Daftar.'),
      catatan('Nomor yang dijadikan bot tertaut ke server seperti WhatsApp Web. Server bisa membaca dan mengirim pesan dari nomor itu, dan WhatsApp bisa memblokirnya. Pakai nomor cadangan. Tautannya bisa diputus kapan saja dari Perangkat Tertaut.')),
    el('img', { className: 'hias', src: '/gambar', alt: '' })));
}
