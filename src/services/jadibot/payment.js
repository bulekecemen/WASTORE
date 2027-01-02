/**
 * Masa aktif, trial, paket, dan pembayaran jadibot.
 * Pembayaran otomatis masuk ke gateway bot utama (PAYMENT_API_KEY). Pembayaran manual dikonfirmasi owner lewat chat
 * atau panel admin. Aktivasi selalu idempoten.
 */
import config from '../../../config.js';
import db, { flushDatabase } from '../../db.js';
import { formatRupiah, makeRefId } from '../../helpers.js';
import { getJadibotRuntime } from './runtime.js';
import { runInScope } from '../scope.js';
import { unwrapData } from '../../sekalipay.js';
import { verifyWebhookSignature } from '../paymentGateway.js';
import { CASAKU_CHANNEL, casakuActive, casakuUsable, createBill, getBill } from '../casaku.js';

export const DAY_MS = 86_400_000;
const PENDING_ORDER_TTL_MS = 24 * 3_600_000;
const PAID_STATUSES = new Set(['paid', 'completed', 'success', 'succeeded']);
const FAILED_STATUSES = new Set(['failed', 'canceled', 'cancelled', 'refunded', 'expired']);

const FLOW_HARI = new Set([3, 1]);

export const AUTO_UNAVAILABLE_ERROR = 'Pembayaran otomatis belum tersedia. Pilih transfer manual.';

/** Pembayaran otomatis hanya ditawarkan bila gateway bot utama sudah diatur. */
export const autoPaymentReady = () => Boolean(config.sekalipay.apiKey) || casakuActive();

// Harga diatur bot utama, jadi dibaca tanpa scope walau dipanggil dari chat jadibot.
const mainSetting = (key) => runInScope(null, () => db.getSetting(key));

export function normalizeJbNumber(value = '') {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits;
}

export function isValidJbNumber(value = '') {
  const digits = normalizeJbNumber(value);
  return /^\d{8,15}$/.test(digits) && digits.startsWith('62') ? digits : '';
}

export function jbPlans() {
  const override = mainSetting('jadibot.prices');
  const base = Array.isArray(config.jadibot?.plans) ? config.jadibot.plans : [];
  return base.map((plan) => {
    const price = Number(override?.[plan.id]);
    return { ...plan, harga: Number.isFinite(price) && price >= 0 ? price : plan.harga };
  });
}

export function findJbPlan(id = '') {
  const key = String(id || '').trim().toLowerCase();
  return jbPlans().find((plan) => plan.id === key) || null;
}

export function jbStoreAddon() {
  const override = mainSetting('jadibot.storeAddon');
  const price = Number(override?.harga);
  const days = Number(override?.hari);
  const base = config.jadibot?.storeAddon || { harga: 20000, hari: 30 };
  return {
    harga: Number.isFinite(price) && price >= 0 ? price : base.harga,
    hari: Number.isFinite(days) && days > 0 ? days : base.hari
  };
}

export function trialUsed(number) {
  const key = normalizeJbNumber(number);
  const record = db.getJbInstance(key) || db.findJbInstanceByNumber(key);
  return Boolean(record?.trialUsed);
}

export function instanceStatusText(record, now = Date.now()) {
  if (!record) return 'Belum ada';
  const left = Number(record.expiresAt || 0) - now;
  const sisa = left > 0 ? `${Math.ceil(left / DAY_MS)} hari` : 'habis';
  const storeLeft = Number(record.storeExpiresAt || 0) - now;
  const store = record.storeActive && storeLeft > 0 ? `aktif (${Math.ceil(storeLeft / DAY_MS)} hari)` : 'tidak aktif';
  return `${record.status || '-'} • sisa ${sisa} • Store: ${store}`;
}

function notifyUser(manager, jid, text) {
  return manager?.notifyUser?.(jid, text);
}

function findInstanceRecordByNumber(number) {
  const digits = normalizeJbNumber(number);
  if (!digits) return null;
  return db.getJbInstance(digits) || db.findJbInstanceByNumber(digits) || null;
}

function keyFromJidLocal(jid = '') {
  return String(jid || '').replace(/@.*/, '').replace(/\D/g, '');
}

async function createAutoInvoice(order, api) {
  // Ref deterministik: sama dengan ID order. Jika respons hilang, ref tetap
  // tersimpan sehingga polling dan cek transaksi bisa memulihkan tagihan yang sama.
  const refId = order.payment_ref || order.id;
  // Pesan aman: detail error gateway (bisa memuat data merchant) tidak pernah masuk chat.
  const safeError = () => 'Gagal membuat tagihan otomatis. Coba lagi atau pilih pembayaran manual.';
  try {
    const response = await createBill(api, {
      refId,
      code: (await casakuUsable()) || !config.sekalipay.apiKey ? (casakuActive() ? CASAKU_CHANNEL : config.jadibot.autoChannel) : config.jadibot.autoChannel,
      fallback: config.jadibot.autoChannel,
      amount: order.harga
    });
    const data = unwrapData(response);
    const paymentRef = data.ref_id || refId;
    const qrLink = data.qr_link || null;
    const paymentLink = data.payment_link || data.payment_url || null;
    db.updateJbOrder(order.id, {
      payment_ref: paymentRef,
      invoice: { qrLink, paymentLink, qrString: data.qr_string || '', sampai: data.qr_string ? new Date(data.expired_at).getTime() : 0, invoice: data.invoice || null },
      invoiceError: ''
    });
    return { ok: true, paymentRef, qrLink, paymentLink, data };
  } catch (error) {
    const code = String(error?.code || '');
    if (
      ['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR', 'REF_ID_ALREADY_EXIST'].includes(code) &&
      typeof api.transaction === 'function'
    ) {
      try {
        const existing = await getBill(api, refId);
        const data = unwrapData(existing);
        if (data && (data.ref_id || data.invoice || data.status)) {
          const qrLink = data.qr_link || null;
          const paymentLink = data.payment_link || data.payment_url || null;
          db.updateJbOrder(order.id, {
            payment_ref: data.ref_id || refId,
            invoice: { qrLink, paymentLink, qrString: data.qr_string || '', sampai: data.qr_string ? new Date(data.expired_at).getTime() : 0, invoice: data.invoice || null },
            invoiceError: ''
          });
          return { ok: true, paymentRef: data.ref_id || refId, qrLink, paymentLink, data, recovered: true };
        }
      } catch {
        // Tagihan belum terbentuk; biarkan user mencoba lagi.
      }
    }
    db.updateJbOrder(order.id, { payment_ref: refId, invoiceError: safeError() });
    return { ok: false, error: safeError() };
  }
}

// Verifikasi nominal pembayaran otomatis. price = nominal bersih (tanpa fee),
// amount = total bayar (termasuk fee). Jika price tidak dikirim webhook, cek ke gateway.
async function verifyPaidAmount(event, order, api) {
  const expected = Number(order.harga);
  const toNum = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
  const price = toNum(event.price);
  const amount = toNum(event.amount);
  if (price !== null) return Number.isFinite(price) && price === expected;
  if (amount !== null) {
    if (!Number.isFinite(amount) || amount < expected) return false;
    if (amount === expected) return true;
  }
  if (api && typeof api.transaction === 'function' && order.payment_ref) {
    try {
      const data = unwrapData(await getBill(api, order.payment_ref));
      const status = String(data.status || '').toLowerCase();
      if (!PAID_STATUSES.has(status)) return false;
      const apiPrice = toNum(data.price);
      const apiAmount = toNum(data.amount);
      if (apiPrice !== null) return apiPrice === expected;
      return apiAmount !== null && apiAmount >= expected;
    } catch {
      return false;
    }
  }
  return false;
}

export async function createJbOrder({
  type = 'bot',
  ownerJid = '',
  number = '',
  botNumber = '',
  planId = '',
  method = 'auto',
  api = getJadibotRuntime()?.api,
  now = Date.now()
} = {}) {
  const ownerNumber = String(ownerJid || '').replace(/@.*/, '').replace(/\D/g, '');
  // number/botNumber = nomor bot target (bukan nomor pemesan).
  const target = normalizeJbNumber(botNumber || number);
  if (!ownerNumber || !target) return { ok: false, error: 'Nomor bot tidak valid. Gunakan format 628xxxxxxxx.' };
  // Nomor bot milik akun lain tidak boleh dibelikan paket/add-on oleh akun ini.
  const targetRecord = findInstanceRecordByNumber(target);
  const targetOwner = keyFromJidLocal(targetRecord?.ownerJid) || String(targetRecord?.ownerNumber || '').replace(/\D/g, '');
  if (targetOwner && targetOwner !== ownerNumber) {
    return { ok: false, error: 'Nomor bot ini milik akun lain.' };
  }
  const orderMethod = method === 'manual' ? 'manual' : 'auto';
  // Di chat jadibot, ctx.api kosong; gateway bot utama diambil dari runtime.
  const gateway = api || getJadibotRuntime()?.api;
  if (orderMethod === 'auto' && (!autoPaymentReady() || typeof gateway?.topupBalance !== 'function')) {
    return { ok: false, error: AUTO_UNAVAILABLE_ERROR };
  }

  let paket;
  let harga;
  let days;
  if (type === 'store') {
    const addon = jbStoreAddon();
    paket = 'store';
    harga = addon.harga;
    days = addon.hari;
  } else {
    const plan = findJbPlan(planId);
    if (!plan) return { ok: false, error: 'Paket tidak tersedia.' };
    paket = plan.id;
    harga = plan.harga;
    days = plan.hari;
  }

  const id = makeRefId(type === 'store' ? 'JBS' : 'JB');
  const order = db.addJbOrder({
    id,
    type,
    ownerJid: String(ownerJid || ''),
    ownerNumber,
    number: target,
    paket,
    harga,
    days,
    method: orderMethod,
    status: 'PENDING',
    payment_ref: id,
    bukti: '',
    waktu: now,
    instance_number: target,
    gatewayVia: 'owner'
  });
  // Order baru langsung ditulis sinkron agar aman bila proses mati.
  flushDatabase();

  if (order.method === 'auto') {
    const invoice = await createAutoInvoice(order, gateway);
    if (!invoice.ok) {
      flushDatabase();
      return { ok: false, error: invoice.error, order: db.getJbOrder(id) };
    }
    flushDatabase();
    return { ok: true, order: db.getJbOrder(id), invoice };
  }
  return { ok: true, order };
}

/** Aktivasi order yang sudah PAID. Idempoten: order PAID tidak menambah masa aktif dua kali. */
export async function applyPaidOrder(order, { manager, now = Date.now() } = {}) {
  if (!order) return { ok: false, error: 'ORDER_NOT_FOUND' };
  if (order.status === 'PAID') return { ok: true, duplicate: true, order };
  if (['REJECTED', 'CANCELED', 'EXPIRED'].includes(order.status)) {
    return { ok: false, error: 'ORDER_NOT_PENDING' };
  }
  db.updateJbOrder(order.id, { status: 'PAID', paidAt: now, updatedAt: now });
  // Tulis DB sinkron tepat setelah status PAID agar tidak hilang bila proses mati.
  flushDatabase();
  const days = Number(order.days) || 0;

  if (order.type === 'store') {
    const record = db.getJbInstance(order.number) || db.findJbInstanceByNumber(order.number) || null;
    const base = Math.max(now, Number(record?.storeExpiresAt || 0));
    const key = record?.key || order.number;
    db.setJbInstance(key, {
      ...(record || {}),
      key,
      ownerJid: record?.ownerJid || order.ownerJid || `${order.ownerNumber || order.number}@s.whatsapp.net`,
      number: record?.number || order.number,
      status: record?.status || 'PENDING',
      storeActive: true,
      storeExpiresAt: base + days * DAY_MS
    });
    flushDatabase();
    await notifyUser(manager, order.ownerJid, `✅ Add-on Store aktif untuk *${order.number}* sampai ${new Date(base + days * DAY_MS).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB.`);
  } else {
    if (manager?.activate) {
      const activated = await manager.activate({
        ownerJid: order.ownerJid,
        number: order.number,
        days,
        plan: order.paket,
        orderId: order.id,
        now
      });
      if (activated && activated.ok === false) {
        // Aktivasi gagal: kembalikan order ke PENDING agar bisa dikonfirmasi ulang.
        db.updateJbOrder(order.id, { status: 'PENDING', paidAt: 0, updatedAt: now });
        flushDatabase();
        return { ok: false, error: activated.error || 'Gagal mengaktifkan bot jadibot.' };
      }
    }
    flushDatabase();
  }
  return { ok: true, order: db.getJbOrder(order.id) };
}

/** Tagihan lama dibuat di gateway pembeli sendiri, jadi lunasnya bukan pembayaran ke owner. */
const isLegacyInstanceOrder = (order) => order.method === 'auto' && order.gatewayVia === 'instance';

/** Tangani webhook pembayaran khusus order jadibot. */
export async function handleJadibotWebhook({ event, api, manager, now = Date.now(), payload, signature } = {}) {
  manager = manager || getJadibotRuntime()?.manager;
  if (!event?.refId) return { ok: false, error: 'INVALID_EVENT' };
  const order = db.findJbOrderByRef(event.refId);
  if (!order) return { ok: false, error: 'ORDER_NOT_FOUND' };

  if (isLegacyInstanceOrder(order)) return { ok: false, error: 'ORDER_NOT_PENDING', order };
  if (payload !== undefined && signature !== undefined) {
    const secret = config.payment.webhook.secret || '';
    if (!secret || !verifyWebhookSignature(payload, signature, secret)) return { ok: false, error: 'INVALID_SIGNATURE', order };
  }

  const status = String(event.status || '').toLowerCase();
  if (FAILED_STATUSES.has(status)) {
    if (order.status === 'PENDING') {
      db.updateJbOrder(order.id, { status: 'CANCELED', canceledAt: now });
      flushDatabase();
    }
    return { ok: true, handled: status, order: db.getJbOrder(order.id) };
  }
  if (!PAID_STATUSES.has(status)) return { ok: true, handled: 'pending' };

  // Validasi nominal: harga harus sama dengan nominal bayar (price) atau amount.
  const amountOk = await verifyPaidAmount(event, order, api);
  if (!amountOk) {
    return { ok: false, error: 'AMOUNT_MISMATCH', order };
  }
  if (order.status === 'PAID') return { ok: true, duplicate: true, order };

  // Catat kelebihan bayar agar tidak hilang dari laporan komisi/rekonsiliasi.
  const expectedHarga = Number(order.harga || 0);
  const paidNominal = Number(event.price ?? event.amount);
  if (Number.isFinite(paidNominal) && paidNominal > expectedHarga) {
    db.updateJbOrder(order.id, { overpaid: paidNominal - expectedHarga, paidAmount: paidNominal });
  }

  const result = await applyPaidOrder(order, { manager, now });
  return { ...result, handled: 'paid' };
}

export async function confirmManualOrder(orderId, { manager, now = Date.now(), by = '' } = {}) {
  manager = manager || getJadibotRuntime()?.manager;
  const order = db.getJbOrder(orderId);
  if (!order) return { ok: false, error: 'Order tidak ditemukan.' };
  if (order.status === 'PAID') return { ok: true, duplicate: true, order };
  if (order.status !== 'PENDING') return { ok: false, error: `Order sudah ${order.status}.` };
  // Bukti harus tersimpan di disk (proofPath), bukan hanya penanda tipe.
  if (!order.proofPath || !order.bukti) return { ok: false, error: 'Bukti pembayaran belum dikirim user.' };
  db.updateJbOrder(order.id, { confirmedBy: String(by || '') });
  const result = await applyPaidOrder(order, { manager, now });
  if (result.ok) flushDatabase();
  return result.ok ? { ok: true, order: result.order } : result;
}

export async function rejectManualOrder(orderId, { manager, now = Date.now(), reason = 'Ditolak admin.', by = '' } = {}) {
  manager = manager || getJadibotRuntime()?.manager;
  const order = db.getJbOrder(orderId);
  if (!order) return { ok: false, error: 'Order tidak ditemukan.' };
  if (!['PENDING', 'PAID'].includes(order.status)) return { ok: false, error: `Order sudah ${order.status}.` };
  if (order.status === 'PAID') return { ok: false, error: 'Order sudah PAID dan tidak bisa ditolak.' };
  db.updateJbOrder(order.id, { status: 'REJECTED', rejectedAt: now, rejectReason: reason, rejectedBy: String(by || '') });
  flushDatabase();
  await notifyUser(manager, order.ownerJid, `❌ Pembayaran manual order *${order.id}* ditolak. Alasan: ${reason}`);
  return { ok: true, order: db.getJbOrder(order.id) };
}

/** Cron masa aktif: peringatan H-3/H-1, tutup instance expired, nonaktifkan add-on store. */
export async function checkJadibotExpiry({ manager, now = Date.now(), logger } = {}) {
  let closed = 0;
  let warned = 0;
  let expiredOrders = 0;
  // Order PENDING (manual maupun otomatis) lewat 24 jam ditandai EXPIRED.
  for (const order of db.listJbOrders()) {
    if (order.status !== 'PENDING') continue;
    const age = now - Number(order.createdAt || order.waktu || 0);
    if (age <= PENDING_ORDER_TTL_MS) continue;
    db.updateJbOrder(order.id, { status: 'EXPIRED', expiredAt: now });
    expiredOrders += 1;
    if (order.method === 'manual') {
      await notifyUser(
        manager,
        order.ownerJid,
        `⌛ Order *${order.id}* kedaluwarsa karena bukti/konfirmasi belum diterima dalam 24 jam. Buat order baru.`
      );
    }
  }
  if (expiredOrders) flushDatabase();
  for (const record of db.listJbInstances()) {
    try {
      if (['ACTIVE', 'TRIAL'].includes(record.status)) {
        const expiresAt = Number(record.expiresAt || 0);
        const left = expiresAt - now;
        if (left <= 0) {
          await manager?.expireInstance?.(record.key, now);
          await notifyUser(manager, record.ownerJid, `⏰ Masa aktif bot *${record.number || record.key}* sudah habis. Perpanjang paket untuk menyalakan lagi.`);
          closed += 1;
        } else {
          const days = Math.ceil(left / DAY_MS);
          if (days <= 3 && days > 1 && !record.warned3) {
            db.setJbInstance(record.key, { warned3: now });
            await notifyUser(manager, record.ownerJid, `⚠️ Masa aktif bot *${record.number || record.key}* akan habis dalam ${days} hari.`);
            warned += 1;
          }
          if (left <= DAY_MS && !record.warned1) {
            db.setJbInstance(record.key, { warned1: now });
            await notifyUser(manager, record.ownerJid, `⚠️ Masa aktif bot *${record.number || record.key}* akan habis dalam 1 hari.`);
            warned += 1;
          }
        }
      }
      if (record.storeActive && Number(record.storeExpiresAt || 0) <= now) {
        db.setJbInstance(record.key, { storeActive: false });
        await notifyUser(manager, record.ownerJid, `ℹ️ Add-on Store untuk *${record.number || record.key}* sudah berakhir. Bot tetap berjalan, fitur toko nonaktif.`);
      }
    } catch (error) {
      logger?.warn?.({ error: error.message, key: record.key }, 'jadibot: gagal cek masa aktif');
    }
  }
  manager?.purgeSessions?.(now);
  return { closed, warned, expiredOrders };
}

/** Polling cadangan untuk order otomatis bila webhook belum masuk. */
export async function pollPendingJbOrders({ api, manager, logger, now = Date.now() } = {}) {
  manager = manager || getJadibotRuntime()?.manager;
  let checked = 0;
  let paid = 0;
  for (const order of db.listJbOrders()) {
    if (order.status !== 'PENDING' || order.method !== 'auto' || !order.payment_ref || isLegacyInstanceOrder(order)) continue;
    // Order lewat 24 jam tidak dipolling lagi (ditandai EXPIRED oleh checkJadibotExpiry).
    if (now - Number(order.createdAt || 0) > PENDING_ORDER_TTL_MS) continue;
    if (typeof api?.transaction !== 'function') break;
    checked += 1;
    try {
      const response = await getBill(api, order.payment_ref);
      const data = unwrapData(response);
      const status = String(data.status || '').toLowerCase();
      if (!PAID_STATUSES.has(status)) continue;
      const toNum = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
      const apiPrice = toNum(data.price);
      const apiAmount = toNum(data.amount);
      const amountOk =
        apiPrice !== null ? apiPrice === Number(order.harga) : apiAmount !== null && apiAmount >= Number(order.harga);
      if (!amountOk) continue;
      const expectedHarga = Number(order.harga || 0);
      const paidNominal = apiPrice !== null ? apiPrice : apiAmount;
      if (Number.isFinite(paidNominal) && paidNominal > expectedHarga) {
        db.updateJbOrder(order.id, { overpaid: paidNominal - expectedHarga, paidAmount: paidNominal });
      }
      const result = await applyPaidOrder(order, { manager, now });
      if (result.ok && !result.duplicate) paid += 1;
    } catch (error) {
      logger?.debug?.({ error: error?.message, orderId: order.id }, 'jadibot: polling order gagal');
    }
  }
  return { checked, paid };
}

export { formatRupiah, FLOW_HARI };
