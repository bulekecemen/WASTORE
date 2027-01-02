/** Waktu sholat kota di Indonesia, dihitung di perangkat (subuh 20°, isya 18°, ihtiyat 2 menit). */
const KOTA = {
  'Banda Aceh': [5.55, 95.32, 7], Medan: [3.59, 98.67, 7], Padang: [-0.95, 100.35, 7], Pekanbaru: [0.51, 101.45, 7], Batam: [1.05, 104.03, 7], Jambi: [-1.61, 103.61, 7],
  Palembang: [-2.99, 104.76, 7], Bengkulu: [-3.8, 102.27, 7], 'Bandar Lampung': [-5.43, 105.26, 7], 'Pangkal Pinang': [-2.13, 106.11, 7], Serang: [-6.12, 106.15, 7],
  Jakarta: [-6.2, 106.85, 7], Bogor: [-6.6, 106.8, 7], Bandung: [-6.91, 107.61, 7], Cirebon: [-6.73, 108.55, 7], Semarang: [-6.97, 110.42, 7], Yogyakarta: [-7.8, 110.36, 7],
  Surakarta: [-7.57, 110.82, 7], Surabaya: [-7.26, 112.75, 7], Malang: [-7.98, 112.63, 7], Pontianak: [-0.03, 109.34, 7], 'Palangka Raya': [-2.21, 113.92, 7],
  Denpasar: [-8.65, 115.22, 8], Mataram: [-8.58, 116.12, 8], Kupang: [-10.18, 123.61, 8], Banjarmasin: [-3.32, 114.59, 8], Samarinda: [-0.5, 117.15, 8], Balikpapan: [-1.27, 116.83, 8],
  Tarakan: [3.3, 117.63, 8], Makassar: [-5.15, 119.43, 8], Palu: [-0.9, 119.87, 8], Kendari: [-3.97, 122.51, 8], Gorontalo: [0.54, 123.06, 8], Manado: [1.49, 124.84, 8], Mamuju: [-2.68, 118.89, 8],
  Ambon: [-3.7, 128.18, 9], Ternate: [0.79, 127.38, 9], Sorong: [-0.88, 131.26, 9], Manokwari: [-0.86, 134.06, 9], Jayapura: [-2.53, 140.72, 9], Merauke: [-8.49, 140.4, 9]
};
export const DAFTAR_KOTA = Object.keys(KOTA);

const rad = Math.PI / 180;
const sin = (x) => Math.sin(x * rad);
const cos = (x) => Math.cos(x * rad);
const wrap = (x, max) => ((x % max) + max) % max;

/** @returns {{nama: string, at: number}[]} waktu dalam epoch ms untuk tanggal setempat yang memuat `now` */
export function waktuSholat(kota, now = Date.now()) {
  const place = Object.hasOwn(KOTA, kota) ? KOTA[kota] : null;
  if (!place) return [];
  const [lat, lng, zone] = place;
  const midnight = Math.floor((now + zone * 3_600_000) / 86_400_000) * 86_400_000 - zone * 3_600_000;
  // Posisi matahari saat tengah hari setempat.
  const d = (midnight + 43_200_000) / 86_400_000 + 2440587.5 - 2451545;
  const g = wrap(357.529 + 0.98560028 * d, 360);
  const q = wrap(280.459 + 0.98564736 * d, 360);
  const L = wrap(q + 1.915 * sin(g) + 0.02 * sin(2 * g), 360);
  const e = 23.439 - 0.00000036 * d;
  const ra = Math.atan2(cos(e) * sin(L), cos(L)) / rad / 15;
  const eqt = wrap(q / 15 - ra + 12, 24) - 12;
  const decl = Math.asin(sin(e) * sin(L)) / rad;
  const noon = 12 + zone - lng / 15 - eqt;
  const arc = (height) => Math.acos((sin(height) - sin(decl) * sin(lat)) / (cos(decl) * cos(lat))) / rad / 15;
  const asr = Math.atan(1 / (1 + Math.tan(Math.abs(lat - decl) * rad))) / rad;
  return [['Subuh', noon - arc(-20)], ['Dzuhur', noon], ['Ashar', noon + arc(asr)], ['Maghrib', noon + arc(-0.833)], ['Isya', noon + arc(-18)]].map(([nama, hour]) => ({
    nama,
    at: midnight + Math.ceil(hour * 60 + 2) * 60_000
  }));
}

export const jamKota = (kota, at) => {
  const zone = KOTA[kota]?.[2] || 7;
  return new Date(at + zone * 3_600_000).toISOString().slice(11, 16);
};
