/**
 * Harga jual Store Topup = harga penyedia + keuntungan (persen), sama untuk chat dan web.
 * Pembeli membayar harga jual ke saldo, lalu pesanan hanya memotong harga penyedia; selisihnya tetap di saldo.
 */
import db from '../db.js';
import { isPostpaidProduct } from './catalogForm.js';
import { runInScope } from './scope.js';

const KEY = 'topup.untung';
export const DEFAULT_MARGIN = 5;
export const MAX_MARGIN = 100;

/** Keuntungan dalam persen. */
export function getMargin() {
  const value = runInScope(null, () => db.getSetting(KEY));
  return typeof value === 'number' && value >= 0 && value <= MAX_MARGIN ? value : DEFAULT_MARGIN;
}
export const setMargin = (percent) => runInScope(null, () => db.setSetting(KEY, percent));

/** Dikurangi sedikit supaya sisa hitungan desimal tidak membulatkan naik satu rupiah. */
export const roundUp = (value) => Math.ceil(value - 1e-6);

export function sellPrice(cost) {
  const value = Number(cost) * (1 + getMargin() / 100);
  // Harga per unit yang sangat kecil (misalnya likes) tidak dibulatkan ke rupiah supaya tidak melonjak.
  return Number(cost) >= 100 ? roundUp(value) : Math.ceil(value * 100 - 1e-6) / 100;
}

/** Produk isi nominal dan pascabayar: keuntungan dihitung dari total, bukan dari harga di katalog. */
export const pricedByTotal = (row = {}) => Boolean(row.providerMeta?.openDenom) || (row.requiredFields || []).some((field) => String(field.key).toLowerCase() === 'provider_qty') || isPostpaidProduct(row);

/** Semua harga yang keluar dari katalog sudah menjadi harga jual. */
export function withSellPrices(api) {
  const items = api.items.bind(api);
  const itemDetail = api.itemDetail.bind(api);
  const byTotal = new Set();
  const sell = (price) => (price === undefined || price === null || !Number.isFinite(Number(price)) ? price : sellPrice(price));
  api.items = async (options) =>
    (await items(options)).map((row) => {
      if (!pricedByTotal(row)) return { ...row, price: sell(row.price) };
      byTotal.add(String(row.id));
      return row;
    });
  api.itemDetail = async (id, options = {}) => {
    const response = await itemDetail(id, options);
    const nested = response?.data && typeof response.data === 'object' && !Array.isArray(response.data);
    const data = nested ? response.data : response;
    if (!data || typeof data !== 'object' || byTotal.has(String(id)) || (options.providerQty !== undefined && options.providerQty !== null)) return response;
    const sold = { ...data, price: sell(data.price) };
    return nested ? { ...response, data: sold } : sold;
  };
  return api;
}

/** Catatan nominal untuk pesanan yang baru dibuat. `cost` dari jawaban penyedia bila ada. */
export function orderMoney(order, data = {}) {
  const total = roundUp(Number(order.orderPrice) || 0);
  if (!total) return {};
  const cost = Number(data.amount);
  return { total, modal: Number.isFinite(cost) && cost > 0 && cost <= total ? cost : Math.round(total / (1 + getMargin() / 100)) };
}

/** Jawaban penyedia berisi harga modal. Ganti dengan yang dibayar pembeli sebelum ditampilkan. */
export function buyerView(data) {
  const record = data?.ref_id ? db.getOrder(data.ref_id) : null;
  if (!record?.total) return data;
  return { ...data, amount: record.total, ...(Array.isArray(data.items) ? { items: data.items.map((item) => ({ ...item, price: undefined })) } : {}) };
}

const DONE = new Set(['completed', 'success', 'succeeded', 'done']);
/** Keuntungan dari pesanan yang selesai sejak `since`. */
export const profitSince = (since) => db.listOrders().filter((order) => order.total && order.modal && Number(order.createdAt) >= since && DONE.has(String(order.lastStatus || order.status).toLowerCase())).reduce((sum, order) => sum + order.total - order.modal, 0);
