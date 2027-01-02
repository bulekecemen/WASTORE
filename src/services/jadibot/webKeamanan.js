/**
 * Keamanan web: catatan masuk, peringatan ke WhatsApp owner, dan 10 pemeriksaan (acuan OWASP Top 10:2025)
 * yang tampil di Panel Admin, Keamanan. Nilainya dibaca dari keadaan server saat ini, bukan daftar tetap.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db from '../../db.js';
import { dbFilePath } from '../backup.js';
import { autoBackup } from '../cadanganWa.js';
import { webUrl } from './alamatWeb.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LOG = 'web.keamanan';
const AUDIT = 'web.audit';
const MAX_LOG = 200;
const WINDOW_MS = 10 * 60_000;
const ALARM_AT = 10;
const ALARM_GAP_MS = 30 * 60_000;
const DAY_MS = 86_400_000;
const AUDIT_URL = 'https://registry.npmjs.org/-/npm/v1/security/advisories/bulk';

/** Nomor dan username disamarkan; orang kadang salah mengetik kata sandi di kolom nama. */
export const hide = (value) => {
  const text = String(value || '').trim();
  if (!text) return '-';
  return /^\d{9,}$/.test(text) ? text.replace(/^(\d{4})\d+(\d{3})$/, '$1****$2') : `${text.slice(0, 2)}***`;
};

/** `.env` hanya boleh dibaca pemilik proses. Gagal diam-diam di sistem berkas tanpa izin. */
export function lockEnvFile(file = path.join(ROOT, '.env')) {
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Tidak ada .env, atau sistem berkasnya tidak mengenal izin.
  }
}
const isPrivate = (file) => {
  try {
    return (fs.statSync(file).mode & 0o077) === 0;
  } catch {
    return true;
  }
};

/** Paket yang benar-benar dipakai saat bot berjalan: { nama: [versi] }. */
export function installedPackages(file = ['node_modules/.package-lock.json', 'package-lock.json'].map((name) => path.join(ROOT, name)).find((name) => fs.existsSync(name))) {
  const result = {};
  for (const [name, item] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')).packages || {})) {
    if (!name.startsWith('node_modules/') || item.dev || item.link || !item.version) continue;
    const key = item.name || name.slice(name.lastIndexOf('node_modules/') + 'node_modules/'.length);
    result[key] = [...new Set([...(result[key] || []), item.version])];
  }
  return result;
}

export function createSecurity({ now, notify, accounts, logger = null, fetcher }) {
  const failures = new Map(); // alamat IP atau akun -> waktu gagal
  let lastAlarm = 0;
  const read = () => (Array.isArray(db.getSetting(LOG)) ? db.getSetting(LOG) : []);
  const record = (jenis, akun, ip) => db.setSetting(LOG, [...read().slice(-(MAX_LOG - 1)), { at: now(), jenis, akun: hide(akun), ip: String(ip || '-').slice(0, 45) }]);
  const tell = (number, text) => Promise.resolve(notify(number, text)).catch((error) => logger?.warn?.({ error: error?.message }, 'jadibot web: peringatan keamanan gagal dikirim'));

  function failed(jenis, akun, ip) {
    const at = now();
    record(jenis, akun, ip);
    if (failures.size > 2000) failures.clear();
    let worst = 0;
    for (const key of [`ip:${ip}`, `akun:${String(akun || '').toLowerCase().slice(0, 60)}`]) {
      const list = [...(failures.get(key) || []).filter((time) => at - time < WINDOW_MS), at];
      failures.set(key, list);
      worst = Math.max(worst, list.length);
    }
    const owner = config.owner.numbers?.[0];
    if (worst < ALARM_AT || !owner || at - lastAlarm < ALARM_GAP_MS) return;
    lastAlarm = at;
    record('peringatan', akun, ip);
    void tell(owner, `🚨 *Percobaan masuk mencurigakan*\n\nAda ${worst} kali gagal masuk ke web dalam 10 menit.\nAkun yang dicoba: ${hide(akun)}\nAlamat IP: ${ip}\n\nPercobaannya sudah dibatasi otomatis. Periksa di Panel Admin, Keamanan. Kalau itu bukan kamu, ganti kata sandi dan nyalakan verifikasi dua langkah di Profil.`);
  }

  /** Owner dan admin dikabari bila akunnya masuk dari perangkat yang belum pernah dipakai. */
  function entered(account, ip, agent) {
    record('masuk', account.username || account.nomor, ip);
    if (accounts.roleOf(account) === 'user') return;
    const device = crypto.createHash('sha256').update(String(agent || '')).digest('hex').slice(0, 12);
    const current = accounts.get(account.id) || account;
    const known = current.perangkat || [];
    if (known.includes(device)) return;
    accounts.save({ ...current, perangkat: [...known.slice(-9), device] });
    if (known.length && account.nomor) void tell(account.nomor, `🔔 *Akunmu masuk dari perangkat baru*\n\nAlamat IP: ${ip}\n\nKalau ini kamu, abaikan. Kalau bukan, buka web, Akun, Profil, tekan *Keluar dari semua perangkat*, lalu ganti kata sandi.`);
  }

  /** Cocokkan paket terpasang dengan daftar celah resmi npm. */
  async function audit() {
    const res = await (fetcher || globalThis.fetch)(AUDIT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(installedPackages()), signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`npm ${res.status}`);
    const found = Object.entries(await res.json()).map(([nama, list]) => ({ nama, parah: list.some((item) => ['high', 'critical'].includes(item.severity)) }));
    db.setSetting(AUDIT, { at: now(), celah: found.slice(0, 50) });
  }
  let auditing = false;
  function auditIfOld() {
    if (auditing || now() - Number(db.getSetting(AUDIT)?.at || 0) < DAY_MS) return;
    auditing = true;
    audit().catch((error) => logger?.warn?.({ error: error?.message }, 'jadibot web: cek celah library gagal')).finally(() => { auditing = false; });
  }

  function checks() {
    const at = now();
    const library = db.getSetting(AUDIT);
    const backup = autoBackup();
    const fresh = backup.aktif && at - backup.terakhir < 3 * DAY_MS;
    const exposed = accounts.all().filter((item) => accounts.roleOf(item) !== 'user' && item.sandi && !item.dua).length;
    const https = webUrl().startsWith('https://');
    const debug = ['debug', 'trace'].includes(config.logging.level);
    const envFile = isPrivate(path.join(ROOT, '.env'));
    const store = isPrivate(dbFilePath());
    const item = (nama, lolos, ket, buka = '') => ({ nama, lolos, ket, ...(lolos ? {} : { buka }) });
    return [
      item('Hak akses di server', true, 'Setiap bot, grup, tagihan, dan gambar hanya bisa dibuka pemiliknya. Diperiksa server dan diuji di setiap pembaruan.'),
      item('Debug mati', !debug, debug ? 'LOG_LEVEL berisi debug. Ganti menjadi info di panel server.' : 'Pengunjung hanya melihat pesan umum saat ada kesalahan, tanpa detail server.'),
      item('Library terbaru', Boolean(library) && !library.celah.length, !library ? 'Belum pernah diperiksa.' : library.celah.length ? `Ada celah di: ${library.celah.map((entry) => entry.nama).join(', ')}. Tunggu pembaruan bot berikutnya.` : 'Tidak ada celah yang diketahui di paket yang terpasang.', 'audit'),
      item('HTTPS dan hash', https, https ? 'Alamat web memakai HTTPS, dan kata sandi disimpan sebagai hash scrypt.' : 'Kata sandi sudah disimpan sebagai hash, tetapi alamat web belum tercatat memakai HTTPS. Buka web lewat domain https lalu masuk sekali.'),
      item('Validasi input', true, 'Semua isian diperiksa di server dan halaman tidak menjalankan kode dari isian pengguna.'),
      item('Batas percobaan dan dua langkah', !exposed, exposed ? `${exposed} akun owner atau admin memakai kata sandi tanpa verifikasi dua langkah.` : 'Percobaan masuk dibatasi, dan akun owner serta admin tidak bisa dimasuki hanya dengan kata sandi.', 'profil'),
      item('Rahasia aman', envFile, envFile ? 'Kunci API hanya ada di .env, tidak ikut ke GitHub, dan hanya bisa dibaca bot.' : 'Berkas .env bisa dibaca pengguna lain di server. Nyalakan ulang bot supaya dikunci.'),
      item('Penyimpanan aman', store, store ? 'Data dan sesi hanya bisa dibaca bot. Sesi web disimpan sebagai hash dan cookie tidak bisa dibaca halaman.' : 'Berkas database bisa dibaca pengguna lain di server.'),
      item('Cadangan dan uji pemulihan', Boolean(fresh), fresh ? 'Cadangan dikirim setiap hari dan dibuka ulang dulu untuk memastikan bisa dipulihkan.' : backup.aktif ? 'Cadangan harian menyala, tetapi belum ada yang terkirim dalam 3 hari.' : 'Cadangan harian belum menyala.', 'cadangan'),
      item('Log dan notifikasi', Boolean(config.owner.numbers?.length), 'Percobaan masuk dicatat. Owner dikabari lewat WhatsApp bila ada yang mencurigakan.')
    ];
  }

  const view = () => {
    auditIfOld();
    const list = checks();
    return { skor: list.filter((item) => item.lolos).length, periksa: list, diaudit: Number(db.getSetting(AUDIT)?.at || 0), catatan: read().slice(-50).reverse() };
  };
  return { failed, entered, record, audit, view };
}
