/* global document */
/** Alat bersama halaman web. Semua teks dari server masuk lewat textContent, tidak pernah sebagai HTML. */
export const $ = (id) => document.getElementById(id);
export const INFO = JSON.parse($('info').textContent);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'data') Object.assign(node.dataset, value);
    else if (key.includes('-') || key === 'for' || key === 'role') node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false && child !== ''));
  return node;
}
export const teks = (tag, isi, className = '') => el(tag, { textContent: isi, className });
export const panel = (...isi) => el('section', { className: 'panel' }, ...isi);
/** Karcis: isi di kiri, potongan sobek di kanan. */
export const karcis = (kiri, kanan, kelas = '') => el('article', { className: `karcis ${kelas}` }, el('div', {}, kiri), el('div', {}, kanan));
export const baris = (...isi) => el('div', { className: 'baris' }, ...isi);
export const catatan = (isi, jenis = '') => teks('p', isi, `catatan ${jenis}`);
export const samar = (nomor) => String(nomor).replace(/^(\d{4})\d+(\d{4})$/, '$1****$2');

export function gambarSvg(d, isi = 'none') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: isi, stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

/** Sakelar dengan keterangan. `saat(nyala)` mengembalikan false bila gagal, lalu sakelar kembali. */
export function saklar(judul, ket, nyala, saat) {
  const input = el('input', { type: 'checkbox', checked: nyala });
  input.onchange = async () => { if (saat && (await saat(input.checked, input)) === false) input.checked = !input.checked; };
  const label = el('label', { className: 'saklar' }, el('span', {}, teks('b', judul), ket && teks('small', ket)), input);
  return Object.assign(label, { kotak: input });
}

export function tabel(kepala, isi, kosong) {
  if (!isi.length) return teks('p', kosong);
  return el('div', { className: 'gulung' }, el('table', { className: 'tumpuk' }, el('thead', {}, el('tr', {}, kepala.map((nama) => teks('th', nama)))),
    el('tbody', {}, isi.map((kolom) => el('tr', {}, kolom.map((nilaiKolom, index) => el('td', { data: { l: kepala[index] } }, nilaiKolom instanceof Object ? nilaiKolom : teks('span', nilaiKolom ?? '-'))))))));
}

/** Area pilih berkas yang juga menerima tarik dan lepas. */
export function unggah(tulisan, terima, saat) {
  const input = el('input', { type: 'file', accept: terima });
  const kotak = el('label', { className: 'unggah' }, input, teks('b', tulisan[0]), teks('small', tulisan[1]));
  const pakai = (file) => { if (file) saat(file); };
  input.onchange = () => { pakai(input.files[0]); input.value = ''; };
  kotak.ondragover = (event) => { event.preventDefault(); kotak.classList.add('di-atas'); };
  kotak.ondragleave = () => kotak.classList.remove('di-atas');
  kotak.ondrop = (event) => { event.preventDefault(); kotak.classList.remove('di-atas'); pakai(event.dataTransfer.files[0]); };
  return kotak;
}

let pesanTimer = 0;
export function pesan(isi, salah = false) {
  const box = $('pesan');
  box.textContent = isi;
  box.className = salah ? 'salah' : '';
  box.hidden = false;
  clearTimeout(pesanTimer);
  pesanTimer = setTimeout(() => { box.hidden = true; }, salah ? 7000 : 4000);
}

export async function api(jalur, isi) {
  let res;
  const opsi = isi === undefined ? {} : { method: 'POST', headers: { 'x-jadibot-web': '1' }, body: isi instanceof Blob ? isi : JSON.stringify(isi) };
  try {
    res = await fetch(`/api/${jalur}`, opsi);
  } catch {
    throw new Error('Tidak bisa terhubung ke server.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Terjadi kesalahan.'), { status: res.status });
  return data;
}

let saatKeluar = () => {};
export const pasangKeluar = (fn) => { saatKeluar = fn; };

/** Jalankan aksi dengan tombol dikunci. Hasilnya undefined bila gagal. */
export async function jalankan(tombol, kerja) {
  if (tombol) tombol.disabled = true;
  try {
    return await kerja();
  } catch (error) {
    if (error.status === 401) saatKeluar();
    pesan(error.message, true);
    return undefined;
  } finally {
    if (tombol) tombol.disabled = false;
  }
}

export const tombol = (isi, kerja, className = 'polos') =>
  el('button', { type: 'button', className, textContent: isi, onclick: (event) => kerja(event.currentTarget) });

export const waktu = (ms, jam = true) =>
  new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'long', ...(jam ? { hour: '2-digit', minute: '2-digit' } : { year: 'numeric' }) });

export function isian(id, label, props = {}, ket = '') {
  const input = el(props.tag || 'input', { id, name: id, ...Object.fromEntries(Object.entries(props).filter(([key]) => key !== 'tag')) });
  return el('div', {}, el('label', { for: id, textContent: label }), input, ket && teks('small', ket));
}

/** Isian kata sandi dengan tombol untuk melihatnya. */
export function isianSandi(id, label, props = {}, ket = '') {
  const kotak = isian(id, label, { type: 'password', required: true, autocomplete: 'current-password', ...props }, ket);
  const input = kotak.querySelector('input');
  const lihat = tombol('Lihat', () => {
    const buka = input.type === 'password';
    input.type = buka ? 'text' : 'password';
    lihat.textContent = buka ? 'Sembunyikan' : 'Lihat';
    input.focus();
  }, 'teks');
  lihat.setAttribute('aria-label', `Lihat atau sembunyikan ${label.toLowerCase()}`);
  const wadah = el('div', { className: 'bungkus-sandi' });
  input.replaceWith(wadah);
  wadah.append(input, lihat);
  return kotak;
}

export const pilihan = (nama, daftar, terpilih) =>
  el('div', { className: 'pilih' }, daftar.filter(Boolean).map(({ id, judul, ket }) =>
    el('label', {}, el('input', { type: 'radio', name: nama, value: id, checked: id === terpilih }), el('span', {}, teks('b', judul), ket))));

/** Dialog berisi form. `simpan` mengembalikan true bila dialog boleh ditutup; tanpa `simpan`, isinya hanya dibaca. */
export function dialog(judul, isi, tombolTeks, simpan) {
  const box = $('dialog');
  const form = el('form', {}, teks('h2', judul), isi, el('div', { className: 'baris' },
    simpan && el('button', { textContent: tombolTeks }), tombol(simpan ? 'Batal' : 'Tutup', () => box.close())));
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (await jalankan(event.submitter, () => simpan(form))) box.close();
  };
  box.replaceChildren(form);
  box.showModal();
}
export const nilai = (form, nama) => form.querySelector(`[name="${nama}"]:checked`)?.value ?? form.querySelector(`[name="${nama}"]:not([type=radio])`)?.value ?? '';

/** Contoh balasan bot: memperlihatkan nama dan watermark yang akan tampil. */
export function contohMenu(nama, trial) {
  const tampil = nama || INFO.nama;
  return [
    teks('div', '!menu', 'balon aku'),
    el('div', { className: 'balon' }, teks('b', tampil), el('br'), `Nama: ${tampil}`, el('br'), 'Mode: Publik', el('br'),
      teks('small', trial || !nama ? INFO.footer : `© ${nama}`))
  ];
}
