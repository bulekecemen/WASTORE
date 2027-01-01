/** Bagian web khusus owner bot utama: semua bot, pembayaran, harga, voucher, dan pengumuman. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db, { flushDatabase } from '../../db.js';
import { formatRupiah } from '../../helpers.js';
import { sniffProof } from './bukti.js';
import { brandFor } from './merekBot.js';
import { confirmManualOrder, findJbPlan, isValidJbNumber, jbPlans, rejectManualOrder } from './payment.js';
import { WebError } from './webError.js';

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

export function createAdminWeb({ manager, now }) {
  const isAdmin = (number) => (config.owner.numbers || []).includes(number);
  const guard = (number) => {
    if (!isAdmin(number)) throw new WebError('Halaman ini khusus owner.', 403);
  };

  function overview(number) {
    guard(number);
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
          nomor: record.number || record.key,
          nama: brandFor(record).botName,
          pemilik: String(record.ownerJid || '').replace(/@.*/, ''),
          paket: planName(record.plan),
          aktif: active(record),
          menyala: Boolean(manager.sockets.get(record.key)?.ready),
          sampai: Number(record.expiresAt || 0)
        })),
      tunggu: orders
        .filter((order) => order.status === 'PENDING' && order.method === 'manual' && order.proofPath)
        .map((order) => ({ id: order.id, nomor: order.number, paket: findJbPlan(order.paket)?.nama || order.paket, harga: formatRupiah(order.harga), gambar: order.proofType === 'image', at: order.proofAt })),
      harga: jbPlans().map((plan) => ({ id: plan.id, nama: plan.nama, harga: plan.harga })),
      voucher: Object.entries(loadVouchers()).map(([kode, item]) => ({ kode, hari: item.hari, kuota: item.kuota, dipakai: item.dipakai.length, sampai: item.sampai })),
      pengumuman: readNews()?.teks || ''
    };
  }

  function proof(number, id) {
    guard(number);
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

  const actions = {
    hentikan: async ({ nomor }) => check(await manager.stopInstance(isValidJbNumber(nomor), { byOwner: true, reason: 'Dihentikan owner dari web' })),
    nyalakan: async ({ nomor }) => {
      const record = db.getJbInstance(isValidJbNumber(nomor));
      if (!record || Number(record.expiresAt || 0) <= now()) throw new WebError('Masa aktif bot ini sudah habis.');
      check(await manager.activate({ ownerJid: record.ownerJid, number: record.number || record.key, days: 0, plan: record.plan }));
    },
    terima: async ({ id }, by) => check(await confirmManualOrder(String(id), { manager, by })),
    tolak: async ({ id }, by) => check(await rejectManualOrder(String(id), { manager, by })),
    harga: ({ harga }) => {
      const prices = Object.fromEntries(jbPlans().map((plan) => [plan.id, whole(harga?.[plan.id], 0, 100_000_000, `Harga ${plan.nama}`)]));
      db.setSetting('jadibot.prices', prices);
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
    pengumuman: ({ teks }) => {
      const value = String(teks || '').trim().slice(0, 500);
      db.setSetting(NEWS, value ? { teks: value, at: now() } : null);
    }
  };

  async function run(number, name, body) {
    guard(number);
    if (!Object.hasOwn(actions, name)) throw new WebError('Halaman tidak ditemukan.', 404);
    await actions[name](body, number);
    flushDatabase();
    return overview(number);
  }

  return { isAdmin, overview, proof, run };
}
