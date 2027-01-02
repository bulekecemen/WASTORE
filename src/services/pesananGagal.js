/** Pesanan yang sudah dibayar pembeli tetapi gagal di penyedia: alasan, pengecekan akun, dan syarat proses ulang. */
import { isValidationInputError, toUserMessage } from '../errors.js';
import { unwrapData } from '../sekalipay.js';
import { getFormRequirements } from './catalogForm.js';

const FAILED = new Set(['failed', 'canceled', 'cancelled', 'refunded', 'expired']);
const lower = (value) => String(value ?? '').toLowerCase();
export const isFailedStatus = (status) => FAILED.has(lower(status));
/** Ditolak sebelum saldo dipotong dan biasanya pulih sendiri, jadi aman dicoba lagi dengan ref yang sama. */
export const WAIT_CODES = new Set(['BALANCE_IS_INSUFFICIENT', 'PRODUCT_TEMPORARILY_UNAVAILABLE', 'RATE_LIMIT_EXCEEDED', 'HTTP_429', 'MAX_ACTIVE_LOCKS_REACHED']);
export const WAIT_MAX_MS = 6 * 3_600_000;

// Hasil H2H berada di samping `data`, bukan di dalamnya.
const results = (payload) => [payload?.h2h_results, payload?.data?.h2h_results].find((list) => Array.isArray(list) && list.length) || [];

/** Alasan dari penyedia, tanpa nama penyedianya. Kosong bila tidak diberikan. */
export function failReason(payload) {
  for (const entry of results(payload)) {
    for (const item of [entry, ...(entry.units || [])]) {
      const sn = String(item.sn || '');
      const text = /^failed\s*:/i.test(sn) ? sn.replace(/^failed\s*:\s*/i, '') : lower(item.dispatch_status) === 'failed' ? item.log_message || item.dispatch_message || item.message || '' : '';
      if (text) return String(text).replace(/sekali\s*pay/gi, 'penyedia').replace(/\s+/g, ' ').trim().slice(0, 200);
    }
  }
  return '';
}
/** Sebagian unit sudah terkirim, jadi tidak boleh diproses ulang otomatis. */
export const hasDelivered = (payload) =>
  results(payload).some((entry) => Number(entry.delivered_units) > 0 || lower(entry.dispatch_status) === 'completed') || (unwrapData(payload).items || []).some((item) => item.product_license || item.licenses?.length);

/** Cek ID sebelum membayar. Hanya ID yang jelas salah yang ditolak; layanan cek yang mati tidak menghalangi. */
export async function checkAccount(api, order) {
  const target = order.fields?.target;
  if (!getFormRequirements(order.row).validationAvailable || !target || typeof api?.validateAccount !== 'function') return { ok: true, name: '' };
  try {
    const data = unwrapData(await api.validateAccount({ itemId: order.row.id, customerId: target, zoneId: order.fields.zone_id }));
    return { ok: true, name: String(data.display_name || data.customer_name || data.account_name || data.username || data.name || '').slice(0, 80), region: data.region || '' };
  } catch (error) {
    return isValidationInputError(error) ? { ok: false, message: toUserMessage(error) } : { ok: true, name: '' };
  }
}
