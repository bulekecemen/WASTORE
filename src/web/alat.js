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

export const pilihan = (nama, daftar, terpilih) =>
  el('div', { className: 'pilih' }, daftar.map(({ id, judul, ket }) =>
    el('label', {}, el('input', { type: 'radio', name: nama, value: id, checked: id === terpilih }), el('span', {}, teks('b', judul), ket))));

/** Dialog berisi form. `simpan` mengembalikan true bila dialog boleh ditutup. */
export function dialog(judul, isi, tombolTeks, simpan) {
  const box = $('dialog');
  const form = el('form', {}, teks('h2', judul), isi, el('div', { className: 'baris' },
    el('button', { textContent: tombolTeks }), tombol('Batal', () => box.close())));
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
    el('div', { className: 'balon' }, teks('b', `🛍️ ${tampil.toUpperCase()}`), el('br'), `Nama: ${tampil}`, el('br'), 'Mode: Publik', el('br'),
      teks('small', trial || !nama ? INFO.footer : `© ${nama}`))
  ];
}
