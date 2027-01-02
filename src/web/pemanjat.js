/* global document, DOMParser, MutationObserver, innerWidth, innerHeight, addEventListener */
/**
 * Maskot yang ronda sambil memanjat tali di tepi kiri atau kanan layar. Dipakai panel dan halaman depan, jadi berkas
 * ini berdiri sendiri. Ia hiasan: tidak dibaca pembaca layar, dan tidak pernah menutupi tombol di bawahnya.
 */
/** Satuan gambar per detik. Sama dengan kecepatan tangan di pemanjat.css, supaya genggamannya tidak meleset dari tali. */
const LAJU = 43.6;
const LEBAR_GAMBAR = 120;
const LAMA_UCAP = 3600;
const INGAT_TEGUR = 7000;   // disentuh lagi dalam waktu ini berarti dijatuhkan
const KALIMAT = { tegur: 'Jangan sentuh gw, lagi ronda! Nanti gw jatuh.', jatuh: 'Kan dibilangin!', senter: 'Gua bantuin senterin!' };
const KONTROL = 'a, button, input, select, textarea, label, summary, dialog, [role=button]';
const KETIK = 'input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea, select';
const GAMBAR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 196">
<defs>
<radialGradient id="pm-kepala" cx=".34" cy=".22" r=".95"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#e6e4f4"/><stop offset="1" stop-color="#9a94c4"/></radialGradient>
<linearGradient id="pm-kaca" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="#3a3170"/><stop offset=".45" stop-color="#150e2c"/><stop offset="1" stop-color="#0a0618"/></linearGradient>
<linearGradient id="pm-kain" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6a5fd2"/><stop offset=".45" stop-color="#4438ab"/><stop offset="1" stop-color="#241c66"/></linearGradient>
<linearGradient id="pm-jaket" x1="0" y1="0" x2="1" y2=".25"><stop offset="0" stop-color="#2b2276"/><stop offset=".4" stop-color="#584cc4"/><stop offset="1" stop-color="#2a2172"/></linearGradient>
<linearGradient id="pm-celana" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b5672"/><stop offset=".5" stop-color="#37334c"/><stop offset="1" stop-color="#1b182a"/></linearGradient>
<linearGradient id="pm-sepatu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9ac8"/><stop offset="1" stop-color="#b02a70"/></linearGradient>
<linearGradient id="pm-logam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#c9c5de"/><stop offset="1" stop-color="#7f79a6"/></linearGradient>
<linearGradient id="pm-peci" x1="0" y1="0" x2="1" y2=".2"><stop offset="0" stop-color="#15102b"/><stop offset=".42" stop-color="#453b78"/><stop offset="1" stop-color="#100b22"/></linearGradient>
<linearGradient id="pm-teduh" x1="0" y1="0" x2=".25" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#3a0726" stop-opacity=".6"/></linearGradient>
<radialGradient id="pm-nyala"><stop offset="0" stop-color="#6fe3ea" stop-opacity=".75"/><stop offset="1" stop-color="#6fe3ea" stop-opacity="0"/></radialGradient>
<linearGradient id="pm-cahaya" x1="1" x2="0" y1="0" y2="0"><stop offset="0" stop-color="#ffeFb4" stop-opacity=".8"/><stop offset="1" stop-color="#ffe9a6" stop-opacity="0"/></linearGradient>
<pattern id="pm-kotak" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(24)"><rect width="11" height="11" fill="#e45a9c"/><path d="M0 2.500h11M2.500 0v11" stroke="#8d1d57" stroke-width="2.600"/><path d="M0 7.500h11M7.500 0v11" stroke="#ffc4de" stroke-width=".9"/></pattern>
</defs>
<g class="pm-tangan pm-jauh" transform="translate(62 98)"><g class="pm-r1"><rect x="-8" y="-8" width="46" height="16" rx="8" fill="url(#pm-kain)"/><path class="pm-lipat" d="M14-7q3 7 0 14M19-7q3 7 0 14"/><g transform="translate(31 0)"><g class="pm-r2"><rect x="-7" y="-7" width="33" height="14" rx="7" fill="url(#pm-kain)"/><rect x="21" y="-7.500" width="6" height="15" rx="2.500" class="pm-manset"/><g transform="translate(30 0)"><g class="pm-r3"><rect x="-8" y="-7" width="13" height="14" rx="5" fill="url(#pm-logam)"/><path class="pm-jari" d="M1-5.500h6M1-1h7M1 3.500h6"/></g></g></g></g></g></g>
<g class="pm-kaki pm-jauh" transform="translate(56 146)"><g class="pm-r1"><rect x="-10" y="-10" width="46" height="20" rx="10" fill="url(#pm-celana)"/><g transform="translate(29 0)"><g class="pm-r2"><rect x="-9" y="-9" width="40" height="17" rx="8.500" fill="url(#pm-celana)"/><ellipse cx="0" cy="-1" rx="6.500" ry="7" class="pm-lutut"/><g transform="translate(29 0)"><g class="pm-r3"><path d="M-10-9h11q11 1 12 9v3h-23z" fill="url(#pm-sepatu)"/><path class="pm-sol" d="M-10 3h23v4h-23z"/><path class="pm-tali-sepatu" d="M-1-7l4 4M3-7l4 4"/></g></g></g></g></g></g>
<g class="pm-badan">
<path d="M38 92q16-9 32 0 8 8 7 28l-2 26q-1 9-10 10H46q-10 0-12-10l-3-26q-1-20 7-28z" fill="url(#pm-jaket)"/>
<path class="pm-lipat" d="M36 128q10 6 18 2M35 138q12 7 24 3M73 124q-6 5-10 3"/><path class="pm-resleting" d="M61 98q4 28 1 57"/><path class="pm-pantul" d="M33 118q22 8 44 0"/>
<path class="pm-saku" d="M39 134l13 2-1 11-12-2z"/>
<g class="pm-ekor"><path d="M35 98q-12 20-8 46l17-4q-6-20 5-36z" fill="url(#pm-kotak)"/><path d="M35 98q-12 20-8 46l17-4q-6-20 5-36z" fill="url(#pm-teduh)"/><path class="pm-rumbai" d="M28 144l-1 6M33 143v6M38 142l1 6M43 140l1 6"/></g>
<path d="M30 94q2-13 24-13t25 11q3 9-7 13-20 9-37 2-7-5-5-13z" fill="url(#pm-kotak)"/><path d="M30 94q2-13 24-13t25 11q3 9-7 13-20 9-37 2-7-5-5-13z" fill="url(#pm-teduh)"/>
</g>
<g class="pm-senter"><path class="pm-sinar" d="M-15-6L-82-30v60L-15 6z" fill="url(#pm-cahaya)"/><rect x="-10" y="-5" width="23" height="10" rx="3" fill="url(#pm-logam)"/><path d="M-10-5l-6-3v16l6-3z" fill="url(#pm-peci)"/><path class="pm-gagang" d="M-16-7v14" /><rect x="0" y="-7" width="6" height="14" rx="2" class="pm-manset"/></g>
<g class="pm-kepala">
<path d="M27 20h54q20 0 20 20v17q0 20-20 20H43L28 90q3-9 1-14Q10 73 10 57V40q0-20 17-20z" fill="url(#pm-kepala)"/>
<path class="pm-tepi" d="M27 20h54q20 0 20 20v17q0 20-20 20H43L28 90q3-9 1-14Q10 73 10 57V40q0-20 17-20z"/>
<path class="pm-sekrup" d="M15 47h5M17.500 44.500v5"/>
<rect x="30" y="32" width="66" height="32" rx="14" fill="url(#pm-kaca)"/><rect class="pm-bingkai" x="30" y="32" width="66" height="32" rx="14"/>
<g class="pm-mata"><ellipse cx="53" cy="48" rx="13" ry="14" fill="url(#pm-nyala)"/><ellipse cx="79" cy="48" rx="13" ry="14" fill="url(#pm-nyala)"/><rect x="49" y="40" width="8" height="15" rx="4"/><rect x="75" y="40" width="8" height="15" rx="4"/><circle class="pm-kilat" cx="51.500" cy="44" r="1.500"/><circle class="pm-kilat" cx="77.500" cy="44" r="1.500"/></g>
<path class="pm-pusing" d="M47 42l11 12M58 42L47 54M73 42l11 12M84 42L73 54"/>
<path d="M36 35q22-4 46 0-20 2-44 13-5-9-2-13z" fill="#fff" opacity=".17"/>
<path d="M28 24L32 5q24-7 48 0l5 19q-28-7-57 0z" fill="url(#pm-peci)"/><path class="pm-jahit" d="M30 19q27-7 54 0M46 3q-4 8-5 17"/><ellipse cx="56" cy="4" rx="23" ry="3" fill="#5a4f92" opacity=".55"/>
</g>
<g class="pm-bintang"><path d="M34 2l2 5 5 .500-4 3.500 1 5-4-3-4 3 1-5-4-3.500 5-.500zM80-6l2 5 5 .500-4 3.500 1 5-4-3-4 3 1-5-4-3.500 5-.500zM58-14l1.500 4 4 .400-3 2.800.800 4-3.300-2.400-3.300 2.400.800-4-3-2.800 4-.400z"/></g>
<g class="pm-kaki pm-dekat" transform="translate(58 148)"><g class="pm-r1"><rect x="-10" y="-10" width="46" height="20" rx="10" fill="url(#pm-celana)"/><g transform="translate(29 0)"><g class="pm-r2"><rect x="-9" y="-9" width="40" height="17" rx="8.500" fill="url(#pm-celana)"/><ellipse cx="0" cy="-1" rx="6.500" ry="7" class="pm-lutut"/><g transform="translate(29 0)"><g class="pm-r3"><path d="M-10-9h11q11 1 12 9v3h-23z" fill="url(#pm-sepatu)"/><path class="pm-sol" d="M-10 3h23v4h-23z"/><path class="pm-tali-sepatu" d="M-1-7l4 4M3-7l4 4"/></g></g></g></g></g></g>
<g class="pm-tangan pm-dekat" transform="translate(66 100)"><g class="pm-r1"><rect x="-8" y="-8" width="46" height="16" rx="8" fill="url(#pm-kain)"/><path class="pm-lipat" d="M14-7q3 7 0 14M19-7q3 7 0 14"/><g transform="translate(31 0)"><g class="pm-r2"><rect x="-7" y="-7" width="33" height="14" rx="7" fill="url(#pm-kain)"/><rect x="21" y="-7.500" width="6" height="15" rx="2.500" class="pm-manset"/><g transform="translate(30 0)"><g class="pm-r3"><rect x="-8" y="-7" width="13" height="14" rx="5" fill="url(#pm-logam)"/><path class="pm-jari" d="M1-5.500h6M1-1h7M1 3.500h6"/></g></g></g></g></g></g>
</svg>`;

const akar = document.documentElement;
let badan = null;      // pembungkus yang bergerak naik turun
let ucapan = null;
let tali = null;
let gerak = null;      // animasi yang sedang berjalan
let y = 0;
let naik = true;
let giliran = 0;       // langkah lama berhenti bila nomornya berubah
let tutupUcap = 0;
let ditegur = 0;
let sibuk = false;     // sedang jatuh
let pinjam = 0;        // ucapan penting yang tidak boleh ditimpa sapaan halaman

const diam = () => akar.dataset.efek === 'mati' || akar.classList.contains('jeda') || (akar.classList.contains('statis') && simpananEfek() === 'mati');
function simpananEfek() {
  try {
    return localStorage.getItem('efek') || '';
  } catch {
    return '';
  }
}
export const gelap = () => !['terang', 'siang'].includes(akar.dataset.tema || '');
const jeda = (ms) => new Promise((selesai) => { setTimeout(selesai, ms); });
const buat = (tag, kelas) => Object.assign(document.createElement(tag), { className: kelas });
const atas = () => 84;
/** Di HP, menu panel ada di bawah layar, jadi lantainya di atas menu itu. */
function lantai() {
  const menu = document.getElementById('menu')?.getBoundingClientRect();
  const batas = menu && menu.top > innerHeight / 2 ? menu.top : innerHeight;
  return Math.max(atas() + 40, batas - badan.offsetHeight - 6);
}
const taruh = (nilai) => { y = nilai; badan.style.transform = `translateY(${nilai}px)`; };
const letak = () => badan.getBoundingClientRect().top;

/** Gerakkan ke posisi lain. Mengembalikan false bila dipotong oleh langkah lain. */
async function ke(tujuan, lama, easing = 'linear') {
  const ini = ++giliran;
  gerak?.cancel();
  gerak = badan.animate([{ transform: `translateY(${y}px)` }, { transform: `translateY(${tujuan}px)` }], { duration: Math.max(1, lama), easing, fill: 'forwards' });
  await gerak.finished.catch(() => {});
  if (ini !== giliran) return false;
  gerak.cancel();
  taruh(tujuan);
  return true;
}
/** Berhenti di tempatnya sekarang. */
function tahan() {
  giliran += 1;
  const sekarang = letak();
  gerak?.cancel();
  taruh(sekarang);
  badan.classList.remove('memanjat');
}

/** Naik sampai atas, turun sampai lantai, lalu pindah ke sisi lain. Berulang selama animasi dinyalakan. */
async function ronda() {
  if (!badan || sibuk) return;
  if (diam()) return tahan();
  badan.classList.add('memanjat');
  const tujuan = naik ? atas() : lantai();
  badan.classList.toggle('turun', !naik);
  if (!(await ke(tujuan, (Math.abs(tujuan - y) / ((LAJU * badan.offsetWidth) / LEBAR_GAMBAR)) * 1000))) return;
  const ini = giliran;
  badan.classList.remove('memanjat');
  await jeda(900);
  if (ini !== giliran) return;
  if (!naik) {
    for (const node of [badan, tali]) node.classList.add('pergi');
    await jeda(450);
    if (ini === giliran) for (const node of [badan, tali]) node.classList.toggle('kiri');
    void badan.offsetWidth;
    for (const node of [badan, tali]) node.classList.remove('pergi');
    await jeda(400);
    if (ini !== giliran) return;
  }
  naik = !naik;
  void ronda();
}

/** Ucapkan satu kalimat, lalu lanjut ronda. `penting` menahan sapaan halaman yang datang bersamaan. */
export function ucap(kalimat, penting = false) {
  if (!badan || !kalimat || (sibuk && !penting) || (!penting && Date.now() < pinjam)) return;
  if (penting) pinjam = Date.now() + 2500;
  ucapan.textContent = kalimat;
  badan.classList.remove('bicara');
  void ucapan.offsetWidth;
  badan.classList.add('bicara');
  clearTimeout(tutupUcap);
  tutupUcap = setTimeout(() => badan.classList.remove('bicara'), LAMA_UCAP);
}

async function disentuh() {
  if (sibuk) return;
  if (Date.now() - ditegur > INGAT_TEGUR) {
    ditegur = Date.now();
    tahan();
    badan.classList.add('kaget');
    ucap(KALIMAT.tegur, true);
    const ini = giliran;
    await jeda(2600);
    badan.classList.remove('kaget');
    if (ini === giliran) void ronda();
    return;
  }
  ditegur = 0;
  sibuk = true;
  tahan();
  badan.classList.remove('bicara', 'kaget');
  badan.classList.add('jatuh');
  const dasar = lantai();
  await ke(dasar, diam() ? 1 : 220 + Math.sqrt(Math.max(0, dasar - y)) * 26, 'cubic-bezier(.5,0,.9,.5)');
  // Terpental sedikit sebelum terduduk.
  if (!diam()) {
    await ke(dasar - 16, 130, 'cubic-bezier(.2,.7,.4,1)');
    await ke(dasar, 130, 'cubic-bezier(.6,0,.8,.4)');
  }
  badan.classList.replace('jatuh', 'mendarat');
  await jeda(500);
  ucap(KALIMAT.jatuh, true);
  await jeda(2800);
  badan.classList.remove('mendarat');
  naik = true;
  sibuk = false;
  void ronda();
}

// ---------- Senter di mode gelap ----------
const svg = (tag, sifat, ...anak) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [nama, nilai] of Object.entries(sifat)) node.setAttribute(nama, nilai);
  node.append(...anak);
  return node;
};
/** Sorotkan cahaya dari senter maskot ke kotak yang ditekan. */
export function sorot(kotak) {
  if (!badan || sibuk || !gelap() || diam()) return;
  const lampu = badan.querySelector('.pm-senter');
  const senter = lampu.querySelector('.pm-gagang').getBoundingClientRect();
  const dari = [senter.left + senter.width / 2, senter.top + senter.height / 2];
  const pusat = [kotak.left + kotak.width / 2, kotak.top + kotak.height / 2];
  // Senternya ikut menoleh ke arah tombol. Gambar di sisi kiri dicerminkan, jadi sudutnya juga.
  const cermin = badan.classList.contains('kiri') ? -1 : 1;
  lampu.style.setProperty('--bidik', `${((Math.atan2(pusat[1] - dari[1], (pusat[0] - dari[0]) * cermin) * 180) / Math.PI - 180).toFixed(1)}deg`);
  setTimeout(() => lampu.style.removeProperty('--bidik'), 1250);
  const jari = Math.min(150, Math.max(46, Math.hypot(kotak.width, kotak.height) / 2 + 14));
  const jarak = Math.hypot(pusat[0] - dari[0], pusat[1] - dari[1]) || 1;
  const tegak = [-(pusat[1] - dari[1]) / jarak, (pusat[0] - dari[0]) / jarak];
  const titik = (asal, geser) => `${(asal[0] + tegak[0] * geser).toFixed(1)} ${(asal[1] + tegak[1] * geser).toFixed(1)}`;
  document.querySelector('.sorotan')?.remove();
  const henti = (offset, nilai) => svg('stop', { offset, 'stop-color': '#ffe9a6', 'stop-opacity': nilai });
  const lapis = buat('div', 'sorotan');
  lapis.setAttribute('aria-hidden', 'true');
  lapis.style.setProperty('--sx', `${pusat[0]}px`);
  lapis.style.setProperty('--sy', `${pusat[1]}px`);
  lapis.style.setProperty('--sr', `${jari}px`);
  lapis.append(buat('i', 'remang'), svg('svg', { width: innerWidth, height: innerHeight },
    svg('defs', {}, svg('linearGradient', { id: 'pm-berkas', gradientUnits: 'userSpaceOnUse', x1: dari[0], y1: dari[1], x2: pusat[0], y2: pusat[1] }, henti(0, 0.85), henti(1, 0.18)), svg('radialGradient', { id: 'pm-bulat' }, henti(0, 0.5), henti(0.7, 0.28), henti(1, 0))),
    svg('path', { d: `M${titik(dari, 5)}L${titik(pusat, jari)}L${titik(pusat, -jari)}L${titik(dari, -5)}Z`, fill: 'url(#pm-berkas)' }),
    svg('circle', { cx: pusat[0], cy: pusat[1], r: jari * 1.15, fill: 'url(#pm-bulat)' })));
  document.body.append(lapis);
  setTimeout(() => lapis.remove(), 1250);
}

/** Pasang maskot. `senter` menyorot setiap tautan dan tombol yang ditekan saat mode gelap. */
export function pasangPemanjat({ senter = true } = {}) {
  if (badan) return;
  badan = buat('div', 'pemanjat');
  badan.setAttribute('aria-hidden', 'true');
  ucapan = buat('span', 'pm-ucapan');
  badan.append(document.importNode(new DOMParser().parseFromString(GAMBAR, 'image/svg+xml').documentElement, true), ucapan);
  tali = buat('div', 'pm-tali');
  tali.setAttribute('aria-hidden', 'true');
  document.body.append(tali, badan);
  taruh(lantai());
  void ronda();
  document.addEventListener('click', (event) => {
    const kontrol = event.target.closest?.(KONTROL);
    if (kontrol) {
      // Klik dari papan ketik tidak punya titik, tetapi letak tombolnya tetap diketahui.
      const tekan = senter && !kontrol.matches('input, select, textarea, label, dialog') && gelap() && !diam() && !sibuk && kontrol.getBoundingClientRect();
      if (tekan?.width) {
        sorot(tekan);
        ucap(KALIMAT.senter, true);
      }
      return;
    }
    const kotak = badan.querySelector('svg').getBoundingClientRect();
    if (event.clientX >= kotak.left && event.clientX <= kotak.right && event.clientY >= kotak.top && event.clientY <= kotak.bottom) void disentuh();
  }, true);
  // Saat mengetik, maskot menyingkir supaya tidak menutupi isian.
  document.addEventListener('focusin', (event) => badan.classList.toggle('sembunyi', event.target.matches?.(KETIK) || false));
  document.addEventListener('focusout', () => badan.classList.remove('sembunyi'));
  let keadaan = diam();
  new MutationObserver(() => {
    if (diam() === keadaan) return;
    keadaan = diam();
    void ronda();
  }).observe(akar, { attributes: true, attributeFilter: ['data-efek', 'class'] });
  let tunda = 0;
  addEventListener('resize', () => {
    clearTimeout(tunda);
    tunda = setTimeout(() => {
      if (sibuk) return;
      tahan();
      taruh(Math.min(Math.max(y, atas()), lantai()));
      void ronda();
    }, 200);
  });
}
