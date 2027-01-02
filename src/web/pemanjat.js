/* global document, DOMParser, MutationObserver, innerWidth, innerHeight, addEventListener */
/**
 * Maskot yang ronda sambil memanjat tali di tepi kiri atau kanan layar. Dipakai panel dan halaman depan, jadi berkas
 * ini berdiri sendiri. Ia hiasan: tidak dibaca pembaca layar, dan tidak pernah menutupi tombol di bawahnya.
 */
const LAJU = 30;            // piksel per detik
const LAMA_UCAP = 3600;
const INGAT_TEGUR = 7000;   // disentuh lagi dalam waktu ini berarti dijatuhkan
const KALIMAT = { tegur: 'Jangan sentuh gw, lagi ronda! Nanti gw jatuh.', jatuh: 'Kan dibilangin!', senter: 'Gua bantuin senterin!' };
const KONTROL = 'a, button, input, select, textarea, label, summary, dialog, [role=button]';
const KETIK = 'input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea, select';
const GAMBAR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 110 176">
<defs><pattern id="pm-kotak" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><rect class="pm-sarung" width="10" height="10"/><path class="pm-garis" d="M0 3h10M3 0v10"/></pattern></defs>
<g class="pm-kaki pm-b"><path class="pm-celana" d="M58 126L72 146 92 142"/><circle class="pm-sepatu" cx="95" cy="141" r="8"/></g>
<g class="pm-tangan pm-a"><path class="pm-lengan" d="M64 92L92 66"/><circle class="pm-putih" cx="96" cy="62" r="7.500"/></g>
<g class="pm-badan">
<rect class="pm-jaket" x="32" y="80" width="44" height="54" rx="17"/><path class="pm-resleting" d="M66 88v42"/>
<path fill="url(#pm-kotak)" d="M29 92q-2-9 8-11l38 2q6 8-2 14L39 107q-8-4-10-15z"/>
<path class="pm-putih" d="M28 20h46q20 0 20 20v15q0 20-20 20H42L27 87q3-8 1-13Q12 71 12 55V40q0-20 16-20z"/>
<rect class="pm-layar" x="30" y="33" width="58" height="29" rx="13"/>
<g class="pm-mata"><rect x="46" y="40" width="8" height="14" rx="4"/><rect x="68" y="40" width="8" height="14" rx="4"/></g>
<path class="pm-pusing" d="M44 41l11 12M55 41L44 53M66 41l11 12M77 41L66 53"/>
<path class="pm-peci" d="M30 23L34 5q19-5 38 0l5 18q-24-6-47 0z"/>
</g>
<g class="pm-kaki pm-a"><path class="pm-celana" d="M46 128L66 158 92 154"/><circle class="pm-sepatu" cx="95" cy="153" r="8"/></g>
<g class="pm-tangan pm-b"><path class="pm-lengan" d="M62 104L90 96"/><circle class="pm-putih" cx="95" cy="94" r="7.500"/></g>
<g class="pm-senter"><path class="pm-sinar" d="M14 110L-46 78v66L14 120z"/><path class="pm-lengan" d="M42 100L30 114"/><rect class="pm-gagang" x="15" y="108" width="20" height="13" rx="4"/><path class="pm-gagang" d="M16 106l-8-3v23l8-3z"/><circle class="pm-putih" cx="31" cy="115" r="7"/></g>
</svg>`;

const akar = document.documentElement;
let badan = null;      // pembungkus yang bergerak naik turun
let ucapan = null;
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
  if (!(await ke(tujuan, (Math.abs(tujuan - y) / LAJU) * 1000))) return;
  const ini = giliran;
  badan.classList.remove('memanjat');
  await jeda(900);
  if (ini !== giliran) return;
  if (!naik) {
    badan.classList.add('pergi');
    await jeda(450);
    if (ini !== giliran) return void badan.classList.remove('pergi');
    badan.classList.toggle('kiri');
    void badan.offsetWidth;
    badan.classList.remove('pergi');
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
  const senter = badan.querySelector('.pm-gagang').getBoundingClientRect();
  const dari = [senter.left + senter.width / 2, senter.top + senter.height / 2];
  const pusat = [kotak.left + kotak.width / 2, kotak.top + kotak.height / 2];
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
  document.body.append(badan);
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
