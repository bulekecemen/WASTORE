/* global document, window, matchMedia, devicePixelRatio, requestAnimationFrame, IntersectionObserver */
/** Efek visual. Semuanya hiasan: saat dimatikan di Profil, isi halaman tidak berubah. */
import { INFO, contohMenu, el, teks } from './alat.js';

export const efekHidup = () => document.documentElement.dataset.efek === 'hidup';
export function aturEfek(hidup) {
  document.documentElement.dataset.efek = hidup ? 'hidup' : 'mati';
  localStorage.setItem('efek', hidup ? 'hidup' : 'mati');
}

/** Cap besar di tengah layar, untuk kejadian penting seperti bot menyala. */
export function cap(tulisan) {
  if (!efekHidup()) return;
  const lapis = el('div', { className: 'cap', 'aria-hidden': 'true' }, teks('b', tulisan));
  document.body.append(lapis);
  setTimeout(() => lapis.remove(), 1900);
}

/** Angka menghitung naik, lalu kembali ke teks aslinya. */
function hitungNaik(node) {
  const akhir = node.textContent;
  const cocok = akhir.match(/^(\D*)([\d.]+)(.*)$/s);
  const tujuan = Number(cocok?.[2].replaceAll('.', ''));
  if (!tujuan || tujuan < 3) return;
  const mulai = performance.now();
  const langkah = (kini) => {
    const maju = Math.min(1, (kini - mulai) / 750);
    node.textContent = maju === 1 ? akhir : `${cocok[1]}${Math.round(tujuan * (1 - (1 - maju) ** 3)).toLocaleString('id-ID')}${cocok[3]}`;
    if (maju < 1 && node.isConnected) requestAnimationFrame(langkah);
  };
  requestAnimationFrame(langkah);
}
export function hidupkanAngka(akar) {
  if (efekHidup()) akar.querySelectorAll('.empat .angka, .karcis.besar .angka').forEach(hitungNaik);
}

let baruTimer = 0;
/** Tandai halaman yang baru dibuka supaya efek masuk tidak berulang setiap data diperbarui. */
export function bukaHalaman(wadah, arah) {
  wadah.style.setProperty('--arah', arah);
  wadah.classList.remove('baru');
  void wadah.offsetWidth;
  wadah.classList.add('baru');
  clearTimeout(baruTimer);
  baruTimer = setTimeout(() => wadah.classList.remove('baru'), 2000);
}

/** Penanda menu bergeser dari tempat lamanya. `dari` = posisi kiri sebelum menu digambar ulang. */
export function geserPenanda(link, dari) {
  if (!link || dari === null || !efekHidup()) return;
  const jarak = dari - link.getBoundingClientRect().left;
  if (Math.abs(jarak) < 2) return;
  link.animate([{ transform: `translateX(${jarak}px) skewX(-10deg)` }, { transform: 'skewX(-10deg)' }], { duration: 280, easing: 'cubic-bezier(.3,1.25,.5,1)', pseudoElement: '::before' });
}

// ---------- Halaman depan ----------
const jedaMs = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const NAMA = ['Budi Bot', 'Warung Sari', 'Raka Store', 'Kelas 9B'];
const ADEGAN = [
  ['!menu', (nama) => contohMenu(nama, false)[1]],
  ['!sticker', () => el('div', { className: 'stiker', role: 'img', 'aria-label': 'Stiker dari foto' })],
  ['!brat halo dunia', () => teks('div', 'halo dunia', 'stiker brat')],
  ['!calc 12*8', () => el('div', { className: 'balon' }, teks('b', '12*8 = 96'))],
  ['!kick @spammer', () => el('div', { className: 'balon' }, 'Anggota dikeluarkan dari grup.')]
];

/**
 * Chat contoh yang mengetik sendiri. Sebelum pengunjung mengisi nama, nama contohnya ikut berganti.
 * @param {() => string} ambilNama nama yang diketik pengunjung, atau kosong
 * @param {(nama: string) => void} tulisNama menulis nama ke karcis
 */
export function obrolanHidup(ambilNama, tulisNama) {
  const layar = el('div', { className: 'obrolan' });
  let otomatis = efekHidup();
  let giliran = 0;
  let urutanNama = 0;
  const cip = ADEGAN.map(([perintah], index) => el('button', { type: 'button', className: 'cip', textContent: perintah.split(' ')[0], onclick: () => { otomatis = false; void main(index); } }));
  const nama = () => ambilNama() || (otomatis ? NAMA[urutanNama % NAMA.length] : 'Nama botmu');
  async function ketik(tulisan, tulis, ini, jeda) {
    for (let huruf = 1; huruf <= tulisan.length; huruf += 1) {
      if (ini !== giliran) return false;
      tulis(tulisan.slice(0, huruf));
      await jedaMs(jeda);
    }
    return ini === giliran;
  }
  async function main(index) {
    const ini = ++giliran;
    cip.forEach((item, urut) => item.setAttribute('aria-pressed', String(urut === index)));
    const [perintah, balas] = ADEGAN[index];
    const kirim = el('div', { className: 'balon aku muncul' });
    layar.replaceChildren();
    if (!efekHidup()) {
      kirim.textContent = perintah;
      tulisNama(nama());
      layar.replaceChildren(kirim, balas(nama()));
      return;
    }
    if (index === 0 && otomatis && !ambilNama()) {
      if (!(await ketik(nama(), (isi) => { if (!ambilNama()) tulisNama(isi); }, ini, 70))) return;
    } else tulisNama(nama());
    layar.replaceChildren(kirim);
    if (!(await ketik(perintah, (isi) => { kirim.textContent = isi; }, ini, 45))) return;
    const menunggu = el('div', { className: 'balon ketik muncul', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
    layar.append(menunggu);
    await jedaMs(700);
    if (ini !== giliran) return;
    const jawaban = balas(nama());
    jawaban.classList.add('muncul');
    menunggu.replaceWith(jawaban);
    await jedaMs(2400);
    while (document.hidden) await jedaMs(1000);
    if (!otomatis || ini !== giliran || !layar.isConnected) return;
    if (index === ADEGAN.length - 1) urutanNama += 1;
    void main((index + 1) % ADEGAN.length);
  }
  void main(0);
  return {
    node: el('div', { className: 'susun' }, layar, el('div', { className: 'baris cip-baris', role: 'group', 'aria-label': 'Coba contoh perintah' }, cip)),
    /** Pengunjung mengetik nama: langsung perlihatkan menunya. */
    namaBerubah() {
      giliran += 1;
      cip.forEach((item, urut) => item.setAttribute('aria-pressed', String(urut === 0)));
      tulisNama(nama());
      layar.replaceChildren(teks('div', '!menu', 'balon aku'), ADEGAN[0][1](nama()));
    }
  };
}

/** Nama perintah asli yang berjalan. Salinan kedua hanya supaya putarannya tidak terputus. */
export function pitaBerjalan() {
  const isi = (salinan) => el('div', salinan ? { 'aria-hidden': 'true' } : {}, INFO.contoh.map((cmd) => teks('span', `!${cmd}`)));
  return el('div', { className: 'pita-jalan' }, el('div', { className: 'rel' }, isi(false), isi(true)));
}

/** Langkah, harga, dan angka bergerak saat pertama kali terlihat. */
export function hidupkanDepan(akar) {
  if (!efekHidup()) return;
  const pengamat = new IntersectionObserver((daftar) => {
    for (const { target, isIntersecting } of daftar) {
      if (!isIntersecting) continue;
      pengamat.unobserve(target);
      if (target.matches('h2')) hitungNaik(target);
      else target.classList.add('tampil');
    }
  }, { rootMargin: '0px 0px -12% 0px' });
  for (const grup of akar.querySelectorAll('.langkah, .harga')) {
    [...grup.children].forEach((anak, index) => anak.style.setProperty('--urut', index));
    grup.classList.add('siap');
    pengamat.observe(grup);
  }
  for (const judul of akar.querySelectorAll('h2[data-hitung]')) pengamat.observe(judul);
}

// ---------- Hujan neon di karcis ----------
const TETES = Array.from({ length: 34 }, (_, index) => ({ x: Math.random(), y: Math.random(), laju: 0.25 + Math.random() * 0.45, panjang: 12 + Math.random() * 26, merah: index % 4 === 0 }));
/** Kanvas hujan untuk ditaruh paling depan di karcis. Berhenti sendiri saat tidak terlihat. */
export function hujan() {
  const kanvas = el('canvas', { className: 'hujan', 'aria-hidden': 'true' });
  const kuas = kanvas.getContext('2d');
  let lalu = 0;
  let terpasang = false;
  const putar = (kini) => {
    if (!kanvas.isConnected) {
      // Kanvas dibuat sesaat sebelum dipasang; setelah dilepas, berhenti.
      if (!terpasang && kini - mulai < 2000) requestAnimationFrame(putar);
      return;
    }
    terpasang = true;
    requestAnimationFrame(putar);
    const kotak = kanvas.getBoundingClientRect();
    if (kini - lalu < 33 || kotak.bottom < 0 || kotak.top > window.innerHeight) return;
    const selang = Math.min(0.1, (kini - lalu) / 1000);
    lalu = kini;
    kuas.clearRect(0, 0, kanvas.width, kanvas.height);
    if (!efekHidup()) return;
    const skala = Math.min(2, devicePixelRatio || 1);
    const lebar = kanvas.clientWidth;
    const tinggi = kanvas.clientHeight;
    if (kanvas.width !== Math.round(lebar * skala) || kanvas.height !== Math.round(tinggi * skala)) {
      kanvas.width = Math.round(lebar * skala);
      kanvas.height = Math.round(tinggi * skala);
    }
    kuas.setTransform(skala, 0, 0, skala, 0, 0);
    kuas.lineWidth = 2;
    for (const tetes of TETES) {
      tetes.y += tetes.laju * selang;
      if (tetes.y > 1.2) Object.assign(tetes, { y: -0.2, x: Math.random() * 1.1 });
      const y = tetes.y * tinggi;
      const x = tetes.x * lebar - y * 0.18;
      kuas.strokeStyle = tetes.merah ? '#ff7ab8' : '#5fe3ec';
      kuas.globalAlpha = 0.16 + tetes.laju * 0.3;
      kuas.beginPath();
      kuas.moveTo(x, y);
      kuas.lineTo(x + tetes.panjang * 0.18, y - tetes.panjang);
      kuas.stroke();
    }
  };
  const mulai = performance.now();
  requestAnimationFrame(putar);
  return kanvas;
}

// ---------- Karcis miring mengikuti kursor atau kemiringan HP ----------
function miringkan(karcis, x, y) {
  karcis.style.setProperty('--ry', `${(x * 9).toFixed(2)}deg`);
  karcis.style.setProperty('--rx', `${(y * -7).toFixed(2)}deg`);
  karcis.style.setProperty('--kx', `${Math.round(50 - x * 90)}%`);
  karcis.classList.add('disorot');
}
const luruskan = (karcis) => {
  for (const nama of ['--rx', '--ry']) karcis.style.removeProperty(nama);
  karcis.classList.remove('disorot');
};
document.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'mouse' || !efekHidup()) return;
  const karcis = event.target.closest?.('.karcis.miring');
  for (const lain of document.querySelectorAll('.karcis.miring.disorot')) if (lain !== karcis) luruskan(lain);
  if (!karcis) return;
  const kotak = karcis.getBoundingClientRect();
  miringkan(karcis, (event.clientX - kotak.left) / kotak.width - 0.5, (event.clientY - kotak.top) / kotak.height - 0.5);
});
if (matchMedia('(hover: none)').matches) {
  const batas = (nilai) => Math.max(-0.5, Math.min(0.5, nilai));
  let acuan = null;
  let terakhir = 0;
  window.addEventListener('deviceorientation', ({ beta, gamma }) => {
    const karcis = document.querySelector('.karcis.miring');
    if (beta === null || gamma === null || !karcis || !efekHidup() || performance.now() - terakhir < 50) return;
    terakhir = performance.now();
    acuan ??= { beta, gamma };
    // Acuan ikut bergeser pelan, jadi karcis kembali lurus bila HP ditahan di posisi baru.
    acuan.beta += (beta - acuan.beta) * 0.02;
    acuan.gamma += (gamma - acuan.gamma) * 0.02;
    const x = batas((gamma - acuan.gamma) / 40);
    const y = batas((beta - acuan.beta) / 40);
    if (Math.hypot(x, y) > 0.04) miringkan(karcis, x, y);
    else luruskan(karcis);
  });
}

/** Serpihan kecil saat sakelar dinyalakan. */
document.addEventListener('change', ({ target }) => {
  if (!target.matches?.('.saklar input') || !target.checked || !efekHidup()) return;
  const kotak = target.getBoundingClientRect();
  for (let index = 0; index < 9; index += 1) {
    const serpih = el('i', { className: 'percik', 'aria-hidden': 'true' });
    const sudut = (index / 9) * Math.PI * 2;
    serpih.style.left = `${kotak.left + kotak.width * 0.7}px`;
    serpih.style.top = `${kotak.top + kotak.height / 2}px`;
    serpih.style.background = ['#5fe3ec', '#ff7ab8', '#ffc46b'][index % 3];
    document.body.append(serpih);
    serpih.animate([{ transform: 'skewX(-10deg)' }, { transform: `translate(${Math.cos(sudut) * 46}px,${Math.sin(sudut) * 38}px) skewX(-10deg) scale(.2)`, opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.1,.8,.3,1)' }).finished.finally(() => serpih.remove());
  }
});
