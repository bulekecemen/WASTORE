/* global document */
/**
 * Gambar cadangan Store Topup, dipakai bila logo aslinya (src/services/logoProduk.js) belum ada. Ilustrasi buatan sendiri.
 * Produk baru dari katalog selalu mendapat gambar: dari DAFTAR bila namanya dikenal, selain itu dari kategorinya.
 */

// Setiap motif digambar di kotak 64x64. Warna: p = putih, a = aksen, d = gelap. Isi: [warna, path, transform].
const PEDANG = 'M32-6l5 9v35h-10V3zM21 38h22v5H21zM29 43h6v13h-6zM27 56h10v5H27z';
const MOTIF = {
  pedang: [['a', PEDANG, 'rotate(48 32 32)'], ['a', PEDANG, 'rotate(-48 32 32)'], ['d', 'M32 9l20 7v15c0 13-8 21-20 26-12-5-20-13-20-26V16z', 'translate(9 10) scale(.72)'], ['p', 'M32 14l15 5v12c0 10-6 16-15 20-9-4-15-10-15-20V19z', 'translate(9 10) scale(.72)'], ['a', 'M32 14v37c-9-4-15-10-15-20V19z', 'translate(9 10) scale(.72)']],
  helm: [['d', 'M14 46h36l-5 12H19z'], ['p', 'M8 38C8 20 18 8 32 8s24 12 24 30v8H8z'], ['a', 'M27 8h10v22H27z'], ['d', 'M12 30h40v12l-7 7H19l-7-7z'], ['a', 'M17 34h16l-5 7h-8l-3-3z']],
  api: [['a', 'M35 2c3 13 18 19 18 36a21 21 0 0 1-42 0c0-9 5-14 9-21 1 6 3 8 7 9 0-9 2-17 8-24z'], ['p', 'M33 27c2 7 10 10 10 19a11 11 0 0 1-22 0c0-8 6-11 12-19z'], ['d', 'M32 41c1 4 5 5 5 9a5 5 0 0 1-10 0c0-4 3-5 5-9z']],
  kompas: [['a', 'M32 10l5 17 17 5-17 5-5 17-5-17-17-5 17-5z', 'rotate(45 32 32)'], ['p', 'M32 1l7 24 24 7-24 7-7 24-7-24-24-7 24-7z'], ['d', 'M32 24l8 8-8 8-8-8z']],
  mahkota: [['p', 'M6 18l14 13L32 9l12 22 14-13-6 31H12z'], ['a', 'M32 9v40H12L6 18l14 13z'], ['d', 'M12 51h40v7H12z'], ['a', 'M32 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10zM5 12a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM59 12a4 4 0 1 1 0 8 4 4 0 0 1 0-8z']],
  bidik: [['p', 'M32 9a23 23 0 1 0 0 46 23 23 0 0 0 0-46zm0 7a16 16 0 1 1 0 32 16 16 0 0 1 0-32z'], ['a', 'M29 1h6v19h-6zM29 44h6v19h-6zM1 29h19v6H1zM44 29h19v6H44z'], ['d', 'M32 27a5 5 0 1 0 0 10 5 5 0 0 0 0-10z']],
  belati: [['a', 'M6 14l16 12-3 16zM58 14L42 26l3 16z'], ['p', 'M32 0l11 27-11 16-11-16z'], ['a', 'M32 0v43L21 27z'], ['d', 'M29 42h6v12h-6z'], ['p', 'M32 51a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm0 4a2 2 0 1 1 0 4 2 2 0 0 1 0-4z']],
  // Lambang Valorant dari paket simple-icons (CC0), karena aplikasinya tidak ada di App Store Indonesia.
  valorant: [['p', 'M23.792 2.152a.252.252 0 0 0-.098.083c-3.384 4.23-6.769 8.46-10.15 12.69-.107.093-.025.288.119.265 2.439.003 4.877 0 7.316.001a.66.66 0 0 0 .552-.25c.774-.967 1.55-1.934 2.324-2.903a.72.72 0 0 0 .144-.49c-.002-3.077 0-6.153-.003-9.23.016-.11-.1-.206-.204-.167zM.077 2.166c-.077.038-.074.132-.076.205.002 3.074.001 6.15.001 9.225a.679.679 0 0 0 .158.463l7.64 9.55c.12.152.308.25.505.247 2.455 0 4.91.003 7.365 0 .142.02.222-.174.116-.265C10.661 15.176 5.526 8.766.4 2.35c-.08-.094-.174-.272-.322-.184z', 'scale(2.667)']],
  balok: [['p', 'M32 2l14 8-14 8-14-8z'], ['a', 'M18 10l14 8v16l-14-8z'], ['d', 'M46 10l-14 8v16l14-8z'], ['p', 'M17 28l14 8-14 8-14-8z'], ['a', 'M3 36l14 8v16L3 52z'], ['d', 'M31 36l-14 8v16l14-8z'], ['p', 'M47 28l14 8-14 8-14-8z'], ['a', 'M33 36l14 8v16l-14-8z'], ['d', 'M61 36l-14 8v16l14-8z']],
  bola: [['p', 'M32 5a27 27 0 1 0 0 54 27 27 0 0 0 0-54z'], ['d', 'M32 21l11 8-4 13H25l-4-13zM32 5c4 0 8 1 11 3l-11 8-11-8c3-2 7-3 11-3zM6 25l10 1-2 13-7 3c-3-6-3-12-1-17zM58 25l-10 1 2 13 7 3c3-6 3-12 1-17zM20 56l1-8h22l1 8c-8 4-16 4-24 0z'], ['a', 'M50 12a27 27 0 0 1-31 43c20 2 34-18 31-43z']],
  mobil: [['a', 'M14 14h36l8 18H6z'], ['d', 'M19 18h26l6 13H13z'], ['p', 'M5 30h54l3 8v13H2V38z'], ['a', 'M7 36h12v6H7zM45 36h12v6H45z'], ['d', 'M24 38h16v7H24zM6 51h11v8H6zM47 51h11v8H47z']],
  kastil: [['p', 'M8 22V6h9v7h9V6h12v7h9V6h9v16l-5 5v32H13V27z'], ['a', 'M8 22V6h9v7h9V6h6v53H13V27z'], ['d', 'M24 59V45a8 8 0 0 1 16 0v14zM20 30h6v8h-6zM38 30h6v8h-6z']],
  planet: [['p', 'M32 11a21 21 0 1 0 0 42 21 21 0 0 0 0-42z'], ['d', 'M24 20a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM40 36a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'], ['a', 'M50 21c9-3 13-2 13 1 1 6-17 17-36 23C12 50 2 50 1 46c0-3 4-7 11-11-5 5-6 7-1 7 8 0 40-12 42-18 0-2-1-3-3-3z'], ['p', 'M55 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z']],
  bintang: [['a', 'M32 2l9 20 22 2-17 15 5 22-19-12-19 12 5-22L1 24l22-2z'], ['p', 'M32 13l6 13 14 2-11 9 4 14-13-8-13 8 4-14-11-9 14-2z']],
  permata: [['p', 'M14 10h36l13 16-31 34L1 26z'], ['a', 'M14 10l8 16H1zM50 10l13 16H42zM22 26h20L32 60z'], ['d', 'M1 25h62v3H1z']],
  kontroler: [['p', 'M18 15h28c13 0 21 33 13 37-7 3-11-10-16-10H21c-5 0-9 13-16 10-8-4 0-37 13-37z'], ['d', 'M17 21h6v5h5v6h-5v5h-6v-5h-5v-6h5z'], ['a', 'M45 20a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM45 30a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM39 25a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM51 25a4 4 0 1 1 0 8 4 4 0 0 1 0-8z']],
  tank: [['a', 'M36 15h26v6H36z'], ['p', 'M18 9h22l6 17H12z'], ['a', 'M4 26h54l4 13H2z'], ['d', 'M8 37h48l6 9-8 11H10L2 46z'], ['p', 'M14 42a5 5 0 1 1 0 10 5 5 0 0 1 0-10zM32 42a5 5 0 1 1 0 10 5 5 0 0 1 0-10zM50 42a5 5 0 1 1 0 10 5 5 0 0 1 0-10z']],
  sim: [['p', 'M14 3h24l14 14v44H14z'], ['a', 'M20 28h26v26H20z'], ['d', 'M31 28h4v26h-4zM20 36h11v3H20zM35 36h11v3H35zM20 44h11v3H20zM35 44h11v3H35z']],
  sinyal: [['p', 'M4 44h11v16H4zM20 32h11v28H20z'], ['a', 'M36 18h11v42H36zM52 4h11v56H52z']],
  dompet: [['a', 'M8 15L46 3l5 13z'], ['p', 'M4 15h52a4 4 0 0 1 4 4v36a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z'], ['d', 'M40 28h22v17H40a8 8 0 0 1 0-17z'], ['a', 'M42 32a4 4 0 1 1 0 9 4 4 0 0 1 0-9zM4 15h52v5H4z']],
  petir: [['d', 'M39 4L13 38h15l-4 26 29-38H37z', 'translate(3 2)'], ['p', 'M37 0L10 36h16l-5 27 31-40H35z'], ['a', 'M37 0L10 36h16l4-13z']],
  tetes: [['a', 'M32 2c11 15 20 24 20 37a20 20 0 0 1-40 0C12 26 21 17 32 2z'], ['p', 'M32 16c6 9 12 15 12 23a12 12 0 0 1-24 0c0-8 6-14 12-23z'], ['a', 'M25 38h4a5 5 0 0 0 5 6v4a9 9 0 0 1-9-10z']],
  sehat: [['p', 'M32 60C10 45 2 34 2 21 2 11 9 5 17 5c7 0 12 4 15 9 3-5 8-9 15-9 8 0 15 6 15 16 0 13-8 24-30 39z'], ['a', 'M27 17h10v9h9v10h-9v9H27v-9h-9V26h9z']],
  suka: [['p', 'M6 4h52a4 4 0 0 1 4 4v34a4 4 0 0 1-4 4H34L18 61V46H6a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z'], ['a', 'M32 40C20 32 16 27 16 21c0-5 4-9 8-9s6 2 8 5c2-3 4-5 8-5s8 4 8 9c0 6-4 11-16 19z']],
  kamera: [['a', 'M20 6h24l5 9H15z'], ['p', 'M5 13h54a3 3 0 0 1 3 3v39a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V16a3 3 0 0 1 3-3z'], ['d', 'M32 20a15 15 0 1 0 0 30 15 15 0 0 0 0-30z'], ['a', 'M32 26a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM50 18h7v6h-7z']],
  layar: [['d', 'M20 52h24v8H20z'], ['p', 'M4 6h56a3 3 0 0 1 3 3v40a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z'], ['a', 'M7 12h50v34H7z'], ['p', 'M26 19l17 10-17 10z']],
  nada: [['p', 'M22 8l34-7v41a10 9 0 1 1-7-9V17l-20 4v29a10 9 0 1 1-7-9z'], ['a', 'M22 8l34-7v10l-34 7z']],
  pesawat: [['p', 'M1 30L63 4 51 58 32 44z'], ['a', 'M63 4L20 37l3 21 9-14z'], ['d', 'M23 58l2-17L63 4 32 44z']],
  hadiah: [['p', 'M6 26h52v34H6z'], ['a', 'M2 15h60v13H2zM27 28h10v32H27z'], ['d', 'M27 15h10v13H27z'], ['a', 'M32 15C18 15 12 11 15 5s14-3 17 10c3-13 14-16 17-10s-3 10-17 10z']],
  kartu: [['d', 'M10 18h50a3 3 0 0 1 3 3v32a3 3 0 0 1-3 3H10z'], ['p', 'M4 9h50a3 3 0 0 1 3 3v33a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3z'], ['a', 'M1 17h56v8H1zM7 33h20v6H7z'], ['d', 'M46 30l3 5 6 1-4 4 1 5-6-3-6 3 1-5-4-4 6-1z']],
  tagihan: [['p', 'M10 2h44v60l-7-5-7 5-8-5-8 5-7-5-7 5z'], ['a', 'M17 11h30v8H17z'], ['d', 'M17 26h20v4H17zM41 26h6v4h-6zM17 35h20v4H17zM41 35h6v4h-6zM17 44h13v5H17z']],
  tas: [['d', 'M20 22v-6a12 12 0 0 1 24 0v6h-5v-6a7 7 0 0 0-14 0v6z'], ['p', 'M7 18h50l4 43H3z'], ['a', 'M7 18h50l1 10H6zM22 34h5a5 5 0 0 0 10 0h5a10 10 0 0 1-20 0z']]
};

/** Warna [latar, garis miring, aksen]. */
const W = { biru: ['#1b3fae', '#2f62e8', '#ffc53d'], jingga: ['#a84300', '#e0701a', '#ffd166'], merah: ['#9c1424', '#d92b3f', '#ffb037'], toska: ['#08636b', '#0f969c', '#ffe08a'], emas: ['#7a4b00', '#b87a0c', '#ffd34e'], hijau: ['#14632f', '#229a4c', '#c8f169'], ungu: ['#45208f', '#7040d8', '#7ce7f0'], abu: ['#28313d', '#4a5868', '#ff8a3d'], rosa: ['#96195f', '#d43b8f', '#ffd0e6'], langit: ['#07639b', '#1492d6', '#ffe45c'], malam: ['#131a45', '#31408f', '#f6a8ff'], lumut: ['#3b471f', '#67793a', '#f5cc5a'] };

/** [pola nama, motif, warna]. Yang pertama cocok dipakai, jadi nama yang lebih khusus ditulis lebih dulu. */
const DAFTAR = [
  [/mobile\s*legends?|mlbb|magic chess/, 'pedang', 'biru'], [/pubg|battlegrounds/, 'helm', 'jingga'], [/free\s*fire|\bff\b/, 'api', 'merah'], [/genshin/, 'kompas', 'toska'], [/honor of kings|\bhok\b/, 'mahkota', 'emas'],
  [/call of duty|\bcodm?\b/, 'bidik', 'lumut'], [/valorant/, 'valorant', 'merah'], [/roblox|robux/, 'balok', 'abu'], [/minecraft|minecoin/, 'balok', 'hijau'], [/star rail|honkai/, 'planet', 'malam'], [/zenless|wuthering|punishing/, 'belati', 'ungu'],
  [/arena of valor|\baov\b/, 'pedang', 'ungu'], [/wild rift|league of legends/, 'permata', 'toska'], [/clash of clans/, 'kastil', 'emas'], [/clash royale/, 'mahkota', 'langit'], [/brawl stars/, 'bintang', 'ungu'], [/efootball|fc mobile|fifa|ea sports|football|soccer|pes\b/, 'bola', 'hijau'],
  [/asphalt|racing|speed|drift|\bcar\b/, 'mobil', 'merah'], [/world of tanks|\btanks?\b/, 'tank', 'lumut'], [/point blank|blood strike|delta force|arena breakout|farlight|counter|\bcs\s*2\b|cross\s*fire|undawn|standoff/, 'bidik', 'abu'], [/stumble|fall guys|eggy|sausage/, 'bintang', 'rosa'], [/super sus|among us/, 'planet', 'merah'], [/ragnarok|lords mobile|rise of kingdoms|kingdom|castle|whiteout/, 'kastil', 'biru'],
  [/steam/, 'kontroler', 'malam'], [/playstation|\bpsn?\b/, 'kontroler', 'biru'], [/xbox/, 'kontroler', 'hijau'], [/nintendo|garena shell/, 'kontroler', 'merah'], [/google play/, 'kartu', 'hijau'], [/itunes|apple|app store/, 'kartu', 'abu'],
  [/netflix|vidio|viu|disney|prime video|hbo|youtube|wetv|iqiyi|bstation/, 'layar', 'merah'], [/spotify|joox|music/, 'nada', 'hijau'], [/instagram/, 'kamera', 'rosa'], [/tik\s*tok/, 'nada', 'malam'], [/telegram/, 'pesawat', 'langit'], [/facebook|twitter|threads|shopee live|whatsapp/, 'suka', 'biru'],
  [/shopee\s*pay/, 'dompet', 'jingga'], [/go\s*-?pay|gojek/, 'dompet', 'hijau'], [/\bovo\b/, 'dompet', 'ungu'], [/\bdana\b/, 'dompet', 'langit'], [/link\s*aja/, 'dompet', 'merah'], [/grab/, 'dompet', 'hijau'], [/shopee|tokopedia|lazada/, 'tas', 'jingga'],
  [/\bpln\b|listrik|token/, 'petir', 'langit'], [/pdam|\bair\b/, 'tetes', 'biru'], [/bpjs/, 'sehat', 'hijau'], [/indihome|wi-?fi|internet|biznet/, 'sinyal', 'merah']
];
/** Warna kartu per operator. */
const OPERATOR = [[/telkomsel|simpati|by\.?u|kartu as/, 'merah'], [/indosat|\bim3\b/, 'emas'], [/\bxl\b/, 'biru'], [/axis/, 'ungu'], [/\btri\b|\b3\b|three/, 'rosa'], [/smartfren/, 'jingga']];
const KATEGORI = { game: ['kontroler', 'pedang', 'permata', 'bintang', 'kastil', 'planet', 'bidik', 'mahkota'], pulsa: ['sim'], data: ['sinyal'], ewallet: ['dompet'], voucher: ['kartu', 'hadiah'], smm: ['suka'], tagihan: ['tagihan'], lainnya: ['hadiah', 'tas', 'bintang'] };
const WARNA = Object.keys(W);

/** Motif dan warna untuk sebuah produk. Nama yang sama selalu mendapat gambar yang sama. */
export function pilihGambar(nama, kategori = '') {
  const kunci = String(nama).toLowerCase();
  const operator = OPERATOR.find(([pola]) => pola.test(kunci));
  if (operator && (kategori === 'pulsa' || kategori === 'data')) return { motif: KATEGORI[kategori][0], warna: operator[1], khusus: true };
  const cocok = DAFTAR.find(([pola]) => pola.test(kunci));
  if (cocok) return { motif: cocok[1], warna: cocok[2], khusus: true };
  const angka = [...kunci].reduce((sum, huruf) => (sum * 31 + huruf.codePointAt(0)) >>> 0, 7);
  const pilihan = Object.hasOwn(KATEGORI, kategori) ? KATEGORI[kategori] : KATEGORI.lainnya;
  return { motif: pilihan[angka % pilihan.length], warna: WARNA[(angka >>> 8) % WARNA.length], khusus: false };
}
export const DATA_GAMBAR = { MOTIF, W, DAFTAR, KATEGORI, OPERATOR };

const svg = (tag, sifat, ...anak) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [nama, nilai] of Object.entries(sifat)) node.setAttribute(nama, nilai);
  node.append(...anak);
  return node;
};
/** `logo` = alamat logo asli bila server sudah punya; bila gagal dimuat, motifnya tetap tampil.
 * Hiasan saja: nama produk sudah tertulis di sebelahnya, jadi disembunyikan dari pembaca layar. */
export function gambarProduk(nama, kategori, logo = '') {
  const { motif, warna } = pilihGambar(nama, kategori);
  const [latar, garis, a] = W[warna];
  const isi = { p: '#ffffff', a, d: '#14122b' };
  const wadah = document.createElement('div');
  wadah.className = 'gambar-produk';
  wadah.append(svg('svg', { viewBox: '0 0 160 100', 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid slice' },
    svg('path', { d: 'M0 0h160v100H0z', fill: latar }),
    svg('path', { d: 'M62 0h62L92 100H30z', fill: garis }),
    svg('path', { d: 'M136 0h10l-32 100h-10zM20 0h6L-6 100h-6z', fill: garis }),
    svg('path', { d: 'M138 62l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM18 20l2 5 5 2-5 2-2 5-2-5-5-2 5-2z', fill: a }),
    svg('g', { transform: 'translate(43 13) scale(1.16)' }, ...MOTIF[motif].map(([w, d, transform]) => svg('path', { d, fill: isi[w], 'fill-rule': 'evenodd', ...(transform ? { transform } : {}) })))));
  if (logo) {
    const img = document.createElement('img');
    img.alt = '';
    img.onload = () => wadah.classList.add('ada-logo');
    img.onerror = () => img.remove();
    img.src = logo;
    wadah.append(img);
  }
  return wadah;
}
