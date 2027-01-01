/* global document, window, location, confirm */
/** Dashboard jadibot: beranda, bot, pembuatan bot, grup, tagihan, perintah, akun, dan halaman owner. */
import { $, INFO, api, contohMenu, dialog, el, isian, jalankan, nilai, panel, pasangKeluar, pesan, pilihan, teks, tombol, waktu } from './alat.js';
import { denganTransisi, hidupkanDalam, hidupkanDepan, ledakan } from './gerak.js';
import { halamanDepan, halamanMasuk } from './landing.js';

const IKON = {
  beranda: 'M3 11 12 3l9 8v10h-6v-6H9v6H3z',
  bot: 'M5 8h14v11H5zM12 8V4M9 13h.01M15 13h.01M2 12v4M22 12v4',
  buat: 'M12 4v16M4 12h16',
  grup: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 20v-2c0-3 3-4 6-4s6 1 6 4v2M16 5a3 3 0 0 1 0 6M18 14c2 .5 4 1.600 4 4v2',
  akun: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-5 4-6 8-6s8 1 8 6'
};
const MENU = [['beranda', 'Beranda'], ['bot', 'Bot'], ['buat', 'Buat'], ['grup', 'Grup'], ['tagihan', 'Tagihan', true], ['perintah', 'Perintah', true], ['akun', 'Akun'], ['admin', 'Owner', true]];
const STATUS = {
  aktif: ['Menyala', 'nyala'], menyambung: ['Menyambung', ''], menautkan: ['Menunggu ditautkan', 'perlu'], 'belum-tertaut': ['Belum ditautkan', 'perlu'],
  'pilih-paket': ['Pilih paket', 'perlu'], berhenti: ['Dihentikan', ''], dihentikan: ['Dihentikan owner', ''], habis: ['Masa aktif habis', 'perlu'], belum: ['Belum aktif', '']
};
const PAKET = INFO.paket.map((paket) => ({ id: paket.id, judul: paket.nama, ket: paket.harga }));

let data = null;
let selisih = 0;
let jeda = 0;
let perbarui = null; // dipanggil setiap data baru datang, selama halamannya terbuka
let buktiNomor = '';
let draf = { langkah: 1, nama: '', nomor: '', paket: 'trial', cara: 'kode' };
let grupBot = '';
let baruTimer = 0;

const isi = (...nodes) => $('isi').replaceChildren(...nodes.flat());
const halaman = (judul, ...nodes) => isi(el('div', { className: 'lebar ruang' }, teks('h1', judul), ...nodes));
const rangka = () => [teks('small', 'Memuat.'), ...[1, 2, 3].map(() => el('div', { className: 'rangka', 'aria-hidden': 'true' }))];
const tanda = (label, warna = '') => el('span', { className: `tanda ${warna}` }, teks('span', label));
const botDari = (nomor) => data?.bot.find((bot) => bot.nomor === nomor);

function keluar() {
  data = null;
  clearTimeout(jeda);
  draf = { langkah: 1, nama: '', nomor: '', paket: 'trial', cara: 'kode' };
  if (!['', '/', '/masuk', '/fitur'].includes(location.hash.slice(1))) location.hash = '#/masuk';
  else buka();
}
pasangKeluar(() => { if (data) keluar(); });

function atur() {
  clearTimeout(jeda);
  if (!data) return;
  const cepat = data.bot.some((bot) => ['menautkan', 'menyambung'].includes(bot.status));
  jeda = setTimeout(segarkan, cepat ? 2500 : data.bot.some((bot) => bot.order?.otomatis) ? 5000 : 15000);
}
async function segarkan() {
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
function terima(baru) {
  for (const bot of baru.bot) {
    if (bot.status === 'aktif' && ['menautkan', 'pilih-paket'].includes(botDari(bot.nomor)?.status)) {
      pesan(`${bot.nama} sudah menyala.`);
      ledakan('Bot menyala!');
    }
  }
  data = baru;
  selisih = baru.sekarang - Date.now();
  perbarui?.();
  atur();
}
const ubah = (button, jalur, body, sukses) => jalankan(button, async () => {
  terima(await api(jalur, body));
  if (sukses) pesan(sukses);
  return true;
});

/** Gambar ulang wadah hanya bila datanya berubah, supaya QR dan fokus tidak berkedip. */
function wadahHidup(ambil, gambar) {
  const wadah = el('div', { className: 'susun' });
  let terakhir = '';
  const segar = () => {
    const nilaiBaru = ambil();
    const kunci = JSON.stringify(nilaiBaru, (key, value) => (key === 'tunggu' ? Math.ceil(value / 60000) : value));
    if (kunci !== terakhir) {
      terakhir = kunci;
      wadah.replaceChildren(...[gambar(nilaiBaru)].flat().filter(Boolean));
    }
    hitung();
  };
  perbarui = segar;
  segar();
  return wadah;
}
function hitung() {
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
function tagihanBot(bot) {
  const { order } = bot;
  if (!order) return [];
  const nama = ` untuk ${order.paket}`;
  if (order.otomatis) {
    return [el('div', {}, el('p', {}, teks('b', `Bayar ${order.harga}`), `${nama} dengan QRIS. Nominal di aplikasi bisa ditambah biaya layanan. Paket aktif otomatis setelah pembayaran masuk.`), teks('small', `ID order: ${order.id}`)),
      el('img', { className: 'qr', alt: `QRIS untuk membayar ${order.paket}`, src: `/api/qris?nomor=${bot.nomor}&v=${order.id}` }),
      order.link && el('a', { href: order.link, target: '_blank', rel: 'noopener noreferrer', textContent: 'Buka halaman pembayaran' })];
  }
  if (order.bukti) return [teks('p', `Bukti pembayaran ${order.paket} (${order.harga}) sedang diperiksa owner.`)];
  return [el('div', {}, el('p', {}, teks('b', `Bayar ${order.harga}`), `${nama}. ${INFO.caraBayar}`), teks('small', `ID order: ${order.id}`)),
    el('div', {}, tombol('Kirim foto bukti', () => { buktiNomor = bot.nomor; $('berkas').value = ''; $('berkas').click(); }, ''))];
}
function beli(bot) {
  const isian2 = el('div', { className: 'susun' }, teks('p', `Untuk ${bot.nama} (${bot.nomor})`), pilihan('beli', PAKET, PAKET[0]?.id),
    INFO.otomatis && el('fieldset', {}, teks('legend', 'Cara bayar'), pilihan('metode', [{ id: 'auto', judul: 'QRIS', ket: 'Aktif otomatis' }, { id: 'manual', judul: 'Transfer', ket: 'Dicek owner' }], 'auto')));
  dialog('Pilih paket', isian2, 'Buat tagihan', async (form) => {
    terima(await api('pesan', { nomor: bot.nomor, paket: nilai(form, 'beli'), metode: nilai(form, 'metode') || 'manual' }));
    location.hash = '#/bot';
    return true;
  });
}
function kartu(bot) {
  const [label, warna] = STATUS[bot.status] || [bot.status, ''];
  const berjalan = bot.sampai > data.sekarang;
  const aksi = [];
  if (bot.status === 'menautkan' && bot.tautan?.mode !== 'restore') aksi.push(tombol('Batalkan', (b) => ubah(b, 'batal', { nomor: bot.nomor }, 'Penautan dibatalkan.')));
  if (bot.status === 'belum-tertaut' && !bot.tunggu) aksi.push(tombol('Tautkan dengan kode', (b) => ubah(b, 'mulai', { nomor: bot.nomor, cara: 'kode' }), ''), tombol('Pakai QR', (b) => ubah(b, 'mulai', { nomor: bot.nomor, cara: 'qr' })));
  if (bot.status === 'pilih-paket' && bot.bolehTrial) aksi.push(tombol(`Mulai trial ${INFO.trialJam} jam`, (b) => ubah(b, 'mulai', { nomor: bot.nomor, paket: 'trial' }), ''));
  if (bot.status === 'berhenti') aksi.push(tombol('Nyalakan', (b) => ubah(b, 'nyalakan', { nomor: bot.nomor }, 'Bot dinyalakan.'), ''));
  if (['belum', 'habis'].includes(bot.status) && bot.bolehTrial) aksi.push(tombol('Lanjut buat bot', () => { draf = { ...draf, langkah: 1, nomor: bot.nomor, nama: bot.nama === INFO.nama ? '' : bot.nama }; location.hash = '#/buat'; }, ''));
  if (!bot.order?.bukti && !['menautkan', 'dihentikan'].includes(bot.status) && PAKET.length) aksi.push(tombol(berjalan && !bot.trial ? 'Perpanjang' : bot.order ? 'Ganti paket' : 'Beli paket', () => beli(bot)));
  if (bot.status === 'aktif') aksi.push(tombol('Atur grup', () => { grupBot = bot.nomor; location.hash = '#/grup'; }));
  aksi.push(tombol('Ganti nama', () => dialog('Ganti nama bot', isian('nama-baru', 'Nama baru', { value: bot.nama, maxLength: 30 }, `Selama trial, watermark tetap ${INFO.nama}.`), 'Simpan', async (form) => {
    terima(await api('nama', { nomor: bot.nomor, nama: nilai(form, 'nama-baru') }));
    pesan('Nama bot diganti.');
    return true;
  })));
  if (['aktif', 'menyambung'].includes(bot.status)) aksi.push(tombol('Hentikan', (b) => confirm(`Hentikan ${bot.nama}? Masa aktifnya tetap berjalan.`) && ubah(b, 'hentikan', { nomor: bot.nomor }, 'Bot dihentikan.')));
  return el('article', { className: 'panel' },
    el('div', { className: 'baris ujung' }, teks('h2', bot.nama), tanda(label, warna)),
    el('p', {}, `Nomor ${bot.nomor}`, bot.paket && `, ${bot.paket}`, berjalan && `, aktif sampai ${waktu(bot.sampai)}`),
    bot.status === 'aktif' && el('p', {}, 'Kirim ', teks('b', `${bot.prefix}menu`), ` ke nomor bot untuk mulai. Watermark: ${bot.watermark}`),
    bot.status === 'menyambung' && teks('p', 'Bot sedang menyambung ke WhatsApp.'),
    bot.status === 'dihentikan' && teks('p', 'Hubungi owner untuk menyalakannya lagi.'),
    bot.tunggu > 0 && teks('p', `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(bot.tunggu / 60000)} menit.`),
    ...tautan(bot), ...tagihanBot(bot), el('div', { className: 'baris' }, aksi));
}
const kosong = (kalimat) => el('div', { className: 'panel gelap' }, teks('h2', 'Belum ada bot'), teks('p', kalimat), el('div', {}, el('a', { className: 'tombol', href: '#/buat', textContent: 'Buat bot' })));

// ---------- Halaman ----------
function beranda() {
  const gambar = () => {
    const { bot, pengumuman } = data;
    const hasil = [];
    if (pengumuman && localStorage.getItem('pengumuman') !== String(pengumuman.at)) {
      hasil.push(el('div', { className: 'baris ujung' }, teks('div', pengumuman.teks, 'balon'), tombol('Tutup', () => { localStorage.setItem('pengumuman', pengumuman.at); gambarUlang(); }, 'teks')));
    }
    if (!bot.length) return [...hasil, kosong(`Mulai dengan trial gratis ${INFO.trialJam} jam. Yang dibutuhkan hanya satu nomor WhatsApp.`)];
    const harian = (bot[0].pakai.harian || []).map(({ tanggal }, index) => ({ tanggal, jumlah: bot.reduce((sum, item) => sum + item.pakai.harian[index].jumlah, 0) }));
    const puncak = Math.max(1, ...harian.map((hari) => hari.jumlah));
    const teratas = new Map();
    for (const item of bot) for (const { nama, jumlah } of item.pakai.teratas) teratas.set(nama, (teratas.get(nama) || 0) + jumlah);
    const aktif = bot.filter((item) => item.sampai > data.sekarang).sort((a, b) => a.sampai - b.sampai);
    const angka = (nilaiTampil, ket) => el('div', {}, teks('div', nilaiTampil, 'angka'), teks('small', ket));
    hasil.push(el('div', { className: 'angka-besar' },
      angka(`${bot.filter((item) => item.status === 'aktif').length} / ${bot.length}`, 'bot menyala'),
      angka(harian.reduce((sum, hari) => sum + hari.jumlah, 0).toLocaleString('id-ID'), 'perintah dipakai 7 hari ini'),
      angka(aktif[0] ? (aktif[0].sampai - data.sekarang < 172800000 ? `${Math.ceil((aktif[0].sampai - data.sekarang) / 3600000)} jam` : `${Math.ceil((aktif[0].sampai - data.sekarang) / 86400000)} hari`) : '0', 'sisa masa aktif terdekat')));
    const batang = harian.map((hari) => {
      const bar = el('i');
      bar.style.height = `${(hari.jumlah / puncak) * 130}px`;
      return el('div', {}, teks('span', hari.jumlah), bar, teks('span', new Date(`${hari.tanggal}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short' })));
    });
    hasil.push(el('div', { className: 'dua' }, panel(teks('h2', 'Pemakaian harian'), el('div', { className: 'grafik' }, batang)),
      panel(teks('h2', 'Perintah terlaris'), teratas.size
        ? el('ul', { className: 'daftar' }, [...teratas].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([nama, jumlah]) => el('li', { className: 'baris ujung' }, teks('b', `!${nama}`), teks('span', `${jumlah} kali`))))
        : teks('p', 'Belum ada perintah yang dipakai. Kirim !menu ke nomor bot untuk mencoba.'))));
    const perlu = bot.filter((item) => STATUS[item.status]?.[1] === 'perlu' || item.order);
    if (perlu.length) hasil.push(teks('h2', 'Perlu tindakan'), ...perlu.map(kartu));
    return hasil;
  };
  const wadah = wadahHidup(() => [data.bot, data.pengumuman, localStorage.getItem('pengumuman')], gambar);
  const gambarUlang = () => perbarui?.();
  halaman('Beranda', wadah);
  hitung();
}

function bot() {
  halaman('Bot saya', wadahHidup(() => data.bot, (list) => (list.length ? list.map(kartu) : kosong('Bot yang kamu buat muncul di sini.'))));
  hitung();
}

function buat() {
  const LANGKAH = ['Nama', 'Paket', 'Cara', 'Tautkan'];
  if (!draf.nomor) draf.nomor = data.nomor;
  const wadah = el('div', { className: 'susun' });
  const pindah = (langkah) => { draf.langkah = langkah; gambar(); };
  const gambar = () => {
    perbarui = null;
    const tahap = el('ol', { className: 'tahap' }, LANGKAH.map((nama, index) => {
      const item = el('li', { className: index + 1 < draf.langkah ? 'lewat' : '' }, nama);
      if (index + 1 === draf.langkah) item.setAttribute('aria-current', 'step');
      return item;
    }));
    const form = el('form', { className: 'panel geser' });
    const kembali = tombol('Kembali', () => pindah(draf.langkah - 1));
    const contoh = el('div', { className: 'susun' });
    const segarContoh = () => contoh.replaceChildren(...contohMenu(draf.nama.trim(), draf.paket === 'trial'), teks('small', draf.paket === 'trial' ? `Saat trial, tulisan di bawah menu dan di stiker tetap ${INFO.nama}.` : 'Dengan paket, tulisan di bawah menu dan di stiker ikut nama botmu.'));
    if (draf.langkah === 1) {
      form.append(teks('h2', 'Siapa nama botmu?'), isian('nama', 'Nama bot', { value: draf.nama, maxLength: 30, placeholder: INFO.nama, autocomplete: 'off', oninput: (event) => { draf.nama = event.target.value; segarContoh(); } }, 'Bisa diganti kapan saja.'),
        isian('nomor-bot', 'Nomor yang dijadikan bot', { type: 'tel', value: draf.nomor, required: true }), el('div', {}, teks('button', 'Lanjut')));
      form.onsubmit = (event) => { event.preventDefault(); draf.nomor = nilai(form, 'nomor-bot'); pindah(2); };
    } else if (draf.langkah === 2) {
      form.append(teks('h2', 'Pilih paket'), pilihan('paket', [{ id: 'trial', judul: `Trial ${INFO.trialJam} jam`, ket: 'Gratis, sekali' }, ...PAKET], draf.paket), teks('small', 'Paket berbayar dibayar setelah nomor tertaut.'), el('div', { className: 'baris' }, teks('button', 'Lanjut'), kembali));
      form.onchange = () => { draf.paket = nilai(form, 'paket'); segarContoh(); };
      form.onsubmit = (event) => { event.preventDefault(); pindah(3); };
    } else if (draf.langkah === 3) {
      form.append(teks('h2', 'Cara menautkan'), pilihan('cara', [{ id: 'kode', judul: 'Kode 8 digit', ket: 'Cukup satu HP' }, { id: 'qr', judul: 'Scan QR', ket: 'Buka web ini di layar lain' }], draf.cara),
        el('label', { className: 'setuju' }, el('input', { type: 'checkbox', required: true }), el('span', {}, `Nomor ${draf.nomor} milik saya. Saya tahu server bisa membaca dan mengirim pesan dari nomor ini, dan WhatsApp bisa memblokirnya.`)),
        el('div', { className: 'baris' }, teks('button', 'Mulai tautkan'), kembali));
      form.onchange = () => { draf.cara = nilai(form, 'cara'); };
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (await ubah(event.submitter, 'mulai', { nomor: draf.nomor, nama: draf.nama, paket: draf.paket, cara: draf.cara })) pindah(4);
      };
    } else {
      const angka = draf.nomor.replace(/\D/g, '').replace(/^0/, '62');
      const hidup = wadahHidup(() => botDari(angka) || null, (item) => {
        if (!item) return teks('p', 'Bot tidak ditemukan. Ulangi dari awal.');
        return kartu(item);
      });
      wadah.replaceChildren(tahap, hidup, el('div', { className: 'baris' }, tombol('Buat bot lain', () => { draf = { langkah: 1, nama: '', nomor: '', paket: 'trial', cara: 'kode' }; buat(); }), el('a', { href: '#/bot', textContent: 'Lihat semua bot' })));
      hitung();
      return;
    }
    segarContoh();
    wadah.replaceChildren(tahap, el('div', { className: 'dua' }, form, panel(teks('h2', 'Tampilannya nanti'), contoh)));
  };
  gambar();
  halaman('Buat bot', wadah);
}

const FITUR_GRUP = [
  ['antilink', 'Anti link', 'Hapus pesan berisi link dan beri peringatan.'], ['antitoxic', 'Anti kata kasar', 'Memakai daftar kata di bawah.'], ['antispam', 'Anti spam', 'Tindak anggota yang mengirim pesan beruntun.'],
  ['antijudol', 'Anti judi online', 'Hapus promosi judi.'], ['antitagsw', 'Anti tag status', 'Hapus pemberitahuan tag dari status.'], ['antivirtex', 'Anti virtex', 'Hapus teks perusak WhatsApp.'],
  ['antisticker', 'Anti stiker', 'Hapus semua stiker.'], ['antimedia', 'Anti foto dan video', 'Hapus foto dan video.'], ['antidocument', 'Anti dokumen', 'Hapus kiriman dokumen.'],
  ['antidelete', 'Anti hapus pesan', 'Tampilkan lagi pesan yang dihapus.'], ['antiedit', 'Anti edit pesan', 'Tampilkan isi pesan sebelum diedit.'], ['antifake', 'Anti nomor asing', 'Keluarkan anggota baru dengan kode negara luar.'],
  ['antikudeta', 'Anti kudeta', 'Turunkan anggota yang mengeluarkan atau menurunkan admin lain.'], ['antiraid', 'Anti serbuan', 'Tutup grup saat banyak orang masuk sekaligus.'], ['captcha', 'Captcha anggota baru', 'Anggota baru harus menjawab soal.'],
  ['welcome', 'Sambutan', 'Kirim pesan saat ada anggota baru.'], ['goodbye', 'Perpisahan', 'Kirim pesan saat anggota keluar.'], ['slowmode', 'Jeda kirim pesan', 'Batasi seberapa sering anggota mengirim pesan.'],
  ['autosticker', 'Stiker otomatis', 'Foto dan video pendek langsung jadi stiker.'], ['notifgrup', 'Kabar admin', 'Beri tahu saat ada admin baru atau admin diturunkan.']
];

async function grup() {
  const bisa = data.bot.filter((item) => item.status === 'aktif');
  if (!bisa.length) return halaman('Grup', data.bot.length ? panel(teks('p', 'Nyalakan bot dulu. Daftar grup diambil langsung dari bot yang sedang menyala.'), el('div', {}, el('a', { className: 'tombol', href: '#/bot', textContent: 'Buka bot saya' }))) : kosong('Setelah bot menyala dan masuk grup, grupnya bisa diatur di sini.'));
  if (!bisa.some((item) => item.nomor === grupBot)) grupBot = bisa[0].nomor;
  const wadah = el('div', { className: 'susun' }, rangka());
  const pilih = bisa.length > 1 && isian('pilih-bot', 'Bot', { tag: 'select', onchange: (event) => { grupBot = event.target.value; void muat(); } });
  if (pilih) {
    const select = pilih.querySelector('select');
    select.append(...bisa.map((item) => el('option', { value: item.nomor, textContent: `${item.nama} (${item.nomor})` })));
    select.value = grupBot;
  }
  halaman('Grup', pilih, wadah);
  async function muat() {
    const list = await jalankan(null, () => api(`grup?nomor=${grupBot}`));
    if (!list) return wadah.replaceChildren(el('div', {}, tombol('Coba lagi', muat)));
    if (!list.length) return wadah.replaceChildren(panel(teks('p', 'Bot belum masuk grup mana pun. Masukkan nomor bot ke grup, lalu buka halaman ini lagi.')));
    wadah.replaceChildren(panel(el('ul', { className: 'daftar' }, list.map((item) => el('li', {}, el('button', { type: 'button', className: 'baris-grup', onclick: (event) => void bukaGrup(event.currentTarget, item) },
      el('span', {}, teks('b', item.nama), el('br'), teks('small', `${item.anggota} anggota`)), tanda(item.admin ? 'Bot admin' : 'Bukan admin', item.admin ? 'nyala' : '')))))));
  }
  async function bukaGrup(button, item) {
    const kunci = { nomor: grupBot, grup: item.id };
    const detail = await jalankan(button, () => api(`grup/detail?${new URLSearchParams(kunci)}`));
    if (detail) aturGrup(kunci, item, detail);
  }
  function aturGrup(kunci, item, detail) {
    const simpan = (bagian, ambil, sukses = 'Tersimpan.') => async (event) => {
      event.preventDefault();
      const form = event.target;
      const baru = await jalankan(event.submitter, () => api('grup-simpan', { ...kunci, bagian, isi: ambil(form) }));
      if (!baru) return;
      pesan(sukses);
      aturBalasan(baru);
      if (bagian === 'balasan') form.reset();
    };
    const saklar = FITUR_GRUP.map(([fitur, nama, ket]) => {
      const input = el('input', { type: 'checkbox', checked: detail.aktif[fitur], onchange: async () => {
        const hasil = await jalankan(input, () => api('grup-fitur', { ...kunci, fitur, nyala: input.checked }));
        if (hasil) pesan(`${nama} ${input.checked ? 'dinyalakan' : 'dimatikan'}.`);
        else input.checked = !input.checked;
      } });
      return el('label', { className: 'saklar' }, el('span', {}, teks('b', nama), teks('small', ket)), input);
    });
    const balasan = el('ul', { className: 'daftar' });
    const aturBalasan = (sumber) => balasan.replaceChildren(...(sumber.balasan.length ? sumber.balasan.map(({ kata, jawaban }) => el('li', { className: 'baris ujung' }, el('span', {}, teks('b', kata), el('br'), teks('small', jawaban)),
      tombol('Hapus', async (button) => { const baru = await jalankan(button, () => api('grup-simpan', { ...kunci, bagian: 'balasan', isi: { kata, hapus: true } })); if (baru) aturBalasan(baru); }, 'teks'))) : [teks('li', 'Belum ada balasan otomatis.')]));
    aturBalasan(detail);
    const form = (judul, bagian, ambil, ...isian2) => el('form', { className: 'panel', onsubmit: simpan(bagian, ambil) }, teks('h2', judul), ...isian2, el('div', {}, teks('button', 'Simpan')));
    const formBalasan = form('Balasan otomatis', 'balasan', (f) => ({ kata: nilai(f, 'pemicu'), jawaban: nilai(f, 'jawaban') }), balasan,
      isian('pemicu', 'Kalau ada yang menulis', { required: true, maxLength: 60 }), isian('jawaban', 'Bot membalas', { tag: 'textarea', required: true, maxLength: 1000 }));
    const aktifJadwal = el('input', { type: 'checkbox', checked: detail.jadwal.aktif });
    wadah.replaceChildren(...[el('div', { className: 'baris ujung' }, teks('h2', item.nama), tombol('Semua grup', muat)),
      !item.admin && el('div', { className: 'balon' }, 'Bot belum jadi admin di grup ini. Jadikan admin supaya bisa menghapus pesan, mengeluarkan anggota, dan membuka atau menutup grup.'),
      panel(teks('h2', 'Penjaga dan otomatis'), el('div', { className: 'dua' }, el('div', {}, saklar.slice(0, 10)), el('div', {}, saklar.slice(10)))),
      el('div', { className: 'dua' },
        form('Pesan grup', 'pesan', (f) => ({ sambutan: nilai(f, 'sambutan'), perpisahan: nilai(f, 'perpisahan'), aturan: nilai(f, 'aturan') }),
          isian('sambutan', 'Sambutan', { tag: 'textarea', value: detail.sambutan, maxLength: 1000 }, '{name} diganti nama anggota, {group} diganti nama grup.'),
          isian('perpisahan', 'Perpisahan', { tag: 'textarea', value: detail.perpisahan, maxLength: 1000 }), isian('aturan', 'Aturan grup', { tag: 'textarea', value: detail.aturan, maxLength: 2000 })),
        formBalasan,
        form('Kata kasar', 'kata', (f) => ({ kata: nilai(f, 'kata') }), isian('kata', 'Daftar kata', { tag: 'textarea', value: detail.kata.join(', ') }, 'Pisahkan dengan koma. Nyalakan Anti kata kasar supaya dipakai.')),
        el('div', { className: 'susun' },
          form('Jadwal buka dan tutup', 'jadwal', (f) => ({ aktif: aktifJadwal.checked, buka: nilai(f, 'buka'), tutup: nilai(f, 'tutup') }), el('label', { className: 'saklar' }, teks('b', 'Jalankan setiap hari'), aktifJadwal),
            el('div', { className: 'dua' }, isian('buka', 'Buka jam', { type: 'time', value: detail.jadwal.buka }), isian('tutup', 'Tutup jam', { type: 'time', value: detail.jadwal.tutup })), teks('small', 'Waktu WIB.')),
          form('Lama jeda', 'jeda', (f) => ({ jeda: Number(nilai(f, 'jeda')) }), isian('jeda', 'Jeda tiap anggota (detik)', { type: 'number', min: 1, max: 3600, value: detail.jeda, required: true }, 'Dipakai saat Jeda kirim pesan menyala.'))))].filter(Boolean));
    window.scrollTo(0, 0);
  }
  await muat();
}

function tabel(kepala, baris, kalau) {
  if (!baris.length) return teks('p', kalau);
  return el('table', { className: 'tumpuk' }, el('thead', {}, el('tr', {}, kepala.map((nama) => teks('th', nama)))),
    el('tbody', {}, baris.map((kolom) => el('tr', {}, kolom.map((nilaiKolom, index) => el('td', { data: { l: kepala[index] } }, nilaiKolom instanceof Object ? nilaiKolom : teks('span', nilaiKolom)))))));
}

function tagihan() {
  const voucher = el('form', { className: 'panel' }, teks('h2', 'Pakai voucher'), isian('kode-voucher', 'Kode voucher', { required: true, maxLength: 20, autocomplete: 'off' }),
    isian('nomor-voucher', 'Untuk nomor bot', { type: 'tel', value: data.bot[0]?.nomor || data.nomor, required: true }), el('div', {}, teks('button', 'Pakai voucher')));
  voucher.onsubmit = async (event) => {
    event.preventDefault();
    if (await ubah(event.submitter, 'voucher', { kode: nilai(voucher, 'kode-voucher'), nomor: nilai(voucher, 'nomor-voucher') }, 'Voucher berhasil dipakai.')) location.hash = '#/bot';
  };
  halaman('Tagihan', voucher, wadahHidup(() => data.tagihan, (list) => panel(teks('h2', 'Riwayat'),
    tabel(['Tanggal', 'Paket', 'Nomor bot', 'Harga', 'Cara', 'Status', 'ID order'], list.map((item) => [waktu(item.at, false), item.paket, item.nomor, item.harga, item.cara, item.status, item.id]), 'Belum ada tagihan. Beli paket dari halaman Bot.'))));
}

async function perintah() {
  const cari = isian('cari', 'Cari perintah', { type: 'search', placeholder: 'contoh: stiker', oninput: () => tampil() });
  const hasil = el('div', { className: 'susun' });
  halaman('Perintah', cari, hasil);
  const semua = await jalankan(null, () => api('perintah'));
  const tampil = () => {
    const kata = nilai(cari, 'cari').toLowerCase().replace(/^[.!#$/]/, '').trim();
    const cocok = (semua || []).map((menu) => ({ ...menu, perintah: menu.perintah.filter(({ cmd, desc }) => !kata || `${cmd} ${desc} ${menu.nama}`.toLowerCase().includes(kata)) })).filter((menu) => menu.perintah.length);
    hasil.replaceChildren(...(cocok.length ? cocok.map((menu) => {
      const kotak = el('details', { open: Boolean(kata) }, teks('summary', `${menu.nama} (${menu.perintah.length})`), el('div', { className: 'perintah' }, menu.perintah.map(({ cmd, desc }) => el('div', {}, teks('b', `!${cmd}`), teks('small', desc)))), el('br'));
      return kotak;
    }) : [teks('p', 'Tidak ada perintah yang cocok.')]));
  };
  tampil();
}

function akun() {
  halaman('Akun', el('div', { className: 'dua' },
    panel(teks('h2', data.nomor), teks('p', `${data.bot.length} dari ${INFO.maksBot} nomor bot terpakai.`), el('div', { className: 'baris' },
      tombol('Keluar', (button) => jalankan(button, async () => { await api('keluar', {}); keluar(); })),
      tombol('Keluar dari semua perangkat', (button) => jalankan(button, async () => { await api('keluar-semua', {}); keluar(); }), 'teks'))),
    panel(teks('h2', 'Lainnya'), el('ul', { className: 'daftar' }, [['tagihan', 'Tagihan dan voucher'], ['perintah', 'Daftar perintah'], data.admin && ['admin', 'Halaman owner']].filter(Boolean).map(([id, nama]) => el('li', {}, el('a', { href: `#/${id}`, textContent: nama })))))));
}

async function admin() {
  const wadah = el('div', { className: 'susun' }, rangka());
  halaman('Halaman owner', wadah);
  const kirim = (button, nama, body, sukses) => jalankan(button, async () => {
    gambar(await api(`admin/${nama}`, body));
    pesan(sukses);
    return true;
  });
  const gambar = (semua) => {
    const { ringkas } = semua;
    const angka = (isiAngka, ket) => el('div', {}, teks('div', isiAngka, 'angka'), teks('small', ket));
    const kirimForm = (nama, ambil, sukses) => (event) => { event.preventDefault(); void kirim(event.submitter, nama, ambil(event.target), sukses); };
    wadah.replaceChildren(
      el('div', { className: 'angka-besar' }, angka(`${ringkas.menyala} / ${ringkas.batas}`, 'bot menyala dari batas server'), angka(ringkas.bulan, 'pemasukan 30 hari'), angka(ringkas.semua, `total pemasukan, ${ringkas.total} nomor bot`)),
      panel(teks('h2', 'Pembayaran menunggu'), semua.tunggu.length ? el('div', { className: 'dua' }, semua.tunggu.map((item) => el('div', { className: 'susun' },
        item.gambar ? el('a', { href: `/api/admin/bukti?id=${item.id}`, target: '_blank' }, el('img', { className: 'qr', alt: `Bukti ${item.id}`, src: `/api/admin/bukti?id=${item.id}` })) : teks('p', 'Bukti berupa dokumen. Buka di chat WhatsApp.'),
        el('p', {}, teks('b', item.harga), ` ${item.paket} untuk ${item.nomor}`, el('br'), teks('small', item.id)),
        el('div', { className: 'baris' }, tombol('Terima', (b) => kirim(b, 'terima', { id: item.id }, 'Pembayaran diterima.'), ''), tombol('Tolak', (b) => confirm(`Tolak pembayaran ${item.id}?`) && kirim(b, 'tolak', { id: item.id }, 'Pembayaran ditolak.')))))) : teks('p', 'Tidak ada bukti yang perlu diperiksa.')),
      panel(teks('h2', 'Semua bot'), tabel(['Bot', 'Nomor', 'Pemilik', 'Paket', 'Aktif sampai', 'Status', ''], semua.bot.map((item) => [item.nama, item.nomor, item.pemilik, item.paket || '-', item.sampai ? waktu(item.sampai) : '-', item.menyala ? 'Menyala' : item.aktif ? 'Tidak tersambung' : 'Mati',
        item.aktif ? tombol('Hentikan', (b) => confirm(`Hentikan ${item.nama} (${item.nomor})?`) && kirim(b, 'hentikan', { nomor: item.nomor }, 'Bot dihentikan.'), 'teks') : item.sampai > Date.now() ? tombol('Nyalakan', (b) => kirim(b, 'nyalakan', { nomor: item.nomor }, 'Bot dinyalakan.'), 'teks') : ' ']), 'Belum ada bot.')),
      el('div', { className: 'dua' },
        el('form', { className: 'panel', onsubmit: kirimForm('harga', (f) => ({ harga: Object.fromEntries(semua.harga.map((paket) => [paket.id, Number(nilai(f, `harga-${paket.id}`))])) }), 'Harga disimpan.') }, teks('h2', 'Harga paket'), ...semua.harga.map((paket) => isian(`harga-${paket.id}`, paket.nama, { type: 'number', min: 0, value: paket.harga, required: true })), el('div', {}, teks('button', 'Simpan harga'))),
        el('form', { className: 'panel', onsubmit: kirimForm('pengumuman', (f) => ({ teks: nilai(f, 'pengumuman') }), 'Pengumuman disimpan.') }, teks('h2', 'Pengumuman'), isian('pengumuman', 'Tampil di beranda semua pengguna', { tag: 'textarea', value: semua.pengumuman, maxLength: 500 }, 'Kosongkan untuk menghapus.'), el('div', {}, teks('button', 'Simpan pengumuman')))),
      el('form', { className: 'panel', onsubmit: kirimForm('voucher', (f) => ({ kode: nilai(f, 'kode-baru'), hari: Number(nilai(f, 'hari')), kuota: Number(nilai(f, 'kuota')), berlaku: Number(nilai(f, 'berlaku')) }), 'Voucher dibuat.') }, teks('h2', 'Voucher'),
        tabel(['Kode', 'Masa aktif', 'Terpakai', 'Berlaku sampai', ''], semua.voucher.map((item) => [item.kode, `${item.hari} hari`, `${item.dipakai} dari ${item.kuota}`, waktu(item.sampai, false), tombol('Hapus', (b) => confirm(`Hapus voucher ${item.kode}?`) && kirim(b, 'hapus-voucher', { kode: item.kode }, 'Voucher dihapus.'), 'teks')]), 'Belum ada voucher.'),
        el('div', { className: 'dua' }, isian('kode-baru', 'Kode', { maxLength: 20, autocomplete: 'off' }, 'Kosongkan untuk kode acak.'), isian('hari', 'Masa aktif bot (hari)', { type: 'number', min: 1, max: 365, value: 7, required: true }), isian('kuota', 'Bisa dipakai berapa akun', { type: 'number', min: 1, max: 10000, value: 1, required: true }), isian('berlaku', 'Kode berlaku (hari)', { type: 'number', min: 1, max: 365, value: 30, required: true })),
        el('div', {}, teks('button', 'Buat voucher'))));
  };
  const awal = await jalankan(null, () => api('admin'));
  if (awal) gambar(awal);
}

// ---------- Navigasi ----------
const HALAMAN = { beranda, bot, buat, grup, tagihan, perintah, akun, admin };

const buka = () => denganTransisi(gantiHalaman);

function gantiHalaman() {
  const nama = location.hash.replace(/^#\/?/, '');
  perbarui = null;
  $('dialog').close();
  const dalam = Boolean(data && Object.hasOwn(HALAMAN, nama));
  document.body.classList.toggle('dalam', Boolean(data));
  $('masuk-atas').hidden = Boolean(data);
  $('menu').replaceChildren(...(data ? MENU.filter(([id]) => id !== 'admin' || data.admin).map(([id, label, lebar]) => {
    const link = el('a', { href: `#/${id}`, className: lebar ? 'lebar-saja' : '' });
    if (id === nama) link.setAttribute('aria-current', 'page');
    if (IKON[id]) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'aria-hidden': 'true' })) svg.setAttribute(key, value);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', IKON[id]);
      svg.append(path);
      link.append(svg);
    }
    link.append(label);
    return link;
  }) : []));
  if (dalam) void HALAMAN[nama]();
  else if (Object.hasOwn(HALAMAN, nama)) location.replace('#/masuk');
  else if (nama === 'masuk') {
    if (data) location.replace('#/beranda');
    else isi(halamanMasuk((baru) => { terima(baru); location.hash = '#/beranda'; }));
  } else {
    isi(halamanDepan(Boolean(data)));
    hidupkanDepan($('isi'));
  }
  // Animasi masuk hanya saat halaman dibuka, bukan setiap data diperbarui.
  $('isi').classList.add('baru');
  clearTimeout(baruTimer);
  baruTimer = setTimeout(() => $('isi').classList.remove('baru'), 1200);
  if (dalam) hidupkanDalam($('isi'));
  if (nama === 'fitur') $('fitur').scrollIntoView();
  else window.scrollTo(0, 0);
}

$('kaki-nama').textContent = INFO.footer;
$('berkas').onchange = (event) => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 5242880) return pesan('Foto paling besar 5 MB.', true);
  pesan('Mengirim bukti.');
  void ubah(null, `bukti?nomor=${encodeURIComponent(buktiNomor)}`, file, 'Bukti terkirim. Tunggu konfirmasi owner.');
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && data) void segarkan(); });
window.addEventListener('hashchange', buka);
setInterval(hitung, 1000);
try {
  terima(await api('bot'));
} catch {
  // Belum masuk.
}
buka();
