/* global window */
/** Penjaga grup: penjaga, sambutan, kata kasar, balasan otomatis, jadwal, dan buka tutup grup. */
import { INFO, api, baris, catatan, el, isian, jalankan, nilai, panel, pesan, saklar, tabel, teks, tombol, waktu } from '../alat.js';
import { S, halamanBot, tanda } from '../inti.js';

const FITUR_GRUP = [
  ['antilink', 'Anti link', 'Hapus pesan berisi link dan beri peringatan.'], ['antitoxic', 'Anti kata kasar', 'Memakai daftar kata di bawah.'], ['antispam', 'Anti spam', 'Tindak anggota yang mengirim pesan beruntun.'],
  ['antijudol', 'Anti judi online', 'Hapus promosi judi.'], ['antitagsw', 'Anti tag status', 'Hapus pemberitahuan tag dari status.'], ['antiaudiohf', 'Anti Audio HF', 'Hapus voice note dan stiker bersuara yang melengking tajam.'], ['antivirtex', 'Anti virtex', 'Hapus teks perusak WhatsApp.'],
  ['antisticker', 'Anti stiker', 'Hapus semua stiker.'], ['antimedia', 'Anti foto dan video', 'Hapus foto dan video.'], ['antidocument', 'Anti dokumen', 'Hapus kiriman dokumen.'],
  ['antidelete', 'Anti hapus pesan', 'Tampilkan lagi pesan yang dihapus.'], ['antiedit', 'Anti edit pesan', 'Tampilkan isi pesan sebelum diedit.'], ['antifake', 'Anti nomor asing', 'Keluarkan anggota baru dengan kode negara luar.'],
  ['antikudeta', 'Anti kudeta', 'Turunkan anggota yang mengeluarkan atau menurunkan admin lain.'], ['antiraid', 'Anti serbuan', 'Tutup grup saat banyak orang masuk sekaligus.'], ['captcha', 'Captcha anggota baru', 'Anggota baru harus menjawab soal.'],
  ['welcome', 'Sambutan', 'Kirim pesan saat ada anggota baru.'], ['goodbye', 'Perpisahan', 'Kirim pesan saat anggota keluar.'], ['slowmode', 'Jeda kirim pesan', 'Batasi seberapa sering anggota mengirim pesan.'],
  ['autosticker', 'Stiker otomatis', 'Foto dan video pendek langsung jadi stiker.'], ['notifgrup', 'Kabar admin', 'Beri tahu saat ada admin baru atau admin diturunkan.'],
  ['filterkata', 'Saring kata', 'Hapus pesan yang memuat kata di daftar Saring kata.'], ['whitelistlink', 'Batasi link', 'Hanya link dari daftar Situs yang boleh yang diizinkan.'], ['votekick', 'Vote kick', 'Anggota bisa mengeluarkan seseorang lewat pemungutan suara.']
];


const KEPUTUSAN = { dihapus: ['Dihapus', 'salah'], aman: ['Aman', 'nyala'], gagal: ['Gagal diperiksa', 'perlu'] };

/** Riwayat Anti Audio HF dari semua grup, dengan saringan. */
function riwayatAudio() {
  const wadah = el('div', { className: 'susun' });
  const muat = async (button) => {
    const list = await jalankan(button, () => api(`audio-hf?nomor=${S.bot}`));
    if (!list) return;
    if (!list.length) return wadah.replaceChildren(teks('p', 'Belum ada audio yang diperiksa. Nyalakan Anti Audio HF di salah satu grup.'));
    const pilih = (id, label, butir) => {
      const kotak = isian(id, label, { tag: 'select', onchange: () => { hal = 0; gambar(); } });
      kotak.querySelector('select').append(...butir.map(([value, nama]) => el('option', { value, textContent: nama })));
      return kotak;
    };
    let hal = 0;
    const saring = el('div', { className: 'empat' }, pilih('hf-grup', 'Grup', [['', 'Semua'], ...new Map(list.map((item) => [item.grup, item.namaGrup || item.grup]))]), pilih('hf-keputusan', 'Keputusan', [['', 'Semua'], ...Object.entries(KEPUTUSAN).map(([id, [nama]]) => [id, nama])]),
      isian('hf-min', 'Minimal dB', { type: 'number', placeholder: '-90', oninput: () => { hal = 0; gambar(); } }), isian('hf-maks', 'Maksimal dB', { type: 'number', placeholder: '0', oninput: () => { hal = 0; gambar(); } }));
    const isiTabel = el('div', { className: 'susun' });
    const gambar = () => {
      const [dariGrup, keputusan, min, maks] = ['hf-grup', 'hf-keputusan', 'hf-min', 'hf-maks'].map((id) => nilai(saring, id));
      const cocok = list.filter((item) => (!dariGrup || item.grup === dariGrup) && (!keputusan || item.keputusan === keputusan) && (min === '' || (item.db !== null && item.db >= Number(min))) && (maks === '' || (item.db !== null && item.db <= Number(maks))));
      const akhir = Math.max(0, Math.ceil(cocok.length / 20) - 1);
      hal = Math.min(hal, akhir);
      isiTabel.replaceChildren(tabel(['Waktu', 'Grup', 'Pengirim', 'Nada tinggi', 'Keputusan'], cocok.slice(hal * 20, hal * 20 + 20).map((item) => [waktu(item.at), item.namaGrup || item.grup, item.pengirim, item.db === null ? '-' : `${item.db} dB`, tanda(...KEPUTUSAN[item.keputusan])]), 'Tidak ada yang cocok.'),
        akhir > 0 ? baris(tombol('Sebelumnya', () => { hal = Math.max(0, hal - 1); gambar(); }), teks('span', `Halaman ${hal + 1} dari ${akhir + 1}`), tombol('Berikutnya', () => { hal += 1; gambar(); })) : '');
    };
    gambar();
    wadah.replaceChildren(saring, isiTabel);
  };
  void muat();
  return panel(el('div', { className: 'baris ujung' }, teks('h2', 'Riwayat Anti Audio HF'), tombol('Muat ulang', muat)), wadah);
}

/** Pilihan tema kartu juara dengan gambar contohnya. */
const pilihTema = (terpilih) => el('div', { className: 'pilih tema' }, INFO.tema.map(({ id, nama }) => el('label', {}, el('input', { type: 'radio', name: 'tema', value: id, checked: id === terpilih }),
  el('span', {}, el('img', { src: `/tema-juara?tema=${id}`, alt: `Contoh tema ${nama}`, loading: 'lazy', width: 1000, height: 886 }), teks('b', nama)))));

export const grup = () => halamanBot('Penjaga grup', 'Setelan di sini sama dengan yang diubah lewat perintah di grup.', async () => {
  const wadah = el('div', { className: 'susun' });
  await muat();
  return wadah;

  async function muat() {
    const list = await jalankan(null, () => api(`grup?nomor=${S.bot}`));
    if (!list) return wadah.replaceChildren(panel(teks('p', 'Daftar grup gagal dimuat.'), el('div', {}, tombol('Muat ulang', muat))));
    if (!list.length) return wadah.replaceChildren(panel(teks('p', 'Bot belum masuk grup mana pun. Masukkan nomor bot ke grup, lalu buka halaman ini lagi.')));
    const daftar = el('ul', { className: 'daftar' });
    const gambar = (kata = '') => daftar.replaceChildren(...list.filter((item) => item.nama.toLowerCase().includes(kata)).map((item) => el('li', {}, el('button', { type: 'button', className: 'baris-grup', onclick: (event) => void buka(event.currentTarget, item) },
      el('span', {}, teks('b', item.nama), el('br'), teks('small', `${item.anggota} anggota`)), tanda(item.admin ? 'Bot admin' : 'Bukan admin', item.admin ? 'nyala' : '')))));
    gambar();
    wadah.replaceChildren(panel(isian('cari-grup', 'Pilih grup', { type: 'search', placeholder: 'Cari nama grup', oninput: (event) => gambar(event.target.value.toLowerCase()) }), daftar), riwayatAudio());
  }
  async function buka(button, item) {
    const kunci = { nomor: S.bot, grup: item.id };
    const detail = await jalankan(button, () => api(`grup/detail?${new URLSearchParams(kunci)}`));
    if (detail) atur(kunci, item, detail);
  }
  function atur(kunci, item, detail) {
    const simpan = (bagian, ambil) => async (event) => {
      event.preventDefault();
      const form = event.target;
      const baru = await jalankan(event.submitter, () => api('grup-simpan', { ...kunci, bagian, isi: ambil(form) }));
      if (!baru) return;
      pesan('Tersimpan.');
      aturBalasan(baru);
      if (bagian === 'balasan') form.reset();
    };
    const pilihan = FITUR_GRUP.map(([fitur, nama, ket]) => saklar(nama, ket, detail.aktif[fitur], async (nyala, input) => {
      const hasil = await jalankan(input, () => api('grup-fitur', { ...kunci, fitur, nyala }));
      if (hasil) pesan(`${nama} ${nyala ? 'dinyalakan' : 'dimatikan'}.`);
      return Boolean(hasil);
    }));
    const pintu = (buka2) => (button) => jalankan(button, async () => { await api('grup-pintu', { ...kunci, buka: buka2 }); pesan(buka2 ? 'Grup dibuka untuk semua anggota.' : 'Grup ditutup, hanya admin yang bisa mengirim pesan.'); });
    const balasan = el('ul', { className: 'daftar' });
    const aturBalasan = (sumber) => balasan.replaceChildren(...(sumber.balasan.length ? sumber.balasan.map(({ kata, jawaban }) => el('li', { className: 'baris ujung' }, el('span', {}, teks('b', kata), el('br'), teks('small', jawaban)),
      tombol('Hapus', async (button) => { const baru = await jalankan(button, () => api('grup-simpan', { ...kunci, bagian: 'balasan', isi: { kata, hapus: true } })); if (baru) aturBalasan(baru); }, 'teks'))) : [teks('li', 'Belum ada balasan otomatis.')]));
    aturBalasan(detail);
    const form = (judul, bagian, ambil, ...bidang) => el('form', { className: 'panel', onsubmit: simpan(bagian, ambil) }, teks('h2', judul), ...bidang, el('div', {}, teks('button', 'Simpan')));
    const jalan = saklar('Jalankan setiap hari', '', detail.jadwal.aktif);
    wadah.replaceChildren(...[el('div', { className: 'baris ujung' }, teks('h2', item.nama), tombol('Semua grup', muat)),
      !item.admin && catatan('Bot belum jadi admin di grup ini. Jadikan admin supaya bisa menghapus pesan, mengeluarkan anggota, dan membuka atau menutup grup.', 'perlu'),
      panel(teks('h2', 'Buka atau tutup grup sekarang'), baris(tombol('Buka grup', pintu(true), ''), tombol('Tutup grup', pintu(false)))),
      panel(teks('h2', 'Penjaga dan otomatis'), el('div', { className: 'dua' }, el('div', {}, pilihan.slice(0, 12)), el('div', {}, pilihan.slice(12)))),
      form('Kartu Top Global', 'tema', (f) => ({ tema: nilai(f, 'tema') }), teks('p', 'Kartu yang dikirim saat anggota mengetik !topglobal level, !topglobal koin, atau !topglobal chat.'), pilihTema(detail.temaJuara)),
      el('div', { className: 'dua' },
        form('Banner sambutan dan perpisahan', 'pesan', (f) => ({ sambutan: nilai(f, 'sambutan'), perpisahan: nilai(f, 'perpisahan'), aturan: nilai(f, 'aturan') }),
          isian('sambutan', 'Sambutan', { tag: 'textarea', value: detail.sambutan, maxLength: 1000 }, '{name} diganti nama anggota, {group} diganti nama grup.'),
          isian('perpisahan', 'Perpisahan', { tag: 'textarea', value: detail.perpisahan, maxLength: 1000 }), isian('aturan', 'Aturan grup', { tag: 'textarea', value: detail.aturan, maxLength: 2000 })),
        form('Balasan otomatis', 'balasan', (f) => ({ kata: nilai(f, 'pemicu'), jawaban: nilai(f, 'jawaban') }), balasan,
          isian('pemicu', 'Kalau ada yang menulis', { required: true, maxLength: 60 }), isian('jawaban', 'Bot membalas', { tag: 'textarea', required: true, maxLength: 1000 })),
        form(`Kata kasar (${detail.kata.length} kata)`, 'kata', (f) => ({ kata: nilai(f, 'kata') }), isian('kata', 'Daftar kata', { tag: 'textarea', rows: 8, value: detail.kata.join(', ') }, 'Pisahkan dengan koma atau baris baru, paling banyak 1000 kata. Nyalakan Anti kata kasar supaya dipakai.')),
        form('Saring kata', 'saring', (f) => ({ saring: nilai(f, 'saring') }), isian('saring', 'Daftar kata', { tag: 'textarea', value: detail.saring.join(', ') }, 'Pisahkan dengan koma atau baris baru, paling banyak 100 kata. Nyalakan Saring kata supaya dipakai.')),
        form('Situs yang boleh', 'link', (f) => ({ link: nilai(f, 'situs') }), isian('situs', 'Alamat situs', { tag: 'textarea', value: detail.link.join('\n'), placeholder: 'youtube.com' }, 'Satu situs per baris. Nyalakan Batasi link supaya dipakai.')),
        el('div', { className: 'susun' },
          form('Jadwal buka dan tutup', 'jadwal', (f) => ({ aktif: jalan.kotak.checked, buka: nilai(f, 'buka'), tutup: nilai(f, 'tutup') }), jalan,
            el('div', { className: 'dua' }, isian('buka', 'Buka jam', { type: 'time', value: detail.jadwal.buka }), isian('tutup', 'Tutup jam', { type: 'time', value: detail.jadwal.tutup })), teks('small', 'Waktu WIB.')),
          form('Batas Anti Audio HF', 'audio', (f) => ({ batas: Number(nilai(f, 'batas')) }), isian('batas', 'Batas nada tinggi (dB)', { type: 'number', min: -40, max: -6, step: 0.5, value: detail.batasHf, required: true }, 'Bawaan -18. Makin kecil angkanya, misalnya -25, makin ketat. Lihat angka di riwayat untuk menyesuaikan.')),
          form('Batas peringatan', 'peringatan', (f) => ({ maksPeringatan: Number(nilai(f, 'maks-peringatan')) }), isian('maks-peringatan', 'Dikeluarkan setelah berapa peringatan', { type: 'number', min: 1, max: 20, value: detail.maksPeringatan, required: true })),
          form('Kode negara yang boleh', 'negara', (f) => ({ kodeNegara: nilai(f, 'kode-negara') }), isian('kode-negara', 'Kode negara', { required: true, maxLength: 300, value: detail.kodeNegara.join(' ') }, 'Pisahkan dengan spasi, misalnya 62 60 65. Dipakai saat Anti nomor asing menyala.')),
          form('Lama jeda', 'jeda', (f) => ({ jeda: Number(nilai(f, 'jeda')) }), isian('jeda', 'Jeda tiap anggota (detik)', { type: 'number', min: 1, max: 3600, value: detail.jeda, required: true }, 'Dipakai saat Jeda kirim pesan menyala.'))))].filter(Boolean));
    window.scrollTo(0, 0);
  }
}, { online: true });
