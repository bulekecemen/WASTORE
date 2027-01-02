/** Bagian web khusus owner bot utama: semua bot, pembayaran, harga, voucher, dan pengumuman. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db, { databaseStatus, flushDatabase } from '../../db.js';
import { formatRupiah } from '../../helpers.js';
import { banUser, getAccess, unbanUser } from '../aksesBot.js';
import { listErrors } from '../errorLog.js';
import { autoBackup, sendBackup, setAutoBackup } from '../cadanganWa.js';
import { createBackup } from '../backup.js';
import { sendAnnouncement } from '../kabarPerbaikan.js';
import { closeTarget, finishMaintenance, openTarget, startMaintenance } from '../kelolaMaintenance.js';
import { findMaintenanceTarget } from '../maintenanceFitur.js';
import { MAX_MARGIN, getMargin, profitSince, setMargin } from '../hargaJual.js';
import { sniffProof } from './bukti.js';
import { brandFor } from './merekBot.js';
import { confirmManualOrder, findJbPlan, isValidJbNumber, jbPlans, rejectManualOrder } from './payment.js';
import { dayOf, readUse } from './statistikBot.js';
import { WebError } from './webError.js';
import { topupReady } from './webTopup.js';
import { webUrl } from './alamatWeb.js';
import { getJadibotRuntime } from './runtime.js';
import { toUserMessage } from '../../errors.js';
import { readTurnstile, verifyTurnstile, writeTurnstile } from '../turnstile.js';
import { CASAKU_APPS, CASAKU_WEBHOOK_PATH, casakuActive, casakuRequest, casakuUsable, readCasaku, resetCasakuHealth, writeCasaku } from '../casaku.js';
import { WEBHOOK_PATH, installWebhook, noteFailure, readWebhook, saveSecret, testWebhook } from '../webhookPesanan.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const VOUCHERS = 'jadibot.voucher';
const NEWS = 'jadibot.pengumuman';
const MAX_VOUCHERS = 100;

export const planName = (plan) => ({ trial: 'Trial', voucher: 'Voucher' })[plan] || findJbPlan(plan)?.nama || plan || '';

const isMap = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const loadVouchers = () => (isMap(db.getSetting(VOUCHERS)) ? db.getSetting(VOUCHERS) : {});
const whole = (value, min, max, label) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new WebError(`${label} harus ${min} sampai ${max}.`);
  return number;
};

export const readNews = () => {
  const news = db.getSetting(NEWS);
  return news?.teks ? { teks: news.teks, at: news.at } : null;
};

/** Pakai voucher untuk satu nomor bot. Satu akun hanya sekali per kode. */
export async function redeemVoucher({ manager, account, ownerJid, number, code, now = Date.now() }) {
  const key = String(code || '').trim().toUpperCase();
  const vouchers = loadVouchers();
  const voucher = Object.hasOwn(vouchers, key) ? vouchers[key] : null;
  if (!voucher || voucher.sampai <= now) throw new WebError('Kode voucher tidak ada atau sudah berakhir.');
  if (voucher.dipakai.includes(account)) throw new WebError('Voucher ini sudah pernah kamu pakai.');
  if (voucher.dipakai.length >= voucher.kuota) throw new WebError('Voucher ini sudah habis.');
  // Dicatat sebelum aktivasi supaya dua permintaan bersamaan tidak memakai kuota yang sama.
  voucher.dipakai.push(account);
  db.setSetting(VOUCHERS, vouchers);
  const result = await manager.activate({ ownerJid, number, days: voucher.hari, plan: 'voucher', now });
  if (!result.ok) {
    voucher.dipakai = voucher.dipakai.filter((item) => item !== account);
    db.setSetting(VOUCHERS, vouchers);
    throw new WebError(result.error);
  }
  flushDatabase();
}

/** Aksi yang hanya boleh dilakukan owner; sisanya boleh admin. */
const OWNER_ONLY = new Set(['hentikan', 'nyalakan', 'harga', 'untung', 'voucher', 'hapus-voucher', 'peran', 'maintenance', 'tutup', 'cadangan', 'cadangan-otomatis', 'audit', 'webhook', 'webhook-uji', 'webhook-kunci', 'casaku', 'casaku-mati', 'casaku-cek', 'turnstile', 'turnstile-mati']);
const ANNOUNCE_DELAY_MS = 4000;
const DONE = new Set(['completed', 'success', 'paid', 'done']);
const mask = (value) => String(value || '').replace(/^(\d{4})\d+(\d{4})$/, '$1****$2');

export function createAdminWeb({ manager, accounts, now, security = null, getSock = () => null, logger = null }) {
  /** `account` = akun yang sedang masuk. */
  const guard = (account) => {
    const role = accounts.roleOf(account);
    if (role === 'user') throw new WebError('Halaman ini khusus owner dan admin.', 403);
    return role === 'owner';
  };

  function overview(account) {
    const owner = guard(account);
    const show = owner ? String : mask;
    const { banned, maintenance, fitur, menu } = getAccess();
    const bannedIds = new Set(Object.values(banned).flatMap((entry) => entry.ids));
    const at = now();
    const records = db.listJbInstances();
    const orders = db.listJbOrders();
    const paid = orders.filter((order) => order.status === 'PAID');
    const sum = (list) => formatRupiah(list.reduce((total, order) => total + Number(order.harga || 0), 0));
    const active = (record) => ['ACTIVE', 'TRIAL'].includes(record.status) && Number(record.expiresAt || 0) > at;
    return {
      ringkas: {
        menyala: [...manager.sockets.values()].filter((inst) => inst.ready).length,
        aktif: records.filter(active).length,
        batas: config.jadibot.maxInstances,
        total: records.length,
        bulan: sum(paid.filter((order) => at - Number(order.paidAt || 0) < 30 * 86_400_000)),
        semua: sum(paid)
      },
      bot: records
        .sort((a, b) => Number(active(b)) - Number(active(a)) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
        .slice(0, 200)
        .map((record) => ({
          nomor: show(record.number || record.key),
          nama: brandFor(record).botName,
          pemilik: show(String(record.ownerJid || '').replace(/@.*/, '')),
          paket: planName(record.plan),
          aktif: active(record),
          menyala: Boolean(manager.sockets.get(record.key)?.ready),
          sampai: Number(record.expiresAt || 0)
        })),
      tunggu: orders
        .filter((order) => order.status === 'PENDING' && order.method === 'manual' && order.proofPath)
        .map((order) => ({ id: order.id, nomor: show(order.number), paket: findJbPlan(order.paket)?.nama || order.paket, harga: formatRupiah(order.harga), gambar: order.proofType === 'image', at: order.proofAt })),
      harga: jbPlans().map((plan) => ({ id: plan.id, nama: plan.nama, harga: plan.harga })),
      voucher: Object.entries(loadVouchers()).map(([kode, item]) => ({ kode, hari: item.hari, kuota: item.kuota, dipakai: item.dipakai.length, sampai: item.sampai })),
      pengumuman: readNews()?.teks || '',
      owner,
      perawatan: { pesan: maintenance, tutup: [...menu.map((key) => ({ nama: `menu ${key}`, label: `Menu ${key}` })), ...fitur.map((key) => ({ nama: key, label: `Fitur ${key}` }))] },
      cadangan: autoBackup(),
      casaku: owner ? casakuView() : null,
      turnstile: owner ? turnstileView() : null,
      webhook: owner && topupReady() ? webhookView() : null,
      keamanan: owner && security ? security.view() : null,
      untung: owner && topupReady() ? { persen: getMargin(), bulan: formatRupiah(profitSince(at - 30 * 86_400_000)) } : null,
      database: databaseStatus(),
      pembeli: buyers(show, owner),
      harian: weekly(records, paid, at),
      akun: accounts.all().sort((a, b) => Number(b.masuk || 0) - Number(a.masuk || 0)).slice(0, 200).map((item) => ({
        id: item.id, nomor: show(item.nomor), username: item.username || '', nama: owner ? item.nama || '' : '', email: owner ? item.email || '' : '', peran: accounts.roleOf(item), masuk: Number(item.masuk || 0), diblokir: bannedIds.has(item.nomor)
      })),
      masalah: listErrors(20).map(({ at: time, scope, plugin, message }) => ({ at: time, asal: [scope, plugin].filter(Boolean).join(' / '), pesan: message }))
    };
  }

  /** Semua orang yang pernah membeli, dari paket jadibot dan toko di chat, diurutkan dari belanja terbanyak. */
  function buyers(show, owner) {
    const people = new Map();
    const add = (jid, item) => {
      const id = String(jid || '').replace(/[@:].*/, '');
      if (!id) return;
      const person = people.get(id) || { id, riwayat: [], total: 0 };
      person.riwayat.push(item);
      person.total += item.harga;
      people.set(id, person);
    };
    for (const order of db.listJbOrders()) if (order.status === 'PAID') add(order.ownerJid, { produk: order.type === 'store' ? 'Add-on Store' : `Paket ${planName(order.paket)}`, harga: Number(order.harga || 0), at: Number(order.paidAt || order.createdAt || 0) });
    for (const order of db.listOrders()) if (DONE.has(String(order.status || '').toLowerCase())) add(order.jid, { produk: `${order.itemName || 'Produk'}${Number(order.quantity) > 1 ? ` x${order.quantity}` : ''}`, harga: Number(order.total || 0) || Number(order.price || 0) * (Number(order.quantity) || 1), at: Number(order.createdAt || 0) });
    const byNumber = new Map(accounts.all().map((item) => [item.nomor, item]));
    const bots = Map.groupBy(db.listJbInstances(), (record) => String(record.ownerJid || '').replace(/@.*/, ''));
    return [...people.values()].sort((a, b) => b.total - a.total).slice(0, 1000).map(({ id, riwayat, total }) => {
      const account = byNumber.get(id);
      riwayat.sort((a, b) => b.at - a.at);
      return { nomor: show(id), nama: (owner && account?.nama) || account?.username || '', email: owner ? account?.email || '' : '', bot: bots.get(id)?.length || 0, jumlah: riwayat.length, total, terakhir: riwayat[0].at, riwayat: riwayat.slice(0, 30) };
    });
  }

  /** Pemakaian, akun baru, dan pemasukan 7 hari terakhir. */
  function weekly(records, paid, at) {
    const days = readUse('0', at).harian.map(({ tanggal }) => ({ tanggal, perintah: 0, akun: 0, pemasukan: 0 }));
    const byDay = new Map(days.map((day) => [day.tanggal, day]));
    for (const record of records) for (const { tanggal, jumlah } of readUse(record.number || record.key, at).harian) byDay.get(tanggal).perintah += jumlah;
    for (const item of accounts.all()) if (byDay.has(dayOf(item.dibuat))) byDay.get(dayOf(item.dibuat)).akun += 1;
    for (const order of paid) if (byDay.has(dayOf(order.paidAt || 0))) byDay.get(dayOf(order.paidAt || 0)).pemasukan += Number(order.harga || 0);
    return days;
  }

  function proof(account, id) {
    guard(account);
    const order = db.getJbOrder(id);
    const root = path.resolve(ROOT, config.jadibot.proofDir || 'data/jadibot-proof');
    const file = order?.proofPath ? path.resolve(ROOT, order.proofPath) : '';
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) throw new WebError('Bukti tidak ditemukan.', 404);
    const image = fs.readFileSync(file);
    const type = sniffProof(image);
    if (!type) throw new WebError('Bukti bukan gambar. Buka lewat chat WhatsApp.', 415);
    return { image, type };
  }

  const check = (result) => {
    if (!result.ok) throw new WebError(result.error);
  };

  function target(id, by) {
    const found = accounts.get(String(id));
    if (!found) throw new WebError('Akun tidak ditemukan.', 404);
    if (accounts.roleOf(found) === 'owner' || found.id === by.id) throw new WebError('Akun ini tidak bisa diubah.');
    return found;
  }

  const actions = {
    peran: ({ id, admin }, by) => { accounts.save({ ...target(id, by), admin: admin === true }); },
    blokir: ({ id, blokir }, by) => {
      const found = target(id, by);
      if (!found.nomor) throw new WebError('Akun ini belum punya nomor WhatsApp.');
      if (accounts.roleOf(by) !== 'owner' && accounts.roleOf(found) === 'admin') throw new WebError('Hanya owner yang bisa memblokir admin.', 403);
      if (blokir === true) {
        banUser([found.nomor], 'Diblokir dari web');
        accounts.closeAll(found.id);
      } else unbanUser([found.nomor]);
    },
    hentikan: async ({ nomor }) => check(await manager.stopInstance(isValidJbNumber(nomor), { byOwner: true, reason: 'Dihentikan owner dari web' })),
    nyalakan: async ({ nomor }) => {
      const record = db.getJbInstance(isValidJbNumber(nomor));
      if (!record || Number(record.expiresAt || 0) <= now()) throw new WebError('Masa aktif bot ini sudah habis.');
      check(await manager.activate({ ownerJid: record.ownerJid, number: record.number || record.key, days: 0, plan: record.plan }));
    },
    terima: async ({ id }, by) => check(await confirmManualOrder(String(id), { manager, by: by.nomor })),
    tolak: async ({ id }, by) => check(await rejectManualOrder(String(id), { manager, by: by.nomor })),
    harga: ({ harga }) => {
      const prices = Object.fromEntries(jbPlans().map((plan) => [plan.id, whole(harga?.[plan.id], 0, 100_000_000, `Harga ${plan.nama}`)]));
      db.setSetting('jadibot.prices', prices);
    },
    untung: ({ persen }) => {
      const value = Number(persen);
      if (persen === '' || persen === null || !Number.isFinite(value) || value < 0 || value > MAX_MARGIN) throw new WebError(`Keuntungan harus 0 sampai ${MAX_MARGIN} persen.`);
      setMargin(Math.round(value * 100) / 100);
    },
    voucher: ({ kode, hari, kuota, berlaku }) => {
      const vouchers = loadVouchers();
      const key = String(kode || '').trim().toUpperCase() || crypto.randomBytes(4).toString('hex').toUpperCase();
      if (!/^[A-Z0-9]{4,20}$/.test(key)) throw new WebError('Kode voucher harus 4 sampai 20 huruf atau angka.');
      if (Object.hasOwn(vouchers, key)) throw new WebError('Kode voucher itu sudah ada.');
      if (Object.keys(vouchers).length >= MAX_VOUCHERS) throw new WebError('Voucher terlalu banyak. Hapus yang lama dulu.');
      vouchers[key] = { hari: whole(hari, 1, 365, 'Masa aktif'), kuota: whole(kuota, 1, 10_000, 'Kuota'), sampai: now() + whole(berlaku, 1, 365, 'Masa berlaku') * 86_400_000, dipakai: [] };
      db.setSetting(VOUCHERS, vouchers);
    },
    'hapus-voucher': ({ kode }) => {
      const vouchers = loadVouchers();
      delete vouchers[String(kode)];
      db.setSetting(VOUCHERS, vouchers);
    },
    maintenance({ nyala, pesan }) {
      if (nyala === true) return void startMaintenance(pesan);
      if (!getAccess().maintenance) return undefined;
      return announce(finishMaintenance());
    },
    tutup({ nama, tutup }) {
      const target = findMaintenanceTarget(String(nama || '').trim().split(/\s+/).slice(0, 2));
      if (!target) throw new WebError('Perintah atau menu itu tidak ditemukan. Contoh: sticker, atau menu grup.');
      if (tutup === true) return void closeTarget(target);
      return announce(openTarget(target));
    },
    async cadangan() {
      const sock = getSock();
      if (!sock) throw new WebError('Bot utama belum tersambung ke WhatsApp. Coba lagi sebentar.', 503);
      try {
        createBackup();
        await sendBackup(sock, { now: now() });
      } catch (error) {
        throw new WebError(`Cadangan gagal dikirim: ${String(error.message).slice(0, 160)}`, 502);
      }
    },
    async casaku({ lisensi, qrId, aplikasi, rahasia }) {
      const old = readCasaku();
      const text = (value) => String(value || '').trim();
      // Kolom kunci yang dikosongkan berarti kunci lama tetap dipakai.
      const next = { lisensi: text(lisensi) || old.lisensi, rahasia: text(rahasia) || old.rahasia, qrId: text(qrId), aplikasi: text(aplikasi) };
      for (const [key, name] of [['lisensi', 'License Key'], ['rahasia', 'Webhook Secret']]) if (next[key] && !/^[\x21-\x7e]{8,300}$/.test(next[key])) throw new WebError(`${name} tidak valid. Salin ulang tanpa spasi.`);
      if (!next.lisensi) throw new WebError('License Key wajib diisi.');
      if (!/^[\w-]{8,64}$/.test(next.qrId)) throw new WebError('ID QRIS tidak valid. Salin dari halaman QRIS Saya di Casaku.');
      if (!CASAKU_APPS.some(([id]) => id === next.aplikasi)) throw new WebError('Pilih aplikasi penerima uangnya.');
      await checkCasaku(next);
      writeCasaku({ ...next, aktif: true, alih: 0, alasan: '' });
      resetCasakuHealth();
    },
    /** Baru dipakai setelah owner sendiri lolos verifikasi dengan kunci itu, supaya kunci yang salah tidak mengunci semua orang. */
    async turnstile({ siteKey, rahasia, token }) {
      const next = { siteKey: String(siteKey || '').trim(), rahasia: String(rahasia || '').trim() || readTurnstile().rahasia };
      if (!/^[\w-]{10,100}$/.test(next.siteKey)) throw new WebError('Site Key tidak valid. Salin ulang dari Cloudflare.');
      if (!/^[\w-]{10,100}$/.test(next.rahasia)) throw new WebError('Secret Key tidak valid. Salin ulang dari Cloudflare.');
      const result = await verifyTurnstile(token, next.rahasia);
      if (result === 'tidak-terhubung') throw new WebError('Cloudflare tidak bisa dihubungi dari server. Coba lagi sebentar.', 502);
      if (result !== 'lolos') throw new WebError(result === 'kunci-salah' ? 'Secret Key ditolak Cloudflare. Salin ulang Secret Key.' : 'Verifikasi ditolak. Pastikan Site Key dan Secret Key dari widget yang sama, lalu coba lagi.');
      writeTurnstile({ ...next, aktif: true, masalah: '' });
    },
    'turnstile-mati': () => void writeTurnstile({ aktif: false, masalah: '' }),
    'casaku-mati': () => void writeCasaku({ aktif: false }),
    'casaku-cek': async () => {
      await checkCasaku(readCasaku(), true);
      resetCasakuHealth();
      if (casakuActive() && !(await casakuUsable())) throw new WebError('HP dengan aplikasi Casaku sedang mati atau tidak tersambung internet. Pembeli sementara memakai QRIS penyedia.', 502);
      writeCasaku({ alih: 0, alasan: '' });
    },
    async webhook({ ganti }) {
      const base = webUrl();
      if (!base.startsWith('https://')) throw new WebError('Alamat web belum memakai HTTPS. Buka web lewat domain https, masuk sekali, lalu coba lagi.');
      const result = await gateway((api) => installWebhook(api, base, { now, replace: ganti === true }));
      // Alamat lama ditampilkan di halaman, jadi owner yang memutuskan.
      if (result.ok) await tryWebhook(false);
    },
    'webhook-kunci'({ kunci }) {
      if (!saveSecret(kunci, webUrl(), now())) throw new WebError('Kunci webhook harus 8 sampai 200 karakter tanpa spasi.');
    },
    async 'webhook-uji'() {
      if (!readWebhook().dipasang) throw new WebError('Webhook belum dipasang.');
      await tryWebhook(true);
    },
    async audit() {
      try {
        await security.audit();
      } catch {
        throw new WebError('Daftar celah gagal diambil dari npm. Coba lagi nanti.', 502);
      }
    },
    'cadangan-otomatis': ({ nyala }) => void setAutoBackup(nyala === true),
    pengumuman: ({ teks }) => {
      const value = String(teks || '').trim().slice(0, 500);
      db.setSetting(NEWS, value ? { teks: value, at: now() } : null);
    }
  };

  function turnstileView() {
    const { rahasia, ...state } = readTurnstile();
    return { ...state, punyaRahasia: Boolean(rahasia), domain: webUrl().replace(/^https?:\/\//, '') };
  }
  function casakuView() {
    const { lisensi, rahasia, ...state } = readCasaku();
    return { ...state, punyaLisensi: Boolean(lisensi), punyaRahasia: Boolean(rahasia), pilihan: CASAKU_APPS, alamat: webUrl() ? `${webUrl()}${CASAKU_WEBHOOK_PATH}` : '' };
  }
  /** Kunci dicoba ke Casaku sebelum dipakai. `device` ikut memeriksa HP pendeteksi pembayaran. */
  async function checkCasaku(state, device = false) {
    try {
      await casakuRequest('/api/profile', null, state);
      if (device) await casakuRequest('/api/device/check', null, state);
    } catch (error) {
      if (['TIMEOUT', 'NETWORK_ERROR'].includes(error?.code)) throw new WebError('Casaku tidak bisa dihubungi. Coba lagi sebentar.', 502);
      throw new WebError(`Casaku menolak: ${error.message}`, 502);
    }
  }
  function webhookView() {
    const { secret: _secret, ...state } = readWebhook();
    return { ...state, alamat: webUrl() ? `${webUrl()}${WEBHOOK_PATH}` : '' };
  }
  async function gateway(job) {
    const api = getJadibotRuntime()?.api;
    if (!api?.webhookConfig) throw new WebError('Layanan pembayaran belum siap. Coba lagi sebentar.', 503);
    try {
      return await job(api);
    } catch (error) {
      logger?.warn?.({ code: error?.code, status: error?.status }, 'Webhook: permintaan ke penyedia gagal');
      // Halaman ini hanya untuk owner, jadi jawaban aslinya ditampilkan supaya penyebabnya jelas.
      const detail = [error?.status && `HTTP ${error.status}`, error?.code, error?.message !== error?.code && error?.message].filter(Boolean).join(', ').slice(0, 200);
      throw new WebError(`Penyedia menolak: ${toUserMessage(error)}${detail ? ` (${detail})` : ''}`, 502);
    }
  }

  /** Uji webhook dan simpan alasannya bila gagal. Kunci yang tidak cocok diperbaiki sendiri satu kali. */
  async function tryWebhook(repair) {
    const attempt = () => gateway((api) => testWebhook(api, { now })).catch((error) => ({ ok: false, error: error.message }));
    let result = await attempt();
    // Uji yang sampai tanpa tanda tangan yang dikenal bisa berarti kuncinya berbeda, jadi kuncinya dipasang ulang.
    if (!(result.ok && result.signed) && repair) {
      const fixed = await gateway((api) => installWebhook(api, webUrl(), { now })).catch((error) => ({ ok: false, error: error.message }));
      if (fixed.ok) result = await attempt();
      else if (fixed.conflict) return noteFailure('Alamat webhook di akun penyedia berbeda dengan alamat web ini.');
    }
    if (result.ok) return undefined;
    return noteFailure(result.rejected ? 'kiriman penyedia sampai ke bot, tetapi tanda tangannya tidak cocok.' : `${result.error || 'kiriman penyedia tidak sampai ke bot.'}${result.answer ? ` Jawaban penyedia: ${result.answer}` : ''}`);
  }

  /** Kabari chat yang menunggu, di belakang layar, sama seperti perintah di chat. */
  function announce({ text, chats }) {
    const sock = getSock();
    if (text && sock) void sendAnnouncement({ sock, logger }, [...new Set(chats)], text, ANNOUNCE_DELAY_MS);
  }

  async function run(account, name, body) {
    const owner = guard(account);
    if (!Object.hasOwn(actions, name)) throw new WebError('Halaman tidak ditemukan.', 404);
    if (OWNER_ONLY.has(name) && !owner) throw new WebError('Aksi ini khusus owner.', 403);
    await actions[name](body, account);
    flushDatabase();
    return overview(account);
  }

  return { overview, proof, run };
}
