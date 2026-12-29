/**
 * Add-on Store untuk jadibot. Data produk dipisah per instance_number,
 * sehingga instance lain tidak bisa membaca atau mengubah data ini.
 */
import db from '../../db.js';
import { makeRefId } from '../../helpers.js';

export function isStoreActive(instance, now = Date.now()) {
  if (!instance) return false;
  return Boolean(instance.storeActive) && Number(instance.storeExpiresAt || 0) > now;
}

export function listProducts(number) {
  return Object.values(db.getJbStoreProducts(number)).sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
}

export function getProduct(number, id) {
  return db.getJbStoreProducts(number)[String(id)] || null;
}

export function nextProductId(number) {
  return `P${listProducts(number).length + 1}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

export function addProduct(number, { nama, harga, stok = 0, kategori = 'Umum', gambar = '' } = {}) {
  const name = String(nama || '').trim();
  const price = Number(harga);
  const stock = Number(stok);
  if (!name) return { ok: false, error: 'Nama produk wajib diisi.' };
  if (!Number.isFinite(price) || price <= 0) return { ok: false, error: 'Harga harus angka lebih dari 0.' };
  if (!Number.isFinite(stock) || stock < 0) return { ok: false, error: 'Stok harus angka 0 atau lebih.' };
  const id = nextProductId(number);
  const product = db.setJbStoreProduct(number, id, {
    nama: name.slice(0, 60),
    harga: Math.round(price),
    stok: Math.floor(stock),
    kategori: String(kategori || 'Umum').trim().slice(0, 30) || 'Umum',
    gambar: String(gambar || '').trim().slice(0, 300),
    createdAt: Date.now()
  });
  return { ok: true, product };
}

export function editProduct(number, id, patch = {}) {
  const existing = getProduct(number, id);
  if (!existing) return { ok: false, error: 'Produk tidak ditemukan.' };
  const next = { ...existing };
  if (patch.nama !== undefined) next.nama = String(patch.nama).trim().slice(0, 60) || existing.nama;
  if (patch.harga !== undefined) {
    const price = Number(patch.harga);
    if (!Number.isFinite(price) || price <= 0) return { ok: false, error: 'Harga tidak valid.' };
    next.harga = Math.round(price);
  }
  if (patch.stok !== undefined) {
    const stock = Number(patch.stok);
    if (!Number.isFinite(stock) || stock < 0) return { ok: false, error: 'Stok tidak valid.' };
    next.stok = Math.floor(stock);
  }
  if (patch.kategori !== undefined) next.kategori = String(patch.kategori).trim().slice(0, 30) || next.kategori;
  if (patch.gambar !== undefined) next.gambar = String(patch.gambar).trim().slice(0, 300);
  const product = db.setJbStoreProduct(number, id, next);
  return { ok: true, product };
}

export function deleteProduct(number, id) {
  if (!getProduct(number, id)) return { ok: false, error: 'Produk tidak ditemukan.' };
  db.deleteJbStoreProduct(number, id);
  return { ok: true };
}

export function setKategori(number, id, kategori) {
  const value = String(kategori || '').trim();
  if (!value) return { ok: false, error: 'Kategori wajib diisi.' };
  return editProduct(number, id, { kategori: value.slice(0, 30) });
}

export function checkout(number, id, { buyer = '', qty = 1 } = {}) {
  const product = getProduct(number, id);
  if (!product) return { ok: false, error: 'Produk tidak ditemukan.' };
  const amount = Math.max(1, Math.floor(Number(qty) || 1));
  if (Number(product.stok) < amount) return { ok: false, error: `Stok tidak cukup. Sisa: ${product.stok}` };
  const updated = db.setJbStoreProduct(number, id, { ...product, stok: Number(product.stok) - amount });
  const order = db.addJbStoreOrder({
    id: makeRefId('JS'),
    instance_number: String(number),
    product_id: product.id,
    nama: product.nama,
    qty: amount,
    total: Number(product.harga) * amount,
    buyer: String(buyer || '').slice(0, 80),
    status: 'PENDING'
  });
  return { ok: true, order, product: updated };
}

export function totalStock(number) {
  return listProducts(number).reduce((sum, item) => sum + Number(item.stok || 0), 0);
}
