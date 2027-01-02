/* global document, window, matchMedia, devicePixelRatio, requestAnimationFrame, IntersectionObserver, ResizeObserver */
/** Gerak dan interaksi halaman. Semuanya hiasan: tanpa berkas ini, isi halaman tetap lengkap. */
import { INFO, el, teks } from './alat.js';

export const tenang = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const jedaMs = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Jalankan `mulai(node)` sekali saat elemen pertama kali terlihat. */
function saatTerlihat(nodes, mulai) {
  const pengamat = new IntersectionObserver((daftar) => {
    for (const { target, isIntersecting } of daftar) {
      if (!isIntersecting) continue;
      pengamat.unobserve(target);
      mulai(target);
    }
  }, { rootMargin: '0px 0px -8% 0px' });
  for (const node of nodes) pengamat.observe(node);
}

/** Angka menghitung naik, lalu kembali ke teks aslinya supaya formatnya tidak berubah. */
function hitungNaik(node) {
  const akhir = node.textContent;
  const cocok = akhir.match(/^(\D*)([\d.]+)(.*)$/s);
  const tujuan = Number(cocok?.[2].replaceAll('.', ''));
  if (!tujuan || tenang()) return;
  const mulai = performance.now();
  const langkah = (kini) => {
    const maju = Math.min(1, (kini - mulai) / 900);
    node.textContent = maju === 1 ? akhir : `${cocok[1]}${Math.round(tujuan * (1 - (1 - maju) ** 3)).toLocaleString('id-ID')}${cocok[3]}`;
    if (maju < 1 && node.isConnected) requestAnimationFrame(langkah);
  };
  requestAnimationFrame(langkah);
}

/** Titik arsir komik yang bergelombang dan membesar di dekat jari atau kursor. */
function arsirHidup(wadah) {
  const kanvas = el('canvas', { className: 'arsir-hidup', 'aria-hidden': 'true' });
  wadah.prepend(kanvas);
  const gambar = kanvas.getContext('2d');
  const titik = { x: -999, y: -999 };
  let lebar = 0;
  let tinggi = 0;
  let terlihat = false;
  let terakhir = 0;
  let warna = '#047857';
  const ukur = () => {
    warna = window.getComputedStyle(wadah).getPropertyValue('--hijau').trim() || warna;
    const skala = Math.min(2, devicePixelRatio || 1);
    lebar = wadah.clientWidth;
    tinggi = wadah.clientHeight;
    kanvas.width = lebar * skala;
    kanvas.height = tinggi * skala;
    gambar.setTransform(skala, 0, 0, skala, 0, 0);
    lukis(0);
  };
  const lukis = (kini) => {
    gambar.clearRect(0, 0, lebar, tinggi);
    gambar.fillStyle = warna;
    gambar.globalAlpha = 0.16;
    gambar.beginPath();
    for (let y = 8; y < tinggi; y += 15) {
      for (let x = (y % 2 ? 8 : 15); x < lebar; x += 15) {
        const pudar = Math.max(0, x / lebar - y / tinggi + 0.45);
        const gelombang = Math.sin(x / 70 + y / 50 + kini / 900) * 0.7;
        const dekat = Math.max(0, 1 - Math.hypot(x - titik.x, y - titik.y) / 110) * 5;
        const jari = Math.min(7, pudar * (2.2 + gelombang) + dekat);
        if (jari < 0.35) continue;
        gambar.moveTo(x + jari, y);
        gambar.arc(x, y, jari, 0, 6.3);
      }
    }
    gambar.fill();
  };
  const putar = (kini) => {
    if (!wadah.isConnected || !terlihat) return;
    if (kini - terakhir > 40) {
      terakhir = kini;
      lukis(kini);
    }
    requestAnimationFrame(putar);
  };
  new ResizeObserver(ukur).observe(wadah);
  if (tenang()) return;
  new IntersectionObserver(([entri]) => {
    const mulai = entri.isIntersecting && !terlihat;
    terlihat = entri.isIntersecting;
    if (mulai) requestAnimationFrame(putar);
  }).observe(wadah);
  wadah.addEventListener('pointermove', (event) => {
    const kotak = wadah.getBoundingClientRect();
    titik.x = event.clientX - kotak.left;
    titik.y = event.clientY - kotak.top;
  });
  wadah.addEventListener('pointerleave', () => { titik.x = -999; });
}

// ---------- Percakapan contoh ----------
const ADEGAN = [
  ['!menu', () => el('div', { className: 'balon' }, teks('b', '🛍️ BUDI BOT'), el('br'), 'Nama: Budi Bot', el('br'), 'Mode: Publik', el('br'), teks('small', '© Budi Bot'))],
  ['!sticker', () => el('div', { className: 'stiker', role: 'img', 'aria-label': 'Stiker dari foto' })],
  ['!brat halo dunia', () => teks('div', 'halo dunia', 'stiker brat')],
  ['!calc 12*8', () => el('div', { className: 'balon' }, teks('b', '12*8 = 96'))],
  ['!kick @spammer', () => el('div', { className: 'balon' }, 'Anggota dikeluarkan dari grup.')]
];

export function obrolanHidup() {
  const layar = el('div', { className: 'layar' });
  const tombol = ADEGAN.map(([perintah], index) => el('button', { type: 'button', className: 'cip', textContent: perintah, onclick: () => { otomatis = false; void main(index); } }));
  const panel = el('div', { className: 'obrolan' }, layar, el('div', { className: 'baris cip-baris', role: 'group', 'aria-label': 'Coba contoh perintah' }, tombol));
  let otomatis = !tenang();
  let giliran = 0;
  async function main(index) {
    const ini = ++giliran;
    tombol.forEach((item, urut) => item.setAttribute('aria-pressed', String(urut === index)));
    const [perintah, balas] = ADEGAN[index];
    const kirim = el('div', { className: 'balon aku muncul' });
    layar.replaceChildren(kirim);
    if (tenang()) kirim.textContent = perintah;
    else {
      for (let huruf = 1; huruf <= perintah.length; huruf += 1) {
        kirim.textContent = perintah.slice(0, huruf);
        await jedaMs(38);
        if (ini !== giliran) return;
      }
      const ketik = el('div', { className: 'balon ketik muncul', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
      layar.append(ketik);
      await jedaMs(750);
      if (ini !== giliran) return;
      ketik.remove();
    }
    const jawaban = balas();
    jawaban.classList.add('muncul');
    layar.append(jawaban);
    await jedaMs(2600);
    while (document.hidden) await jedaMs(1000);
    if (otomatis && ini === giliran && panel.isConnected) void main((index + 1) % ADEGAN.length);
  }
  void main(0);
  return panel;
}

/** Nama perintah asli yang berjalan. Salinan kedua hanya supaya putarannya tidak terputus. */
export function pitaBerjalan() {
  const isi = (salinan) => el('div', salinan ? { 'aria-hidden': 'true' } : {}, INFO.contoh.map((cmd) => teks('span', `!${cmd}`)));
  return el('div', { className: 'pita-jalan' }, el('div', { className: 'rel' }, isi(false), isi(true)));
}

/** Panel sampul bergeser sedikit mengikuti kursor, atau mengikuti gulir di HP. */
function kedalaman(sampul) {
  if (tenang()) return;
  const atur = (x, y) => {
    sampul.style.setProperty('--gx', `${x.toFixed(1)}px`);
    sampul.style.setProperty('--gy', `${y.toFixed(1)}px`);
  };
  sampul.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    const kotak = sampul.getBoundingClientRect();
    atur(((event.clientX - kotak.left) / kotak.width - 0.5) * -22, ((event.clientY - kotak.top) / kotak.height - 0.5) * -16);
  });
  sampul.addEventListener('pointerleave', () => atur(0, 0));
  const gulir = () => {
    if (!sampul.isConnected) return window.removeEventListener('scroll', gulir);
    if (window.scrollY < 1200 && matchMedia('(hover: none)').matches) atur(0, window.scrollY * -0.045);
  };
  window.addEventListener('scroll', gulir, { passive: true });
}

/** Pasang semua gerak halaman depan setelah isinya masuk ke dokumen. */
export function hidupkanDepan(akar) {
  arsirHidup(akar.querySelector('.obrolan'));
  kedalaman(akar.querySelector('.sampul'));
  if (tenang()) return;
  saatTerlihat(akar.querySelectorAll('.pita .angka, .pita h2[data-hitung]'), hitungNaik);
  for (const grup of akar.querySelectorAll('.langkah, .harga, .menu-fitur')) {
    [...grup.children].forEach((anak, index) => { anak.style.setProperty('--urut', index % 6); });
    grup.classList.add('siap');
    saatTerlihat([grup], () => grup.classList.add('tampil'));
  }
}

export function hidupkanDalam(akar) {
  if (!tenang()) akar.querySelectorAll('.empat .angka').forEach(hitungNaik);
}

/** Ledakan bintang komik, dipakai saat bot berhasil menyala. */
export function ledakan(tulisan) {
  if (tenang()) return;
  const serpih = Array.from({ length: 18 }, (_, index) => {
    const bintang = el('i');
    const sudut = (index / 18) * Math.PI * 2;
    const jauh = 130 + (index % 3) * 60;
    bintang.style.setProperty('--x', `${Math.cos(sudut) * jauh}px`);
    bintang.style.setProperty('--y', `${Math.sin(sudut) * jauh}px`);
    return bintang;
  });
  const lapis = el('div', { className: 'ledakan', 'aria-hidden': 'true' }, serpih, el('div', { className: 'bintang' }, teks('b', tulisan)));
  document.body.append(lapis);
  setTimeout(() => lapis.remove(), 2200);
}

/** Cipratan tinta di tempat tombol ditekan. */
document.addEventListener('pointerdown', (event) => {
  const tombol = event.target.closest?.('button:not(.teks), .tombol');
  if (!tombol || tombol.disabled || tenang()) return;
  const kotak = tombol.getBoundingClientRect();
  const tinta = el('span', { className: 'cipratan', 'aria-hidden': 'true' });
  tinta.style.left = `${event.clientX - kotak.left}px`;
  tinta.style.top = `${event.clientY - kotak.top}px`;
  tombol.append(tinta);
  setTimeout(() => tinta.remove(), 500);
});

/** Ganti halaman dengan gerakan naik singkat. */
export function denganTransisi(ganti) {
  if (tenang() || typeof document.startViewTransition !== 'function' || document.hidden) return ganti();
  const transisi = document.startViewTransition(ganti);
  // Dilewati browser saat pengguna berpindah cepat; halamannya tetap berganti.
  transisi.ready.catch(() => {});
  transisi.finished.catch(() => {});
}
