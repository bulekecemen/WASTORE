/* global document, location */
/** Beranda, Kendali, Buat bot, dan Profil. */
import { INFO, api, baris, catatan, contohMenu, el, isian, isianSandi, jalankan, karcis, nilai, panel, pesan, pilihan, saklar, samar, tabel, teks, tombol, waktu } from '../alat.js';
import { aturEfek, efekHidup, hujan } from '../gerak.js';
import { PAKET, S, botDari, drafBaru, halaman, hitung, jadibot, kartuBot, keluar, kosong, pilihBot, terima, ubah, wadahHidup, STATUS, tanda, tandaBot } from '../inti.js';

const ribu = (angka) => Number(angka).toLocaleString('id-ID');

/** Tujuh baris, satu per hari. Hari ini diberi warna utama. */
export function grafik(harian, ambil) {
  const puncak = Math.max(1, ...harian.map(ambil));
  return el('ul', { className: 'grafik' }, harian.map((hari) => {
    const batang = el('i');
    batang.style.width = `${(ambil(hari) / puncak) * 100}%`;
    return el('li', {}, teks('span', new Date(`${hari.tanggal}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short' })), batang, teks('span', ribu(ambil(hari))));
  }));
}
export const angka = (nilaiTampil, ket) => panel(teks('small', ket), teks('div', nilaiTampil, 'angka'));

/** Sisa masa aktif dalam satuan yang paling mudah dibaca: [angka, satuan]. */
function sisa(ms) {
  const jam = ms / 3_600_000;
  return jam >= 48 ? [Math.floor(jam / 24), 'hari lagi'] : jam >= 1 ? [Math.floor(jam), 'jam lagi'] : [Math.max(1, Math.ceil(jam * 60)), 'menit lagi'];
}

/** Karcis besar: satu bot, kuotanya, dan sisa masa aktifnya. */
function karcisBot(bot, data) {
  const isiUkur = el('i');
  isiUkur.style.width = `${Math.min(100, (bot.hariIni / INFO.kuota) * 100)}%`;
  if (bot.utama) {
    const utama = karcis([tandaBot(bot), teks('h2', bot.nama), bot.telepon && teks('small', samar(bot.telepon)), teks('p', `${ribu(bot.hariIni)} perintah hari ini`)], [teks('small', 'Masa aktif'), teks('b', 'Tanpa batas')], 'besar');
    utama.prepend(hujan());
    return utama;
  }
  const aktif = bot.sampai > data.sekarang;
  const [jumlah, satuan] = aktif ? sisa(bot.sampai - data.sekarang) : ['0', 'hari'];
  const node = karcis([tandaBot(bot), teks('h2', bot.nama), teks('small', samar(bot.nomor)), el('div', { className: 'ukur' }, isiUkur), teks('small', `${ribu(bot.hariIni)} dari ${ribu(INFO.kuota)} perintah hari ini`)],
    [teks('small', aktif ? bot.paket || 'Paket' : 'Tidak aktif'), teks('div', jumlah, 'angka'), teks('b', satuan)], 'besar');
  node.prepend(hujan());
  return node;
}

export function beranda() {
  const gambar = () => {
    const { data } = S;
    const hasil = [];
    if (!data.mesin) hasil.push(catatan('Mesin bot belum siap. Bot bisa dibuat setelah server selesai menyala.', 'perlu'));
    const bot = botDari(S.bot);
    if (!bot) return [...hasil, kosong(`Mulai dengan trial gratis ${INFO.trialJam} jam. Yang dibutuhkan hanya satu nomor WhatsApp.`)];
    hasil.push(karcisBot(bot, data));
    const perlu = data.bot.filter((item) => STATUS[item.status]?.[1] === 'perlu' || item.order);
    if (perlu.length) hasil.push(teks('h2', 'Selesaikan dulu'), ...perlu.map((item) => kartuBot(item, { kendali: false })));
    hasil.push(el('div', { className: 'timpang' }, panel(teks('h2', 'Perintah dipakai minggu ini'), grafik(bot.pakai.harian, (hari) => hari.jumlah), !bot.utama && teks('small', 'Kuota kembali penuh setiap pukul 00.00 WIB.')),
      panel(teks('h2', 'Paling sering'), bot.pakai.teratas.length
        ? el('ul', { className: 'daftar' }, bot.pakai.teratas.map(({ nama, jumlah }) => el('li', { className: 'baris ujung' }, teks('b', `!${nama}`), teks('span', `${ribu(jumlah)} kali`))))
        : teks('p', `Belum ada. Kirim ${bot.prefix}menu ke nomor bot untuk mencoba.`))));
    return hasil;
  };
  const wadah = wadahHidup(() => [S.data.bot, S.data.mesin, S.bot], gambar);
  const panggilan = S.data.akun.nama.split(' ')[0] || S.data.akun.username;
  halaman(panggilan ? `Halo, ${panggilan}` : 'Halo', '', pilihBot(S.data.bot, () => S.perbarui?.()), wadah);
  hitung();
}

export function kendali() {
  const log = el('div', { className: 'log', tabIndex: 0, role: 'log', 'aria-label': 'Log aktivitas bot' });
  const wadahLog = el('div', { className: 'susun' });
  const muatLog = async (button) => {
    wadahLog.hidden = Boolean(botDari(S.bot)?.utama);
    if (!S.bot || wadahLog.hidden) return;
    const list = await jalankan(button, () => api(`log?nomor=${S.bot}`));
    if (!list) return;
    log.replaceChildren(...(list.length ? list.map((item) => el('div', { className: item.level }, el('time', {}, new Date(item.at).toLocaleTimeString('id-ID')), ` ${item.pesan}`)) : ['Belum ada catatan.']));
  };
  const gambar = (list) => {
    if (!list.length) return kosong('Bot yang kamu buat muncul di sini.');
    return list.map((bot) => kartuBot(bot));
  };
  const hidup = wadahHidup(() => S.data.bot, gambar);
  if (jadibot().length) {
    if (!jadibot().some((bot) => bot.nomor === S.bot)) S.bot = jadibot()[0].nomor;
    const pilih = pilihBot(jadibot(), () => void muatLog());
    wadahLog.append(panel(el('div', { className: 'baris ujung' }, teks('h2', 'Catatan aktivitas'), baris(tombol('Muat ulang', muatLog), tombol('Bersihkan', async (b) => { if (await jalankan(b, () => api('atur/log-bersih', { nomor: S.bot }))) void muatLog(); }))), pilih || '', log));
    void muatLog();
  }
  halaman('Kendali', `${jadibot().length} dari ${INFO.maksBot} jadibot terpakai.`, baris(el('a', { className: 'tombol', href: '#/buat', textContent: 'Buat bot baru' })), hidup, wadahLog);
  hitung();
}

export function buat() {
  const LANGKAH = ['Data bot', 'Paket', 'Metode', 'Sambungkan'];
  const draf = () => S.draf;
  if (!draf().nomor) draf().nomor = S.data.nomor;
  const wadah = el('div', { className: 'susun' });
  const pindah = (langkah) => { draf().langkah = langkah; gambar(); };
  const gambar = () => {
    S.perbarui = null;
    const tahap = el('ol', { className: 'tahap' }, LANGKAH.map((nama, index) => {
      const item = el('li', { className: index + 1 < draf().langkah ? 'lewat' : '' }, nama);
      if (index + 1 === draf().langkah) item.setAttribute('aria-current', 'step');
      return item;
    }));
    const form = el('form', { className: 'panel' });
    const kembali = tombol('Kembali', () => pindah(draf().langkah - 1));
    const contoh = el('div', { className: 'obrolan' });
    const segarContoh = () => contoh.replaceChildren(...contohMenu(draf().nama.trim(), draf().paket === 'trial'), teks('small', draf().paket === 'trial' ? `Saat trial, tulisan di bawah menu dan di stiker tetap ${INFO.nama}.` : 'Dengan paket, tulisan di bawah menu dan di stiker ikut nama botmu.'));
    if (draf().langkah === 1) {
      form.append(teks('h2', 'Siapkan nama dan nomor'), isian('nama', 'Nama bot', { value: draf().nama, maxLength: 30, placeholder: INFO.nama, autocomplete: 'off', oninput: (event) => { draf().nama = event.target.value; segarContoh(); } }, 'Bisa diganti kapan saja.'),
        isian('nomor-bot', 'Nomor yang dijadikan bot', { type: 'tel', value: draf().nomor, required: true }, `Pemilik bot: ${S.data.nomor}`), el('div', {}, teks('button', 'Lanjut')));
      form.onsubmit = (event) => { event.preventDefault(); draf().nomor = nilai(form, 'nomor-bot'); pindah(2); };
    } else if (draf().langkah === 2) {
      form.append(teks('h2', 'Pilih paket'), pilihan('paket', [{ id: 'trial', judul: `Trial ${INFO.trialJam} jam`, ket: 'Gratis, sekali' }, ...PAKET], draf().paket), teks('small', 'Paket berbayar dibayar setelah nomor tertaut.'), baris(teks('button', 'Lanjut'), kembali));
      form.onchange = () => { draf().paket = nilai(form, 'paket'); segarContoh(); };
      form.onsubmit = (event) => { event.preventDefault(); pindah(3); };
    } else if (draf().langkah === 3) {
      form.append(teks('h2', 'Cara menyambungkan'), pilihan('cara', [{ id: 'kode', judul: 'Kode 8 digit', ket: 'Cukup satu HP' }, { id: 'qr', judul: 'Scan QR', ket: 'Buka web ini di layar lain' }], draf().cara),
        el('label', { className: 'setuju' }, el('input', { type: 'checkbox', required: true }), el('span', {}, `Nomor ${draf().nomor} milik saya. Saya tahu server bisa membaca dan mengirim pesan dari nomor ini, dan WhatsApp bisa memblokirnya.`)),
        baris(teks('button', 'Sambungkan'), kembali));
      form.onchange = () => { draf().cara = nilai(form, 'cara'); };
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (await ubah(event.submitter, 'mulai', { nomor: draf().nomor, nama: draf().nama, paket: draf().paket, cara: draf().cara })) pindah(4);
      };
    } else {
      const angkaNomor = draf().nomor.replace(/\D/g, '').replace(/^0/, '62');
      const hidup = wadahHidup(() => botDari(angkaNomor) || null, (item) => (item ? kartuBot(item, { kendali: false }) : teks('p', 'Bot tidak ditemukan. Ulangi dari awal.')));
      wadah.replaceChildren(tahap, hidup, baris(el('a', { className: 'tombol', href: '#/kendali', textContent: 'Selesai' }), tombol('Buat bot lain', () => { S.draf = drafBaru(); buat(); })));
      hitung();
      return;
    }
    segarContoh();
    wadah.replaceChildren(tahap, el('div', { className: 'dua' }, form, panel(teks('h2', 'Tampilannya nanti'), contoh)));
  };
  halaman('Buat bot', 'Empat langkah, selesai dalam beberapa menit.', wadah);
  gambar();
}

export function profil() {
  const { akun, nomor, sekarang } = S.data;
  const bot = jadibot();
  const aktif = bot.filter((item) => item.sampai > sekarang);
  const kirim = (jalur, ambil, sukses) => (event) => {
    event.preventDefault();
    void jalankan(event.submitter, async () => {
      const baru = await api(jalur, ambil(event.target));
      terima(baru);
      pesan(sukses);
      profil();
      if (baru.token) tampilToken(baru.token);
    });
  };
  const wadahToken = el('div', { className: 'susun' });
  const tampilToken = (token) => {
    const kotak = document.getElementById('token-baru');
    kotak?.replaceChildren(catatan('Salin token ini sekarang. Setelah halaman ditutup, token tidak bisa dilihat lagi.', 'perlu'), teks('p', token, 'token'));
  };
  wadahToken.id = 'token-baru';
  const sakelarEfek = saklar('Efek gerak', 'Hujan neon, karcis miring, dan animasi. Matikan kalau HP terasa berat.', efekHidup(), (nyala) => aturEfek(nyala));
  sakelarEfek.kotak.dataset.sakelarEfek = '';
  halaman('Profil', 'Data akun dan cara masuk.',
    el('div', { className: 'panel' }, baris(el('div', { className: 'avatar', 'aria-hidden': 'true' }, (akun.nama || akun.username || INFO.brand)[0].toUpperCase()), el('div', { className: 'rapat' }, teks('h2', akun.nama || akun.username || 'Belum ada nama'), teks('span', akun.username ? `@${akun.username}` : akun.email || samar(nomor), 'ket')), tanda({ owner: 'Owner', admin: 'Admin', user: 'Pengguna' }[akun.peran], 'nyala')),
      tabel(['Nomor WhatsApp', 'Bot', 'Paket aktif', 'Bergabung'], [[samar(nomor), `${bot.length} dari ${INFO.maksBot}`, aktif.length ? [...new Set(aktif.map((item) => item.paket))].join(', ') : 'Tidak ada', waktu(akun.dibuat, false)]], '')),
    el('div', { className: 'dua' },
      el('form', { className: 'panel', onsubmit: kirim('akun/profil', (f) => ({ nama: nilai(f, 'nama-akun'), username: nilai(f, 'username'), email: nilai(f, 'email') }), 'Data diri disimpan.') }, teks('h2', 'Data diri'),
        isian('nama-akun', 'Nama', { value: akun.nama, required: true, minLength: 2, maxLength: 60, autocomplete: 'name' }),
        isian('username', 'Username', { value: akun.username, required: true, minLength: 3, maxLength: 30, autocomplete: 'username', autocapitalize: 'none' }, '3 sampai 30 karakter: huruf, angka, titik, atau garis bawah.'),
        isian('email', 'Email', { type: 'email', value: akun.email, maxLength: 200, autocomplete: 'email', disabled: akun.google }, akun.google ? 'Mengikuti akun Google yang terhubung.' : 'Bisa dipakai untuk masuk dengan kata sandi.'), el('div', {}, teks('button', 'Simpan data diri'))),
      el('form', { className: 'panel', onsubmit: kirim('akun/sandi', (f) => ({ lama: nilai(f, 'sandi-lama'), baru: nilai(f, 'sandi-baru') }), 'Kata sandi disimpan.') }, teks('h2', akun.sandi ? 'Ganti kata sandi' : 'Buat kata sandi'), akun.sandi && isianSandi('sandi-lama', 'Kata sandi lama'), isianSandi('sandi-baru', 'Kata sandi baru', { minLength: 8, autocomplete: 'new-password' }, 'Minimal 8 karakter.'), el('div', {}, teks('button', 'Simpan kata sandi'))),
      el('form', { className: 'panel', onsubmit: kirim('akun/dua-langkah', (f) => ({ nyala: !akun.dua, sandi: nilai(f, 'sandi-dua') }), akun.dua ? 'Verifikasi dua langkah dimatikan.' : 'Verifikasi dua langkah menyala.') }, el('div', { className: 'baris ujung' }, teks('h2', 'Verifikasi dua langkah'), tanda(akun.dua ? 'Menyala' : 'Mati', akun.dua ? 'nyala' : '')),
        teks('p', 'Setelah kata sandi benar, kode dari WhatsApp juga diminta. Orang yang tahu kata sandimu tetap tidak bisa masuk.'),
        teks('small', 'Kode dikirim oleh bot, jadi bot harus tersambung ke WhatsApp saat kamu masuk dengan kata sandi.'),
        akun.dua && isianSandi('sandi-dua', 'Kata sandi, untuk mematikan'), akun.sandi ? el('div', {}, teks('button', akun.dua ? 'Matikan' : 'Nyalakan')) : teks('p', 'Buat kata sandi dulu. Tanpa kata sandi, akunmu sudah selalu memakai kode WhatsApp.')),
      (INFO.google || akun.google) && panel(teks('h2', 'Akun Google'), teks('p', akun.google ? `Terhubung ke ${akun.email}.` : 'Hubungkan supaya bisa masuk dengan satu tekan.'),
        baris(akun.google ? tombol('Lepaskan Google', (b) => jalankan(b, async () => { terima(await api('akun/lepas-google', {})); pesan('Akun Google dilepas.'); profil(); })) : el('a', { className: 'tombol', href: '/auth/google?hubungkan=1', textContent: 'Hubungkan Google' }))),
      panel(teks('h2', 'Token API'), teks('p', 'Dipakai untuk menghubungkan aplikasi lain. Token baru menggantikan yang lama.'), wadahToken, baris(tombol(akun.token ? 'Ganti token' : 'Buat token', (b) => jalankan(b, async () => { const baru = await api('akun/token', {}); terima(baru); tampilToken(baru.token); })), el('a', { href: '#/api', textContent: 'Cara memakai API' }))),
      panel(teks('h2', 'Tampilan'), sakelarEfek),
      panel(teks('h2', 'Keluar'), teks('p', 'Keluar dari web tidak mematikan bot.'), baris(tombol('Keluar', (b) => jalankan(b, async () => { await api('keluar', {}); keluar(); }), ''), tombol('Keluar dari semua perangkat', (b) => jalankan(b, async () => { await api('keluar-semua', {}); keluar(); }))))));
}

/** Akun Google baru: nomor WhatsApp harus dibuktikan sekali sebelum bisa membuat bot. */
export function hubungkanNomor(formOtp) {
  halaman('Hubungkan nomor WhatsApp', `Kamu masuk sebagai ${S.data.akun.email}. Nomor WhatsApp dibutuhkan sebagai pemilik bot, cukup sekali.`,
    el('div', { className: 'dua' }, panel(formOtp('hubungkan-nomor', (baru) => { terima(baru); location.hash = '#/beranda'; }, 'Hubungkan')), el('div', { className: 'panel gelap' }, teks('h2', 'Kenapa perlu nomor?'), teks('p', 'Bot, paket, dan pembayaran dicatat atas nomor pemiliknya. Kalau nomormu sudah pernah dipakai di sini, botnya langsung muncul.'))));
}
