/* global confirm */
/** Halaman pengaturan satu bot: gambar, perintah, pengguna, siaran, sewa, reaksi, dan pengaturan. */
import { INFO, api, baris, catatan, el, isian, jalankan, nilai, panel, pesan, pilihan, saklar, tabel, teks, tombol, unggah, waktu } from '../alat.js';
import { halamanBot, pilihGrup, terima } from '../inti.js';

export const gambar = () => halamanBot('Gambar menu', 'Gambar yang tampil di atas menu botmu.', (atur, simpan, bot, muat) => {
  const pasang = (file) => jalankan(null, async () => {
    if (file.size > 5242880) throw new Error('Gambar paling besar 5 MB.');
    pesan('Mengunggah gambar.');
    await api(`gambar-bot?nomor=${atur.nomor}`, file);
    pesan('Gambar menu diganti.');
    await muat();
  });
  const galeri = el('div', { className: 'galeri' });
  const cari = el('form', { className: 'panel' }, teks('h2', 'Cari di Pinterest'), isian('cari-pin', 'Kata pencarian', { required: true, maxLength: 60, placeholder: 'contoh: anime wallpaper' }), el('div', {}, teks('button', 'Cari gambar')), galeri);
  cari.onsubmit = (event) => {
    event.preventDefault();
    void jalankan(event.submitter, async () => {
      const list = await api(`pinterest?cari=${encodeURIComponent(nilai(cari, 'cari-pin'))}`);
      galeri.replaceChildren(...(list.length ? list.map((url, index) => el('button', { type: 'button', title: 'Pasang gambar ini', onclick: async (e) => { if (await simpan('pinterest', { url }, e.currentTarget, 'Gambar menu diganti.')) await muat(); } }, el('img', { src: `/api/pinterest/gambar?url=${encodeURIComponent(url)}`, alt: `Hasil ${index + 1}`, loading: 'lazy' }))) : [teks('p', 'Tidak ada hasil.')]));
    });
  };
  return [el('div', { className: 'dua' },
    panel(teks('h2', 'Gambar sekarang'), el('img', { className: 'pratinjau', alt: 'Gambar menu bot', src: atur.gambar ? `/api/gambar-bot?nomor=${atur.nomor}&v=${atur.gambar}` : '/gambar' }), teks('small', atur.gambar ? `Diganti ${waktu(atur.gambar)}.` : `Masih memakai gambar bawaan ${INFO.nama}.`),
      atur.gambar > 0 && el('div', {}, tombol('Pakai gambar bawaan', async (b) => { if (await simpan('gambar-hapus', {}, b, 'Kembali ke gambar bawaan.')) await muat(); }))),
    panel(teks('h2', 'Ganti gambar'), unggah(['Pilih atau tarik gambar ke sini', 'JPG, PNG, atau WEBP. Paling besar 5 MB.'], 'image/jpeg,image/png,image/webp', pasang))), cari];
});

export const perintah = () => halamanBot('Perintah', 'Nyalakan atau matikan perintah di bot ini. Pemilik bot selalu bisa memakai semuanya.', (atur, simpan) => {
  const mati = new Set(atur.perintah.filter((item) => !item.aktif).map((item) => item.cmd));
  let awal = [...mati].sort().join();
  let menu = '';
  let kata = '';
  const hitungan = el('div', { className: 'empat' });
  const daftar = el('div', { className: 'susun' });
  const chip = el('div', { className: 'tab', role: 'group', 'aria-label': 'Kategori' });
  const tombolSimpan = el('button', { type: 'button', textContent: 'Simpan perubahan' });
  const cocok = () => atur.perintah.filter((item) => (!menu || item.menu === menu) && (!kata || `${item.cmd} ${item.ket}`.toLowerCase().includes(kata)));
  const segar = () => {
    const kotak = (label, isi) => panel(teks('small', label), teks('div', isi, 'angka'));
    hitungan.replaceChildren(kotak('Total', atur.perintah.length), kotak('Aktif', atur.perintah.length - mati.size), kotak('Nonaktif', mati.size), kotak('Kategori', new Set(atur.perintah.map((item) => item.menu)).size));
    tombolSimpan.disabled = [...mati].sort().join() === awal;
  };
  const gambarDaftar = () => {
    chip.replaceChildren(...['', ...new Set(atur.perintah.map((item) => item.menu))].map((nama) => el('button', { type: 'button', textContent: nama || 'Semua', 'aria-pressed': String(nama === menu), onclick: () => { menu = nama; gambarDaftar(); } })));
    const list = cocok();
    daftar.replaceChildren(panel(el('div', { className: 'baris ujung' }, teks('h2', `${list.length} perintah`), baris(tombol('Nyalakan semua ini', () => massal(list, true)), tombol('Matikan semua ini', () => massal(list, false)))),
      list.length ? el('div', {}, list.slice(0, 150).map((item) => {
        const baris2 = saklar(`!${item.cmd}`, item.tetap ? `${item.ket}. Selalu aktif.` : item.ket, !mati.has(item.cmd), (nyala) => { mati[nyala ? 'delete' : 'add'](item.cmd); segar(); });
        baris2.kotak.disabled = item.tetap;
        return baris2;
      })) : teks('p', 'Tidak ada perintah yang cocok.'), list.length > 150 && teks('small', 'Menampilkan 150 pertama. Pakai pencarian atau kategori untuk mempersempit.')));
  };
  const massal = (list, nyala) => { for (const item of list) if (!item.tetap) mati[nyala ? 'delete' : 'add'](item.cmd); gambarDaftar(); segar(); };
  tombolSimpan.onclick = async () => { if (await simpan('perintah', { mati: [...mati] }, tombolSimpan)) awal = [...mati].sort().join(); segar(); };
  gambarDaftar();
  segar();
  return [hitungan, isian('cari-perintah', 'Cari perintah', { type: 'search', placeholder: 'contoh: stiker', oninput: (event) => { kata = event.target.value.toLowerCase().replace(/^[.!#$/]/, '').trim(); gambarDaftar(); } }), chip, el('div', {}, tombolSimpan), daftar];
});

export const larangan = () => halamanBot('Larangan', 'Orang yang tidak boleh memakai bot ini. Pesannya diabaikan tanpa balasan.', (atur, simpan, bot, muat) => {
  const form = el('form', { className: 'panel' }, teks('h2', 'Larang nomor'), isian('target', 'Nomor WhatsApp', { type: 'tel', required: true, placeholder: '081234567890' }), el('div', {}, teks('button', 'Larang')));
  form.onsubmit = async (event) => { event.preventDefault(); if (await simpan('larang', { target: nilai(form, 'target') }, event.submitter, 'Nomor dilarang memakai bot.')) await muat(); };
  return el('div', { className: 'dua' }, form, panel(teks('h2', `Dilarang (${atur.larang.length})`), atur.larang.length
    ? el('ul', { className: 'daftar' }, atur.larang.map((target) => el('li', { className: 'baris ujung' }, teks('span', target), tombol('Izinkan lagi', async (b) => { if (await simpan('larang', { target, hapus: true }, b, 'Nomor diizinkan lagi.')) await muat(); }, 'teks'))))
    : teks('p', 'Belum ada. Semua orang boleh memakai bot sesuai mode di Pengaturan.')));
});

export const siaran = () => halamanBot('Siaran status', 'Kirim status ke grup yang diikuti bot. Status tampil 24 jam.', async (atur, simpan, bot, muat) => {
  const grup = await pilihGrup(atur.nomor);
  let media = null;
  const hitungan = teks('small', '0 dari 1000 karakter');
  const ketMedia = teks('p', 'Belum ada media.');
  const teksSiaran = isian('teks-siaran', 'Teks', { tag: 'textarea', maxLength: 1000, oninput: (event) => { hitungan.textContent = `${event.target.value.length} dari 1000 karakter`; } });
  const ambil = (file) => void jalankan(null, async () => {
    const video = file.type.startsWith('video/');
    if (file.size > (video ? 7 : 5) * 1048576) throw new Error(video ? 'Video paling besar 7 MB.' : 'Gambar paling besar 5 MB.');
    pesan('Mengunggah media.');
    await api('media', file);
    media = file;
    ketMedia.textContent = `Media siap: ${file.name}`;
    pesan('Media siap dikirim.');
  });
  const form = el('form', { className: 'panel' }, teks('h2', 'Siaran baru'), teksSiaran, hitungan, unggah(['Tambah gambar atau video', 'Gambar 5 MB, video MP4 7 MB dan 30 detik. Boleh dikosongkan.'], 'image/jpeg,image/png,image/webp,video/mp4', ambil), ketMedia, grup.node,
    catatan('Status yang sudah terkirim tidak bisa dihapus dari sini. Paling banyak 50 grup per siaran dan 5 siaran per hari, dikirim satu per satu dengan jeda.', 'perlu'), el('div', {}, teks('button', 'Kirim siaran')));
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (await simpan('siaran', { teks: nilai(form, 'teks-siaran'), media: Boolean(media), grup: grup.baca() }, event.submitter, 'Siaran sedang dikirim.')) await muat();
  };
  return [form, panel(el('div', { className: 'baris ujung' }, teks('h2', 'Riwayat'), tombol('Muat ulang', muat)), tabel(['Waktu', 'Teks', 'Terkirim', 'Gagal', 'Status'], atur.siaran.map((item, index) => [waktu(item.at), item.teks || 'Media', `${item.ok} dari ${item.total}`, String(item.gagal), item.selesai ? 'Selesai' : index === 0 && atur.mengirim ? 'Dikirim' : 'Terputus']), 'Belum ada siaran.'))];
}, { online: true });

export const sewa = () => halamanBot('Sewa grup', 'Catat masa sewa tiap grup. Bot mengingatkan grup sebelum masa sewanya habis.', async (atur, simpan, bot, muat) => {
  const list = (await jalankan(null, () => api(`grup?nomor=${atur.nomor}`))) || [];
  const pilih = isian('grup-sewa', 'Grup yang sudah diikuti bot', { tag: 'select' });
  pilih.querySelector('select').append(el('option', { value: '', textContent: 'Pilih grup' }), ...list.map((item) => el('option', { value: item.id, textContent: item.nama })));
  const form = el('form', { className: 'panel' }, teks('h2', 'Tambah sewa'), pilih, isian('link-sewa', 'Atau masuk lewat link undangan', { placeholder: 'https://chat.whatsapp.com/xxxx' }), isian('hari-sewa', 'Lama sewa (hari)', { type: 'number', min: 1, max: 365, value: 30, required: true }), el('div', {}, teks('button', 'Simpan sewa')));
  const kirim = async (body, button, sukses) => { if (await simpan('sewa', body, button, sukses)) await muat(); };
  form.onsubmit = (event) => { event.preventDefault(); void kirim({ grup: nilai(form, 'grup-sewa'), link: nilai(form, 'link-sewa').trim(), hari: Number(nilai(form, 'hari-sewa')) }, event.submitter, 'Masa sewa disimpan.'); };
  const akhir = teks('p', atur.utama ? 'Bot utama tetap di grup setelah sewa habis, kecuali SEWA_AUTO_LEAVE=true di panel server.' : 'Bot keluar sendiri dari grup saat masa sewanya habis.');
  return el('div', { className: 'dua' }, form, panel(teks('h2', 'Daftar sewa'), akhir, atur.sewa.length ? el('ul', { className: 'daftar' }, atur.sewa.map((item) => el('li', { className: 'rapat' }, teks('b', item.nama), teks('small', `Sampai ${waktu(item.sampai)}`),
    baris(tombol('Tambah 30 hari', (b) => kirim({ grup: item.grup, hari: 30 }, b, 'Masa sewa diperpanjang.')), tombol('Hapus masa sewa', async (b) => { if (confirm(`Hapus masa sewa ${item.nama}? Bot tetap di grup tanpa batas waktu.`) && (await simpan('sewa-hapus', { grup: item.grup }, b, 'Masa sewa dihapus.'))) await muat(); }, 'teks'))))) : teks('p', 'Belum ada grup sewa.')));
}, { online: true });

export const reaksi = () => halamanBot('Reaksi saluran', 'Beri reaksi ke pesan saluran WhatsApp memakai nomor botmu.', (atur, simpan) => {
  const form = el('form', { className: 'panel' }, isian('link-pesan', 'Link pesan saluran', { required: true, placeholder: 'https://whatsapp.com/channel/xxxx/123' }, 'Di saluran, tahan pesannya lalu pilih Salin link.'), isian('emoji', 'Emoji', { required: true, value: '❤️', maxLength: 12 }),
    baris(['❤️', '👍', '😂', '😮', '🙏', '🔥'].map((emoji) => tombol(emoji, () => { form.querySelector('#emoji').value = emoji; }))), el('div', {}, teks('button', 'Kirim reaksi')), teks('small', 'Satu nomor bot hanya bisa memberi satu reaksi per pesan.'));
  form.onsubmit = (event) => { event.preventDefault(); void simpan('reaksi', { link: nilai(form, 'link-pesan'), emoji: nilai(form, 'emoji') }, event.submitter, 'Reaksi terkirim.'); };
  return form;
}, { online: true });

// ---------- Pengaturan ----------
const TAB = ['Layanan', 'Nama dan watermark', 'Gaya menu', 'Jadwal sholat', 'Pesan', 'Cadangan', 'Reset'];
const NAMA_PESAN = { mati: 'Perintah dimatikan', grup: 'Hanya melayani grup', pribadi: 'Hanya melayani chat pribadi', owner: 'Hanya melayani owner', kuota: 'Kuota harian habis', tarhim: '5 menit sebelum sholat', sholat: 'Waktu sholat tiba' };
/** Bot utama diatur lewat panel server dan perintah owner untuk bagian selain ini. */
const SAKELAR_UTAMA = [['autotyping', 'Tampilkan sedang mengetik', 'Status mengetik muncul sebelum bot membalas.'], ['autoreadsw', 'Lihat status otomatis', 'Status WhatsApp kontak ditandai sudah dilihat.'], ['anticulik', 'Anti culik', 'Bot keluar bila dimasukkan ke grup tanpa owner.'], ['sewamode', 'Mode sewa', 'Di grup, bot hanya melayani grup yang punya sewa aktif.']];
const TAB_UTAMA = ['Layanan', 'Jadwal sholat', 'Pesan'];
let tabAktif = TAB[0];

export const pengaturan = () => halamanBot('Pengaturan', 'Pengaturan berlaku untuk bot yang dipilih saja.', (atur, simpan, bot, muat) => {
  const wadah = el('div', { className: 'susun' });
  const tab = el('div', { className: 'tab', role: 'group', 'aria-label': 'Bagian pengaturan' });
  let { aturan } = atur;
  const simpanAturan = async (ubahan, button) => {
    const baru = await simpan('aturan', { ...aturan, prefix: atur.prefix, ...ubahan }, button);
    if (!baru) return false;
    atur = baru;
    aturan = baru.aturan;
    return true;
  };
  const kirim = (bagian, ambil, saat) => async (event) => {
    event.preventDefault();
    const baru = await simpan(bagian, ambil(event.target), event.submitter);
    if (!baru) return;
    atur = baru;
    aturan = baru.aturan;
    await saat?.();
  };
  const bagian = {
    Layanan: () => {
      const form = el('form', { className: 'panel' }, teks('h2', 'Siapa yang dilayani'), pilihan('mode', [{ id: 'semua', judul: 'Semua orang', ket: 'Di grup dan chat pribadi' }, { id: 'grup', judul: 'Hanya di grup' }, { id: 'pribadi', judul: 'Hanya chat pribadi' }, { id: 'owner', judul: 'Hanya saya', ket: 'Orang lain diabaikan' }], aturan.mode),
        ...(atur.utama ? [] : [teks('h2', 'Tanda perintah'), pilihan('prefix', atur.daftarPrefix.map((id) => ({ id, judul: id, ket: `${id}menu` })), atur.prefix), teks('small', 'Tanda ini yang ditampilkan di menu. Tanda lain tetap dikenali bot.')]), el('div', {}, teks('button', 'Simpan')));
      form.onsubmit = (event) => { event.preventDefault(); void simpanAturan({ mode: nilai(form, 'mode'), prefix: nilai(form, 'prefix') || atur.prefix }, event.submitter); };
      return [form, panel(teks('h2', 'Otomatis'), el('div', {}, [['antiCall', 'Tolak telepon', 'Tolak panggilan masuk ke nomor bot.'], ['autoRead', 'Tandai dibaca', 'Tandai pesan masuk sebagai sudah dibaca.'], ['autoBio', 'Bio otomatis', 'Ganti bio nomor bot tiap 30 menit. Bio lamamu akan tertimpa.']].map(([id, nama, ket]) => saklar(nama, ket, aturan[id], (nyala, input) => simpanAturan({ [id]: nyala }, input))), ...SAKELAR_UTAMA.filter(() => atur.sakelarUtama).map(([kunci, nama, ket]) => saklar(nama, ket, atur.sakelarUtama[kunci], async (nyala, input) => { const baru = await simpan('sakelar-utama', { kunci, nyala }, input); if (baru) atur = baru; return Boolean(baru); }))))];
    },
    'Nama dan watermark': () => el('form', { className: 'panel', onsubmit: kirim('identitas', (f) => ({ nama: nilai(f, 'nama-bot'), footer: nilai(f, 'footer'), pack: nilai(f, 'pack'), pembuat: nilai(f, 'pembuat') }), async () => terima(await api('bot'))) },
      atur.trial && catatan(`Selama trial, watermark di menu dan stiker tetap ${INFO.nama}. Isian di bawah disimpan dan langsung dipakai setelah membeli paket.`, 'perlu'),
      el('div', { className: 'dua' }, isian('nama-bot', 'Nama bot', { value: atur.namaAsli, maxLength: 30, placeholder: INFO.nama }), isian('footer', 'Watermark menu', { value: atur.identitas.footer, maxLength: 30, placeholder: 'Ikut nama bot' }), isian('pack', 'Nama pack stiker', { value: atur.identitas.pack, maxLength: 30, placeholder: 'Ikut nama bot' }), isian('pembuat', 'Pembuat stiker', { value: atur.identitas.pembuat, maxLength: 30, placeholder: 'Ikut nama bot' })),
      el('div', {}, teks('button', 'Simpan identitas'))),
    'Gaya menu': () => {
      const form = el('form', { className: 'panel' }, teks('h2', 'Gaya menu'), pilihan('gaya', [{ id: 'klasik', judul: 'Klasik', ket: 'Kartu teks dengan gambar dan daftar menu' }, { id: 'v2', judul: 'Bergambar', ket: 'Kartu bergambar dengan jam, cuaca, dan tips' }], aturan.gayaMenu), teks('small', 'Dipakai saat orang mengetik menu.'), baris(teks('button', 'Simpan'), el('a', { href: '#/gambar', textContent: 'Ganti gambar menu' })));
      form.onsubmit = (event) => { event.preventDefault(); void simpanAturan({ gayaMenu: nilai(form, 'gaya') }, event.submitter); };
      return form;
    },
    'Jadwal sholat': async () => {
      const grup = bot.status === 'aktif' ? await pilihGrup(atur.nomor, atur.sholat.grup) : null;
      const kota = isian('kota', 'Kota', { tag: 'select' });
      kota.querySelector('select').append(...atur.kota.map((nama) => el('option', { value: nama, textContent: nama })));
      kota.querySelector('select').value = atur.sholat.kota;
      const nyala = saklar('Aktifkan pengingat', 'Dikirim 5 menit sebelum waktu sholat dan saat waktunya tiba.', atur.sholat.aktif);
      return el('form', { className: 'panel', onsubmit: kirim('sholat', (f) => ({ aktif: nyala.kotak.checked, kota: nilai(f, 'kota'), grup: grup?.list.length ? grup.baca() : atur.sholat.grup }), tampil) }, nyala, kota,
        tabel(atur.sholat.waktu.map((item) => item.nama), [atur.sholat.waktu.map((item) => item.jam)], ''), teks('small', 'Waktu hari ini menurut jam setempat, dihitung dari posisi matahari. Bisa berbeda 1 sampai 2 menit dari jadwal Kemenag.'),
        grup ? grup.node : catatan('Nyalakan bot dulu untuk memilih grup tujuan.', 'perlu'), el('div', {}, teks('button', 'Simpan jadwal sholat')));
    },
    Pesan: () => {
      const form = el('form', { className: 'panel', onsubmit: kirim('pesan', (f) => Object.fromEntries(Object.keys(atur.pesanBawaan).map((id) => [id, f.querySelector(`#pesan-${id}`) ? nilai(f, `pesan-${id}`) : atur.pesan[id]]))) }, teks('h2', 'Pesan bot'),
        Object.entries(atur.pesanBawaan).filter(([id]) => !atur.utama || ['mati', 'sholat', 'tarhim'].includes(id)).map(([id, bawaan]) => el('div', {}, isian(`pesan-${id}`, NAMA_PESAN[id] || id, { tag: 'textarea', value: atur.pesan[id] || bawaan, maxLength: 1000 }), tombol('Pakai bawaan', () => { form.querySelector(`#pesan-${id}`).value = bawaan; }, 'teks'))),
        catatan('Kata yang diganti otomatis: {botname} {user} {time} {date}. Khusus pesan sholat: {prayer} {city} {time} {botname}.'), el('div', {}, teks('button', 'Simpan semua pesan')));
      return form;
    },
    Cadangan: () => [panel(teks('h2', 'Unduh cadangan'), teks('p', 'Berisi nama, aturan, pesan, perintah, larangan, dan pengaturan grup bot ini. Sesi WhatsApp tidak ikut, jadi aman disimpan.'), el('div', {}, el('a', { className: 'tombol', href: `/api/cadangan?nomor=${atur.nomor}`, download: '', textContent: 'Unduh cadangan' }))),
      panel(teks('h2', 'Pulihkan cadangan'), teks('p', 'Pengaturan sekarang diganti isi berkas. Kalau berkasnya rusak, tidak ada yang berubah.'), unggah(['Pilih berkas cadangan', 'Berkas .json dari tombol di atas.'], 'application/json,.json', (file) => void jalankan(null, async () => {
        if (file.size > 4 * 1048576) throw new Error('Berkas terlalu besar.');
        let isiBerkas;
        try { isiBerkas = JSON.parse(await file.text()); } catch { throw new Error('Berkas ini bukan cadangan yang sah.'); }
        if (!confirm(`Pulihkan cadangan ${file.name}? Pengaturan bot sekarang akan diganti.`)) return;
        await api('atur/pulihkan', { nomor: atur.nomor, data: isiBerkas });
        pesan('Cadangan dipulihkan.');
        await muat();
      })))],
    Reset: () => panel(teks('h2', 'Reset pengaturan'), teks('p', 'Nama, watermark, aturan, pesan, perintah, larangan, jadwal sholat, dan masa sewa grup kembali ke awal. Sesi WhatsApp, paket, dan pengaturan di tiap grup tidak dihapus.'),
      el('div', {}, tombol('Reset pengaturan', async (b) => { if (confirm('Reset semua pengaturan bot ini? Tindakan ini tidak bisa dibatalkan.') && (await simpan('reset', {}, b, 'Pengaturan direset.'))) await muat(); }, 'bahaya')))
  };
  const daftarTab = atur.utama ? TAB_UTAMA : TAB;
  const tampil = async () => {
    if (!daftarTab.includes(tabAktif)) tabAktif = TAB[0];
    tab.replaceChildren(...daftarTab.map((nama) => el('button', { type: 'button', textContent: nama, 'aria-pressed': String(nama === tabAktif), onclick: () => { tabAktif = nama; void tampil(); } })));
    wadah.replaceChildren(...[await bagian[tabAktif]()].flat().filter(Boolean));
  };
  void tampil();
  return [tab, wadah];
});

