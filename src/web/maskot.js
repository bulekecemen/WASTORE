/** Kalimat maskot di panel. Gambar dan geraknya ada di pemanjat.js. */
import { pasangPemanjat, ucap } from './pemanjat.js';

let titipan = '';
pasangPemanjat();

/** Kalimat ini dipakai menggantikan sapaan berikutnya, misalnya salam setelah keluar. */
export const titipSapa = (kalimat) => { titipan = kalimat; };
export function sapa(kalimat) {
  const isi = titipan || kalimat;
  titipan = '';
  ucap(isi);
}
/** Sapaan halaman hanya sekali per kunjungan supaya tidak mengganggu yang sedang bekerja. */
export function sapaSekali(kunci, kalimat) {
  if (titipan) return sapa(kalimat);
  if (!kalimat || sessionStorage.getItem(`sapa-${kunci}`)) return;
  sessionStorage.setItem(`sapa-${kunci}`, '1');
  sapa(kalimat);
}
