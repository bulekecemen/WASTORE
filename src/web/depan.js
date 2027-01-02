/* global document, window, location, matchMedia, innerWidth, innerHeight, getComputedStyle, requestAnimationFrame, cancelAnimationFrame, addEventListener */
/** Halaman depan: pita yang menari, maskot yang ronda, dan lompatannya ke tombol yang ditekan. */
import { pasangPemanjat, ucap } from './pemanjat.js';

const akar = document.documentElement;
const maskot = document.getElementById('maskot');
const kanvas = document.getElementById('pita');
const kuas = kanvas.getContext('2d');
const tombolJeda = document.getElementById('jeda');
const tenang = matchMedia('(prefers-reduced-motion: reduce)');
const SKALA = 0.5;          // kanvas digambar setengah ukuran lalu diregangkan, jauh lebih ringan
const JEDA_GAMBAR = 1000 / 30; // paling banyak 30 gambar per detik
const UCAPAN = ['!antilink on', '!antijudol on', '!antispam on', 'Aman, Ndan.', '!antiraid on', 'Masih melek.'];
let atur = {};
let detik = 0;   // waktu tarian; tidak maju saat dijeda
let lalu = 0;
let bingkai = 0;
let dijeda = false;
/** Pilihan animasi dan tema dipakai bersama panel, jadi cukup diatur sekali. */
const simpanan = (kunci, nilai) => {
  try {
    if (nilai !== undefined) localStorage.setItem(kunci, nilai);
    return localStorage.getItem(kunci) || '';
  } catch {
    // Penyimpanan browser dimatikan.
    return '';
  }
};
let pilihan = simpanan('efek');
const diam = () => pilihan === 'mati' || (tenang.matches && pilihan !== 'hidup');

/** Baca semua variabel dari :root, jadi pengaturannya cukup di satu tempat. */
function bacaAturan() {
  const gaya = getComputedStyle(akar);
  const angka = (nama, bawaan) => { const nilai = parseFloat(gaya.getPropertyValue(nama)); return Number.isFinite(nilai) ? nilai : bawaan; };
  atur = {
    warna: [1, 2, 3, 4].map((n) => gaya.getPropertyValue(`--pita-${n}`).trim()),
    laju: angka('--latar-kecepatan', 1),
    goyang: angka('--latar-goyang', 1)
  };
  // Kecepatan jalan menentukan lama lintasan, dan panjang langkah menentukan irama kaki, supaya kaki tidak terlihat meluncur.
  const tinggi = maskot.offsetHeight || 120;
  const laju = Math.max(5, angka('--maskot-kecepatan', 64));
  maskot.style.setProperty('--lama-lintas', `${((innerWidth + maskot.offsetWidth * 1.3) / laju).toFixed(2)}s`);
  maskot.style.setProperty('--lama-langkah', `${((tinggi * 0.44) / laju).toFixed(2)}s`);
}

function ukur() {
  kanvas.width = Math.max(1, Math.round(innerWidth * SKALA));
  kanvas.height = Math.max(1, Math.round(innerHeight * SKALA));
  bacaAturan();
  lukis();
}

/** Empat pita lebar yang meliuk. Tebalnya membesar dan mengecil mengikuti ketukan, jadi terlihat menari. */
function lukis() {
  const { width: lebar, height: tinggi } = kanvas;
  const langkah = Math.max(10, lebar / 48);
  kuas.clearRect(0, 0, lebar, tinggi);
  atur.warna.forEach((warna, i) => {
    const ayun = tinggi * 0.085 * atur.goyang;
    const arah = i % 2 ? -1 : 1;
    const tengah = (x) => tinggi * (0.14 + i * 0.235) + Math.sin(x / (lebar * 0.19 + 60) + detik * 0.55 * arah + i * 1.9) * ayun + Math.sin(x / (lebar * 0.09 + 40) - detik * 0.9 * arah + i) * ayun * 0.42 + (x / lebar - 0.5) * tinggi * -0.16;
    const tebal = (x) => tinggi * 0.075 * (1 + 0.42 * Math.sin(detik * 1.5 + i * 1.3 + x / (lebar * 0.3 + 50)));
    kuas.beginPath();
    for (let x = -langkah; x <= lebar + langkah; x += langkah) kuas.lineTo(x, tengah(x) - tebal(x));
    for (let x = lebar + langkah; x >= -langkah; x -= langkah) kuas.lineTo(x, tengah(x) + tebal(x));
    kuas.fillStyle = warna;
    kuas.fill();
  });
}

function putar(kini) {
  bingkai = requestAnimationFrame(putar);
  const selang = kini - lalu;
  if (selang < JEDA_GAMBAR - 2) return;
  lalu = kini;
  detik += Math.min(selang, 100) / 1000 * atur.laju;
  lukis();
}

/** Satu-satunya tempat yang memutuskan jalan atau berhenti. */
function perbarui() {
  const berhenti = document.hidden || dijeda;
  akar.classList.toggle('statis', diam());
  akar.classList.toggle('jeda', berhenti);
  tombolJeda.textContent = dijeda || diam() ? 'Putar' : 'Jeda';
  tombolJeda.setAttribute('aria-label', dijeda || diam() ? 'Jalankan animasi' : 'Jeda animasi');
  cancelAnimationFrame(bingkai);
  bingkai = 0;
  if (berhenti || diam()) return lukis();
  lalu = performance.now();
  bingkai = requestAnimationFrame(putar);
}

document.addEventListener('visibilitychange', perbarui);
tenang.addEventListener('change', perbarui);
let tunda = 0;
addEventListener('resize', () => { clearTimeout(tunda); tunda = setTimeout(ukur, 150); });

tombolJeda.addEventListener('click', () => {
  if (diam()) {
    pilihan = 'hidup';
    dijeda = false;
    simpanan('efek', pilihan);
  } else dijeda = !dijeda;
  perbarui();
});
const tombolTema = document.getElementById('tema');
function pakaiTema(siang) {
  akar.dataset.tema = siang ? 'siang' : '';
  tombolTema.textContent = siang ? 'Malam' : 'Siang';
  tombolTema.dataset.ucap = siang ? 'Gelap lagi, yuk!' : 'Silau, Ndan!';
  bacaAturan();
  lukis();
}
tombolTema.addEventListener('click', () => {
  const siang = akar.dataset.tema !== 'siang';
  simpanan('tema', siang ? 'terang' : 'gelap');
  pakaiTema(siang);
});

// Setiap kali lewat, maskot mengucapkan hal lain.
let putaran = 0;
maskot.addEventListener('animationiteration', (event) => {
  if (event.target === maskot) ucap(UCAPAN[++putaran % UCAPAN.length]);
});

// ---------- Maskot melompat ke tombol yang ditekan ----------
const jedaMs = (ms) => new Promise((selesai) => { setTimeout(selesai, ms); });
const detikDari = (nama, bawaan) => { const nilai = getComputedStyle(akar).getPropertyValue(nama).trim(); const n = parseFloat(nilai); return Number.isFinite(n) ? n * (nilai.endsWith('ms') ? 1 : 1000) : bawaan; };
let giliran = 0;

/** Maskot naik ke `tombol`, mengucapkan `kalimat`, lalu kembali ronda. Selesai saat ia sudah cukup lama berdiri di sana. */
async function naik(tombol, kalimat) {
  const ini = ++giliran;
  document.getElementById('pelompat')?.remove();
  const asal = (document.querySelector('.pemanjat') || maskot).getBoundingClientRect();
  const tujuan = tombol.getBoundingClientRect();
  const aktor = maskot.cloneNode(true);
  aktor.id = 'pelompat';
  aktor.removeAttribute('style');
  aktor.style.setProperty('--lama-langkah', '.34s');
  aktor.setAttribute('aria-hidden', 'true');
  aktor.querySelector('.ucapan').textContent = kalimat;
  if (aktor.dataset.mode === 'sprite') aktor.querySelector('svg').remove();
  else aktor.querySelector('.sprite').remove();
  document.body.append(aktor);
  const lebar = aktor.offsetWidth;
  const tinggi = aktor.offsetHeight;
  // Berdiri di atas tombol; kalau tombolnya di tepi atas layar, ia menunggu di bawahnya.
  const diBawah = tujuan.top < tinggi + 44;
  const jepit = (nilai, maks) => Math.max(6, Math.min(nilai, maks));
  const x = jepit(tujuan.left + tujuan.width / 2 - lebar / 2, innerWidth - lebar - 6);
  const y = diBawah ? tujuan.bottom + 10 : tujuan.top - tinggi + 5;
  aktor.classList.toggle('bawah', diBawah);
  // Balon di sisi yang lapang, dan tidak pernah keluar layar.
  const balon = aktor.querySelector('.ucapan');
  const kiri = x + lebar / 2 > innerWidth / 2;
  aktor.classList.toggle('kiri', kiri);
  const ingin = diBawah ? (kiri ? x - balon.offsetWidth - 2 : x + lebar * 0.9) : kiri ? x + lebar * 0.42 - balon.offsetWidth : x + lebar * 0.6;
  balon.style.left = `${jepit(ingin, innerWidth - balon.offsetWidth - 8) - x}px`;
  document.body.classList.add('dipinjam');
  const di = (kiri, atas, putar = 0) => ({ transform: `translate(${kiri}px,${atas}px) rotate(${putar}deg)` });
  const mulaiX = jepit(asal.left, innerWidth - lebar - 6);
  const lama = detikDari('--maskot-lompat', 700);
  // Perangkat yang meminta sedikit gerak cukup mendapat naikan pendek di dekat tombol.
  const jalur = diam() ? [{ ...di(x, y + 46), opacity: 0 }, { ...di(x, y), opacity: 1 }] : [di(mulaiX, asal.top), { ...di(mulaiX + (x - mulaiX) * 0.55, Math.min(asal.top, y) - 54, x > mulaiX ? 14 : -14), offset: 0.62 }, di(x, y)];
  await aktor.animate(jalur, { duration: diam() ? 320 : lama, easing: 'cubic-bezier(.3,.1,.3,1)', fill: 'forwards' }).finished.catch(() => {});
  if (ini !== giliran) return;
  aktor.classList.add('tiba');
  await jedaMs(detikDari('--maskot-singgah', 1100));
  void (async () => {
    await jedaMs(500);
    if (ini !== giliran) return;
    aktor.classList.remove('tiba');
    await aktor.animate([di(x, y), { ...di(mulaiX, innerHeight + 20), opacity: 1 }], { duration: diam() ? 1 : 420, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {});
    if (ini !== giliran) return;
    aktor.remove();
    document.body.classList.remove('dipinjam');
  })();
}

document.addEventListener('click', async (event) => {
  const tombol = event.target.closest?.('[data-ucap]');
  if (!tombol) return;
  const kalimat = tombol.dataset.ucap;
  const pindah = tombol.matches('a[href]') && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0;
  if (!pindah) return void naik(tombol, kalimat);
  event.preventDefault();
  // Ditekan dua kali berarti terburu-buru: langsung buka.
  if (tombol.dataset.menuju) return void (location.href = tombol.href);
  tombol.dataset.menuju = '1';
  await naik(tombol, kalimat);
  // Panel tidak perlu menyapa lagi dengan kalimat yang sama.
  try { window.sessionStorage.setItem('dari-depan', '1'); } catch { /* penyimpanan dimatikan */ }
  location.href = tombol.href;
}, true);
// Kembali lewat tombol Back: bersihkan sisa animasi.
addEventListener('pageshow', () => {
  giliran += 1;
  document.getElementById('pelompat')?.remove();
  document.body.classList.remove('dipinjam');
  for (const tombol of document.querySelectorAll('[data-menuju]')) delete tombol.dataset.menuju;
});

if (simpanan('tema') === 'terang') pakaiTema(true);
ukur();
perbarui();
// Di sini tombolnya sudah didatangi maskot yang membawa senter sendiri.
pasangPemanjat({ senter: false });
