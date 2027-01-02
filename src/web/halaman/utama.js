/* global document, location */
/** Dashboard, Terminal, Buat Bot, dan Profil. */
import { INFO, api, baris, catatan, contohMenu, el, isian, jalankan, nilai, panel, pesan, pilihan, samar, tabel, teks, tombol, waktu } from '../alat.js';
import { PAKET, S, botDari, drafBaru, halaman, hitung, kartuBot, keluar, kosong, pilihBot, terima, ubah, wadahHidup, STATUS, tanda } from '../inti.js';

const ribu = (angka) => Number(angka).toLocaleString('id-ID');

export function grafik(harian, ambil) {
  const puncak = Math.max(1, ...harian.map(ambil));
  return el('div', { className: 'grafik' }, harian.map((hari) => {
    const bar = el('i');
    bar.style.height = `${(ambil(hari) / puncak) * 126}px`;
    return el('div', {}, teks('span', ambil(hari)), bar, teks('span', new Date(`${hari.tanggal}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short' })));
  }));
}
export const angka = (nilaiTampil, ket) => panel(teks('small', ket), teks('div', nilaiTampil, 'angka'));

export function dashboard() {
  const sapa = ['Selamat malam', 'Selamat pagi', 'Selamat siang', 'Selamat sore'][[4, 11, 15, 18].filter((jam) => new Date().getHours() >= jam).length % 4];
  const gambar = () => {
    const { data } = S;
    const hasil = [];
    const { pengumuman } = data;
    if (pengumuman && localStorage.getItem('pengumuman') !== String(pengumuman.at)) {
      hasil.push(el('div', { className: 'panel gelap' }, el('div', { className: 'baris ujung' }, teks('p', pengumuman.teks), tombol('Tutup', () => { localStorage.setItem('pengumuman', pengumuman.at); S.perbarui?.(); }))));
    }
    const bot = botDari(S.bot);
    if (!bot) return [...hasil, kosong(`Mulai dengan trial gratis ${INFO.trialJam} jam. Yang dibutuhkan hanya satu nomor WhatsApp.`), layanan(data, null)];
    const isiUkur = el('i');
    isiUkur.style.width = `${Math.min(100, (bot.hariIni / INFO.kuota) * 100)}%`;
    hasil.push(el('div', { className: 'empat' },
      angka((STATUS[bot.status] || [bot.status])[0], 'Status bot'), angka(`${ribu(bot.hariIni)} / ${ribu(INFO.kuota)}`, 'Kuota hari ini'), angka(bot.sampai > data.sekarang ? bot.paket || '-' : 'Tidak aktif', 'Paket'), angka(samar(bot.nomor), 'Nomor bot')),
    el('div', { className: 'dua' },
      panel(teks('h2', 'Pemakaian hari ini'), el('div', { className: 'ukur' }, isiUkur), teks('p', `${ribu(bot.hariIni)} perintah dipakai. Kuota kembali penuh setiap pukul 00.00 WIB.`), bot.sampai > data.sekarang && teks('small', `Masa aktif sampai ${waktu(bot.sampai)}.`)),
      layanan(data, bot)),
    el('div', { className: 'dua' }, panel(teks('h2', '7 hari terakhir'), grafik(bot.pakai.harian, (hari) => hari.jumlah)),
      panel(teks('h2', 'Perintah terlaris'), bot.pakai.teratas.length
        ? el('ul', { className: 'daftar' }, bot.pakai.teratas.map(({ nama, jumlah }) => el('li', { className: 'baris ujung' }, teks('b', `!${nama}`), teks('span', `${ribu(jumlah)} kali`))))
        : teks('p', `Belum ada. Kirim ${bot.prefix}menu ke nomor bot untuk mencoba.`))));
    const perlu = data.bot.filter((item) => STATUS[item.status]?.[1] === 'perlu' || item.order);
    if (perlu.length) hasil.push(teks('h2', 'Perlu tindakan'), ...perlu.map((item) => kartuBot(item, { kendali: false })));
    hasil.push(panel(teks('h2', 'Aksi cepat'), baris([['terminal', 'Terminal'], ['commands', 'Commands'], ['grup', 'Grup & Chat'], ['settings', 'Settings'], ['profil', 'Profil']].map(([id, nama]) => el('a', { className: 'tombol polos', href: `#/${id}`, textContent: nama })))));
    return hasil;
  };
  const wadah = wadahHidup(() => [S.data.bot, S.data.mesin, S.bot, S.data.pengumuman, localStorage.getItem('pengumuman')], gambar);
  halaman(`${sapa}${S.data.akun.username ? `, ${S.data.akun.username}` : ''}`, `Ringkasan bot WhatsApp kamu di ${INFO.brand}.`, pilihBot(S.data.bot, () => S.perbarui?.()), wadah);
  hitung();
}
function layanan(data, bot) {
  const butir = (nama, baik, label) => el('li', { className: 'baris ujung' }, teks('b', nama), tanda(label, baik ? 'nyala' : 'perlu'));
  return panel(teks('h2', 'Status layanan'), el('ul', { className: 'daftar' }, butir('Bot Engine', data.mesin, data.mesin ? 'Berjalan' : 'Menunggu'),
    butir('Koneksi WhatsApp', bot?.status === 'aktif', bot?.status === 'aktif' ? 'Terhubung' : 'Idle'), butir('API v1', true, 'Siap')));
}

export function terminal() {
  const log = el('div', { className: 'log', tabIndex: 0, role: 'log', 'aria-label': 'Log aktivitas bot' });
  const wadahLog = el('div', { className: 'susun' });
  const muatLog = async (button) => {
    if (!S.bot) return;
    const list = await jalankan(button, () => api(`log?nomor=${S.bot}`));
    if (!list) return;
    log.replaceChildren(...(list.length ? list.map((item) => el('div', { className: item.level }, el('time', {}, new Date(item.at).toLocaleTimeString('id-ID')), ` ${item.pesan}`)) : ['Belum ada catatan.']));
  };
  const gambar = (list) => {
    if (!list.length) return kosong('Slot bot kamu muncul di sini.');
    return list.map((bot) => kartuBot(bot));
  };
  const hidup = wadahHidup(() => S.data.bot, gambar);
  if (S.data.bot.length) {
    const pilih = pilihBot(S.data.bot, () => void muatLog());
    wadahLog.append(panel(el('div', { className: 'baris ujung' }, teks('h2', 'Log aktivitas'), baris(tombol('Muat ulang', muatLog), tombol('Bersihkan', async (b) => { if (await jalankan(b, () => api('atur/log-bersih', { nomor: S.bot }))) void muatLog(); }))), pilih || '', log));
    void muatLog();
  }
  halaman('Terminal', `${S.data.bot.length} dari ${INFO.maksBot} slot terpakai.`, baris(el('a', { className: 'tombol', href: '#/buat', textContent: 'Buat bot baru' })), hidup, wadahLog);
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
    const form = el('form', { className: 'panel geser' });
    const kembali = tombol('Kembali', () => pindah(draf().langkah - 1));
    const contoh = el('div', { className: 'susun' });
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
      form.append(teks('h2', 'Cara menyambungkan'), pilihan('cara', [{ id: 'kode', judul: 'Kode pairing 8 digit', ket: 'Cukup satu HP' }, { id: 'qr', judul: 'Scan QR', ket: 'Buka web ini di layar lain' }], draf().cara),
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
      wadah.replaceChildren(tahap, hidup, baris(el('a', { className: 'tombol', href: '#/terminal', textContent: 'Selesai' }), tombol('Buat bot lain', () => { S.draf = drafBaru(); buat(); })));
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
  const { akun, nomor, bot, sekarang } = S.data;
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
  halaman('Profil', 'Data akun dan cara masuk.',
    el('div', { className: 'panel' }, baris(el('div', { className: 'avatar', 'aria-hidden': 'true' }, (akun.username || INFO.brand)[0].toUpperCase()), el('div', { className: 'rapat' }, teks('h2', akun.username || 'Belum ada username'), teks('span', akun.email || samar(nomor), 'ket')), tanda({ owner: 'Owner', admin: 'Admin', user: 'User' }[akun.peran], 'nyala')),
      tabel(['Nomor WhatsApp', 'Bot', 'Paket aktif', 'Bergabung'], [[samar(nomor), `${bot.length} dari ${INFO.maksBot}`, aktif.length ? [...new Set(aktif.map((item) => item.paket))].join(', ') : 'Tidak ada', waktu(akun.dibuat, false)]], '')),
    el('div', { className: 'dua' },
      el('form', { className: 'panel', onsubmit: kirim('akun/username', (f) => ({ username: nilai(f, 'username') }), 'Username disimpan.') }, teks('h2', 'Username'), isian('username', 'Username', { value: akun.username, required: true, minLength: 3, maxLength: 30, autocomplete: 'username' }, '3 sampai 30 karakter. Bisa dipakai untuk masuk dengan kata sandi.'), el('div', {}, teks('button', 'Simpan username'))),
      el('form', { className: 'panel', onsubmit: kirim('akun/sandi', (f) => ({ lama: nilai(f, 'sandi-lama'), baru: nilai(f, 'sandi-baru') }), 'Kata sandi disimpan.') }, teks('h2', akun.sandi ? 'Ganti kata sandi' : 'Buat kata sandi'), akun.sandi && isian('sandi-lama', 'Kata sandi lama', { type: 'password', required: true, autocomplete: 'current-password' }), isian('sandi-baru', 'Kata sandi baru', { type: 'password', required: true, minLength: 8, autocomplete: 'new-password' }, 'Minimal 8 karakter.'), el('div', {}, teks('button', 'Simpan kata sandi'))),
      (INFO.google || akun.google) && panel(teks('h2', 'Akun Google'), teks('p', akun.google ? `Terhubung ke ${akun.email}.` : 'Hubungkan supaya bisa masuk dengan satu tekan.'),
        baris(akun.google ? tombol('Lepaskan Google', (b) => jalankan(b, async () => { terima(await api('akun/lepas-google', {})); pesan('Akun Google dilepas.'); profil(); })) : el('a', { className: 'tombol', href: '/auth/google?hubungkan=1', textContent: 'Hubungkan Google' }))),
      panel(teks('h2', 'Token API'), teks('p', 'Dipakai untuk menghubungkan aplikasi lain. Token baru menggantikan yang lama.'), wadahToken, baris(tombol(akun.token ? 'Ganti token' : 'Buat token', (b) => jalankan(b, async () => { const baru = await api('akun/token', {}); terima(baru); tampilToken(baru.token); })), el('a', { href: '#/docs', textContent: 'Dokumentasi API' }))),
      panel(teks('h2', 'Keluar'), teks('p', 'Keluar dari web tidak mematikan bot.'), baris(tombol('Logout', (b) => jalankan(b, async () => { await api('keluar', {}); keluar(); }), ''), tombol('Keluar dari semua perangkat', (b) => jalankan(b, async () => { await api('keluar-semua', {}); keluar(); }))))));
}

/** Akun Google baru: nomor WhatsApp harus dibuktikan sekali sebelum bisa membuat bot. */
export function hubungkanNomor(formOtp) {
  halaman('Hubungkan nomor WhatsApp', `Kamu masuk sebagai ${S.data.akun.email}. Nomor WhatsApp dibutuhkan sebagai pemilik bot, cukup sekali.`,
    el('div', { className: 'dua' }, panel(formOtp('hubungkan-nomor', (baru) => { terima(baru); location.hash = '#/dashboard'; }, 'Hubungkan')), el('div', { className: 'panel gelap' }, teks('h2', 'Kenapa perlu nomor?'), teks('p', 'Bot, paket, dan pembayaran dicatat atas nomor pemiliknya. Kalau nomormu sudah pernah dipakai di sini, botnya langsung muncul.'))));
}
