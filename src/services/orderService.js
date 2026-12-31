import config from '../../config.js';
import { makeRefId } from '../helpers.js';
import { buildNote, buildCart } from './catalogForm.js';
import { unwrapData } from '../sekalipay.js';
import { estimateTotal, getRequirements } from '../order.js';

/**
 * Layanan order: stock lock, ref_id idempoten, pembuatan transaksi POST /v1/trx.
 */

export function needsStockLock(row = {}) {
  return config.store.useStockLock && Number(row.stock) > 0;
}

export function legacyAliasesFromFields(fields = {}) {
  return {
    target: fields.target ?? '',
    zoneId: fields.zone_id ?? '',
    providerQty: fields.provider_qty ?? null
  };
}

export async function ensureLock(api, order) {
  if (!needsStockLock(order.row)) return null;
  if (order.lockToken) return order.lockToken;

  try {
    const response = await api.lockStock({
      itemId: order.row.id,
      quantity: order.quantity,
      durationSec: config.store.lockDurationSec
    });
    const lock = unwrapData(response);
    if (!lock?.lock_token) {
      throw Object.assign(new Error('lock_token kosong'), { code: 'LOCK_NOT_FOUND' });
    }
    order.lockToken = lock.lock_token;
    order.lockExpiresAt = lock.expires_at || null;
    return order.lockToken;
  } catch (error) {
    if (error.code === 'LOCK_NOT_REQUIRED') return null;
    throw error;
  }
}

export async function releaseLock(api, order) {
  const token = order?.lockToken;
  if (!token) return;
  order.lockToken = null;
  try {
    await api.releaseLock(token);
  } catch {
    // Lepas lock gagal: tidak perlu menghentikan flow.
  }
}

export function ensureRefId(order, prefix = 'WA') {
  if (!order.refId) order.refId = makeRefId(prefix);
  return order.refId;
}

/**
 * Verifikasi harga, stok, dan purchase_check terakhir tepat sebelum POST /v1/trx.
 * Mengembalikan { ok:false, code, message } bila harga/stok berubah setelah pembayaran.
 */
export async function verifyOrderBeforeSubmit(api, order = {}) {
  if (typeof api?.itemDetail !== 'function' || !order.row) return { ok: true };
  const row = order.row;
  const itemId = row.variantId ?? row.itemId ?? row.id;
  if (itemId === undefined || itemId === null || itemId === '') return { ok: true };
  const req = getRequirements(row);
  const quantity = Math.max(1, Number(order.quantity) || 1);
  const providerQty = Number(order.fields?.provider_qty ?? order.providerQty ?? 0);
  if (req.openDenom && (!Number.isFinite(providerQty) || providerQty <= 0)) return { ok: true };

  let data;
  try {
    data = unwrapData(
      await api.itemDetail(itemId, {
        quantity: 1,
        ...(req.openDenom ? { providerQty } : {})
      })
    );
  } catch {
    // Cek gagal (mis. API sibuk) tidak memblokir; gateway tetap punya validasi sendiri.
    return { ok: true };
  }
  if (!data || typeof data !== 'object') return { ok: true };

  const detailId = data.variant_id ?? data.variantId ?? data.id ?? data.item_id;
  if (detailId !== undefined && detailId !== null && String(detailId) !== String(itemId)) return { ok: true };

  if (data.purchase_check?.purchasable === false) {
    return {
      ok: false,
      code: 'NOT_PURCHASABLE',
      message: data.purchase_check?.message || 'Produk sedang tidak bisa dibeli saat ini. Dana kamu aman dan akan dicek admin.'
    };
  }
  if (data.stock !== undefined && data.stock !== null && Number(data.stock) < quantity) {
    return {
      ok: false,
      code: 'OUT_OF_STOCK',
      message: `Stok produk tidak mencukupi (tersisa ${Number(data.stock) || 0}, diminta ${quantity}). Dana kamu aman dan akan dicek admin.`
    };
  }

  const unitPrice = Number(data.price);
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) return { ok: true };
  const newTotal = req.openDenom
    ? estimateTotal({ ...row, price: unitPrice }, { ...order, price: unitPrice })
    : unitPrice * quantity;
  const expectedTotal = Number(order.orderPrice ?? order.total ?? estimateTotal(row, order) ?? 0);
  if (Number.isFinite(newTotal) && newTotal > 0 && expectedTotal > 0 && Math.abs(newTotal - expectedTotal) >= 1) {
    const code = newTotal > expectedTotal ? 'PRICE_INCREASED' : 'PRICE_CHANGED';
    return {
      ok: false,
      code,
      oldTotal: expectedTotal,
      newTotal,
      message:
        newTotal > expectedTotal
          ? `Harga produk naik dari Rp${expectedTotal} menjadi Rp${newTotal} sebelum order dibuat. Order ditahan; owner akan menghubungi kamu untuk selisih harga.`
          : `Harga produk berubah dari Rp${expectedTotal} menjadi Rp${newTotal} sebelum order dibuat. Order ditahan untuk dicek admin.`
    };
  }
  return { ok: true, detail: data, unitPrice, total: newTotal };
}

/**
 * Buat transaksi dengan lock dan ref yang sama bila diulang.
 * `save` dipanggil setiap state berubah agar ref/lock tersimpan.
 */
export async function submitOrder(api, order, { refId, save } = {}) {
  const ensure = (patch) => {
    if (save) save(patch);
  };

  if (refId) order.refId = refId;
  const finalRefId = ensureRefId(order);
  ensure({ refId: finalRefId });

  const verified = await verifyOrderBeforeSubmit(api, order);
  if (!verified.ok) {
    const error = new Error(verified.message);
    error.code = verified.code;
    error.oldTotal = verified.oldTotal;
    error.newTotal = verified.newTotal;
    throw error;
  }

  const lockToken = await ensureLock(api, order);
  if (lockToken) ensure({ lockToken: order.lockToken, lockExpiresAt: order.lockExpiresAt });

  const note = buildNote(order.row, order);
  const cart = buildCart(order.row, order, { quantity: order.quantity, inquiryToken: order.inquiryToken });
  const zoneId = cart.zone_id;
  const providerQty = cart.provider_qty;

  const result = await api.createOrder({
    refId: finalRefId,
    itemId: order.row.id,
    quantity: order.quantity,
    note,
    zoneId,
    providerQty,
    lockToken: order.lockToken || undefined,
    inquiryToken: order.inquiryToken || undefined
  });

  return { result, refId: finalRefId };
}

/**
 * Snapshot order yang aman disimpan ke database (tanpa data internal socket).
 */
export function orderSnapshot(order) {
  return {
    row: order.row,
    quantity: order.quantity,
    fields: order.fields || {},
    skippedFields: order.skippedFields || {},
    price: order.price,
    orderPrice: order.orderPrice,
    target: order.target || '',
    zoneId: order.zoneId || '',
    providerQty: order.providerQty ?? null,
    inquiry: order.inquiry || null,
    inquiryToken: order.inquiryToken || null,
    validation: order.validation || null
  };
}

export function orderFromSnapshot(snapshot = {}, extra = {}) {
  return {
    row: snapshot.row,
    quantity: snapshot.quantity || 1,
    fields: { ...(snapshot.fields || {}) },
    skippedFields: { ...(snapshot.skippedFields || {}) },
    price: snapshot.price ?? snapshot.row?.price ?? 0,
    orderPrice: snapshot.orderPrice ?? snapshot.price ?? snapshot.row?.price ?? 0,
    target: snapshot.target || snapshot.fields?.target || '',
    zoneId: snapshot.zoneId || snapshot.fields?.zone_id || '',
    providerQty: snapshot.providerQty ?? snapshot.fields?.provider_qty ?? null,
    inquiry: snapshot.inquiry || null,
    inquiryToken: snapshot.inquiryToken || null,
    validation: snapshot.validation || null,
    lockToken: null,
    lockExpiresAt: null,
    refId: null,
    submitting: false,
    paymentMode: null,
    autoStrategy: null,
    ...extra
  };
}
