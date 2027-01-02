/* global document, requestAnimationFrame */
/** Kotak verifikasi Cloudflare Turnstile. Skripnya baru dimuat saat formulirnya dibuka. */
import { INFO, el } from './alat.js';

const SKRIP = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const TUNGGU_MS = 30_000;
let pemuat = null;
function muat() {
  pemuat ??= new Promise((selesai, gagal) => {
    const skrip = el('script', { src: SKRIP, async: true, onload: () => selesai(globalThis.turnstile), onerror: () => { pemuat = null; skrip.remove(); gagal(new Error('Verifikasi Cloudflare tidak bisa dimuat. Matikan pemblokir iklan atau VPN, lalu muat ulang halaman.')); } });
    document.head.append(skrip);
  });
  return pemuat;
}

/**
 * @returns {{node: HTMLElement, ambil: () => Promise<string>}} `ambil` menunggu sampai verifikasinya selesai.
 * Satu token hanya berlaku sekali, jadi kotaknya diulang sendiri setelah token dipakai.
 */
export function kotakManusia(kunci = INFO.turnstile) {
  if (!kunci) return { node: null, ambil: async () => '' };
  const node = el('div', { className: 'manusia' });
  let token = '';
  let id;
  let galat = null;
  const penunggu = new Set();
  const kabari = () => { for (const fn of penunggu) fn(); };
  const pasang = async () => {
    try {
      const turnstile = await muat();
      // Formulirnya dibuat dulu, baru ditempel ke halaman.
      for (let i = 0; i < 100 && !node.isConnected; i += 1) await new Promise(requestAnimationFrame);
      if (!node.isConnected) return;
      id = turnstile.render(node, {
        sitekey: kunci, language: 'id', size: 'flexible', 'response-field': false, theme: document.documentElement.dataset.tema === 'gelap' ? 'dark' : 'light',
        callback: (baru) => { token = baru; galat = null; kabari(); },
        'expired-callback': () => { token = ''; },
        'error-callback': (kode) => {
          token = '';
          galat = new Error(/^1102/.test(kode) ? 'Alamat web ini belum didaftarkan di Turnstile.' : /^(1101|4000)/.test(kode) ? 'Site Key Turnstile tidak dikenal.' : `Verifikasi Cloudflare gagal (${kode}). Coba lagi.`);
          kabari();
          return true;
        }
      });
    } catch (error) {
      galat = error;
      kabari();
    }
  };
  void pasang();
  const tunggu = () => new Promise((selesai, gagal) => {
    const periksa = () => {
      if (!token && !galat) return;
      penunggu.delete(periksa);
      clearTimeout(waktu);
      if (token) selesai();
      else gagal(galat);
    };
    const waktu = setTimeout(() => { penunggu.delete(periksa); gagal(new Error('Selesaikan dulu verifikasi "Saya manusia".')); }, TUNGGU_MS);
    penunggu.add(periksa);
    periksa();
  });
  return {
    node,
    async ambil() {
      // Kesalahan sebelumnya dicoba sekali lagi, misalnya internet yang sempat putus.
      if (galat) {
        galat = null;
        if (id === undefined) void pasang();
        else globalThis.turnstile.reset(id);
      }
      await tunggu();
      const hasil = token;
      token = '';
      globalThis.turnstile.reset(id);
      return hasil;
    }
  };
}
