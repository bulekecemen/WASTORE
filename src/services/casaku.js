/**
 * Pembayaran lewat Casaku (https://casaku.id/docs): QRIS milik owner sendiri, dideteksi aplikasi Casaku di HP Android.
 * Uangnya masuk ke e-wallet owner, bukan ke saldo penyedia produk. Kuncinya disimpan di data/casaku.key, yang tidak
 * ikut cadangan dan tidak pernah dikirim ke halaman.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import config from '../../config.js';
import db, { flushDatabase } from '../db.js';
import { dbFilePath } from './backup.js';

const BASE = 'https://api.casaku.id';
const BILLS = 'casaku.tagihan';
const KEEP_MS = 7 * 86_400_000;
const MINUTE = 60_000;
export const CASAKU_CHANNEL = 'CASAKU_QRIS';
export const CASAKU_WEBHOOK_PATH = '/webhook/bayar';
/** Aplikasi penerima uang yang didukung Casaku: [package ID, nama]. */
export const CASAKU_APPS = [
  ['id.dana', 'DANA Bisnis'], ['com.gojek.gopaymerchant', 'GoPay Merchant'], ['com.shopeepay.merchant.id', 'Shopee Partner'], ['com.shopee.id', 'ShopeePay'], ['com.orderkuota.app', 'Order Kuota'], ['com.bca.msb', 'BCA Merchant'],
  ['id.co.bri.merchant', 'BRI Merchant'], ['id.bmri.livinmerchant', 'Livin Merchant (Mandiri)'], ['id.co.bni.merchant', 'BNI Merchant'], ['id.co.bankbsi.byond', 'BYOND (BSI)'], ['com.cimbedc', 'OCTO Merchant (CIMB)'], ['com.bankdki.jakone.merchant', 'JakOne Merchant'], ['com.bukalapak.android', 'Bukalapak']
];

const keyFile = () => path.join(path.dirname(dbFilePath()), 'casaku.key');
let cached = null;
export function readCasaku() {
  if (!cached) {
    try {
      cached = JSON.parse(fs.readFileSync(keyFile(), 'utf8'));
    } catch {
      cached = {};
    }
  }
  return { aktif: false, lisensi: '', qrId: '', aplikasi: 'id.dana', rahasia: '', webhook: 0, alih: 0, alasan: '', ...cached };
}
export function writeCasaku(patch) {
  const next = { ...readCasaku(), ...patch };
  const file = keyFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
  cached = next;
  return next;
}
export const casakuActive = () => {
  const state = readCasaku();
  return Boolean(state.aktif && state.lisensi && state.qrId);
};

class CasakuError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let fetcher = null;
/** Hanya untuk tes. */
export const setCasakuFetcher = (fn) => { fetcher = fn; cached = null; };

export async function casakuRequest(route, body, state = readCasaku(), timeoutMs = 20_000) {
  let res;
  try {
    res = await (fetcher || globalThis.fetch)(`${BASE}${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { Accept: 'application/json', 'x-license-key': state.lisensi, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    throw new CasakuError('Casaku tidak bisa dihubungi.', error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR');
  }
  const json = await res.json().catch(() => null);
  const status = Number(json?.status);
  if (!res.ok || !json || (status >= 400 && status < 600)) {
    const failed = res.ok ? status || 502 : res.status;
    throw new CasakuError(String(json?.message || `HTTP ${failed}`).slice(0, 200), failed >= 500 ? 'HTTP_5XX' : `CASAKU_${failed}`, failed);
  }
  return json.data ?? {};
}

const bills = () => {
  const value = db.getSetting(BILLS);
  return value && typeof value === 'object' ? value : {};
};
const saveBill = (ref, bill) => {
  const keep = Object.entries(bills()).filter(([, item]) => Date.now() - item.at < KEEP_MS);
  db.setSetting(BILLS, { ...Object.fromEntries(keep), [ref]: bill });
  flushDatabase();
};
export const isCasakuBill = (ref) => Object.hasOwn(bills(), String(ref));
export const refOfTransaction = (id) => Object.entries(bills()).find(([, bill]) => bill.id === String(id))?.[0] || '';

/** Sama bentuknya dengan jawaban penyedia: `price` = nominal yang diminta, `amount` = yang dibayar, termasuk kode unik. */
const asInvoice = (ref, bill, status) => ({ data: { ref_id: ref, status, price: bill.harga, amount: bill.bayar, fees: bill.bayar - bill.harga, qr_string: bill.qr, payment_code: 'QRIS', expired_at: new Date(bill.sampai).toISOString() } });

const creating = new Map();
async function create(ref, amount) {
  const state = readCasaku();
  const minutes = Math.min(1440, Math.max(5, Math.ceil(config.payment.pollTimeoutMs / MINUTE)));
  const at = Date.now();
  // Kode unik membuat setiap nominal berbeda, sehingga pembayaran tidak tertukar antar pembeli.
  const data = await casakuRequest('/api/generate/v2/qris', { paymentMethod: 'qris', qr_id: state.qrId, amount, packageIds: [state.aplikasi], qrType: 'dynamic', useQris: true, useUniqueCode: true, expiredInMinutes: minutes }, state, 12_000);
  const paid = Number(data.totalAmount);
  if (!data.transactionId || !data.qr_string || !Number.isFinite(paid) || paid < amount) throw new CasakuError('Jawaban Casaku tidak lengkap.', 'HTTP_5XX', 502);
  const bill = { id: String(data.transactionId), harga: amount, bayar: paid, qr: String(data.qr_string), at, sampai: at + minutes * MINUTE };
  saveBill(ref, bill);
  return asInvoice(ref, bill, 'pending');
}

// ---------- Cadangan: QRIS penyedia dipakai saat Casaku bermasalah ----------
const REST_MS = MINUTE;
const LINK_WAIT_MS = 700;
const CHECK_MS = 30_000;
let restUntil = 0;
let lastCheck = { at: 0, ok: true };
let onSwitch = null;
/** `fn(alasan)` mengabari owner. Diisi paymentService. */
export const setSwitchNotifier = (fn) => { onSwitch = fn; };
export const resetCasakuHealth = () => { restUntil = 0; lastCheck = { at: 0, ok: true }; };

export function noteSwitch(reason) {
  const text = String(reason || 'tidak bisa dihubungi').slice(0, 200);
  // Tidak ditulis ke berkas pada setiap pembeli selama gangguan yang sama.
  const state = readCasaku();
  if (state.alasan !== text || Date.now() - state.alih > MINUTE) writeCasaku({ alih: Date.now(), alasan: text });
  onSwitch?.(text);
}
/** Dokumentasi tidak merinci jawabannya, jadi hanya tanda mati yang jelas yang dianggap mati. */
const saysOffline = (data) => {
  const list = Array.isArray(data) ? data : Array.isArray(data?.devices) ? data.devices : null;
  const off = (item) => item?.online === false || item?.isOnline === false || item?.is_online === false || item?.active === false || String(item?.status ?? '').toLowerCase() === 'offline';
  return list ? !list.length || list.every(off) : off(data);
};
/** Casaku siap menerima pembayaran: aktif, tidak baru saja gagal, dan HP pendeteksinya menyala. */
export async function casakuUsable() {
  if (!casakuActive()) return false;
  const at = Date.now();
  if (at < restUntil) return false;
  if (at - lastCheck.at < CHECK_MS) return lastCheck.ok;
  let reason = '';
  try {
    if (saysOffline(await casakuRequest('/api/device/check', null, readCasaku(), 6000))) reason = 'HP dengan aplikasi Casaku sedang mati atau tidak tersambung internet';
  } catch (error) {
    reason = error.message;
  }
  lastCheck = { at, ok: !reason };
  if (reason) noteSwitch(reason);
  return !reason;
}

/**
 * Buat tagihan pembeli. `code` CASAKU_CHANNEL memakai Casaku, dan pindah ke QRIS penyedia (`fallback`) bila gagal.
 * QR Casaku yang gagal dibuat tidak pernah dilihat pembeli, jadi tidak ada yang bisa membayar dua kali.
 */
export async function createBill(api, { refId, code, amount, fallback = config.payment.auto.customerTopup.defaultChannel }) {
  if (code !== CASAKU_CHANNEL) return providerBill(api, { refId, code, amount });
  try {
    return await createCasaku(refId, amount);
  } catch (error) {
    restUntil = Date.now() + REST_MS;
    noteSwitch(error.message);
    if (!config.sekalipay.apiKey) throw error;
    return providerBill(api, { refId, code: fallback, amount });
  }
}

const hasLink = (response) => {
  const data = response?.data && typeof response.data === 'object' ? response.data : response || {};
  return Boolean(data.qr_link || data.payment_link || data.payment_url);
};
/** Tagihan penyedia bisa sudah jadi sebelum QR-nya siap. Tunggu sebentar dengan ref yang sama, jangan buat tagihan baru. */
async function providerBill(api, request) {
  let response = await api.topupBalance(request);
  for (let left = 3; left && !hasLink(response) && typeof api.transaction === 'function'; left -= 1) {
    await new Promise((resolve) => setTimeout(resolve, LINK_WAIT_MS));
    const next = await api.transaction(request.refId).catch(() => null);
    if (hasLink(next)) response = next;
  }
  return response;
}

/** Ref yang sama tidak membuat tagihan kedua. */
async function createCasaku(refId, amount) {
  const known = bills()[refId];
  if (known && known.sampai > Date.now()) return asInvoice(refId, known, 'pending');
  if (!creating.has(refId)) creating.set(refId, create(refId, Math.ceil(Number(amount))).finally(() => creating.delete(refId)));
  return creating.get(refId);
}

/** Status tagihan. Tagihan lama tetap diperiksa di tempat ia dibuat, walaupun metodenya sudah diganti. */
export async function getBill(api, refId) {
  const bill = bills()[refId];
  if (!bill) return api.transaction(refId);
  const data = await casakuRequest('/api/generate/check-status', { transactionId: bill.id });
  const status = { paid: 'paid', success: 'paid', cancel: 'canceled', expired: 'expired' }[String(data.status).toLowerCase()] || 'pending';
  return asInvoice(refId, bill, status);
}

export const casakuChannel = () => ({ service: CASAKU_CHANNEL, name: 'QRIS', type: 'QRIS', minimum: 1, maximum: 0, feeFlat: 0, feePercentage: 0, status: 'on' });

let onPaid = null;
/** `fn(refId)` memeriksa satu tagihan sekarang. Diisi paymentService. */
export const setBillChecker = (fn) => { onPaid = fn; };

/** Kabar lunas dari Casaku. HMAC-SHA256 atas isi mentah; statusnya tetap dibaca ulang lewat API. */
export function receiveCasaku(raw, signature, logger = null) {
  const secret = readCasaku().rahasia;
  const expected = Buffer.from(secret ? crypto.createHmac('sha256', secret).update(raw).digest('hex') : '');
  const given = Buffer.from(String(signature || '').trim().replace(/^sha256=/i, '').toLowerCase());
  if (!secret || expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return { status: 401, body: { error: 'Invalid signature' } };
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return { status: 400, body: { error: 'Invalid payload' } };
  }
  writeCasaku({ webhook: Date.now() });
  const ref = refOfTransaction(body?.transactionId);
  if (ref && onPaid) void Promise.resolve().then(() => onPaid(ref)).catch((error) => logger?.warn?.({ refId: ref, error: error?.message }, 'Casaku: tagihan gagal diperiksa'));
  return { status: 200, body: { status: 'ok' } };
}
