/**
 * Handler pesan untuk nomor jadibot. Terpisah total dari handler bot utama:
 * pesan instance tidak pernah diteruskan ke plugin bot utama.
 */
import config from '../../../config.js';
import db from '../../db.js';
import { formatRupiah, getText, truncate } from '../../helpers.js';
import * as store from './store.js';

const STORE_COMMANDS = new Set([
  'store',
  'tambahproduk',
  'editproduk',
  'hapusproduk',
  'daftarproduk',
  'setkategori',
  'checkout',
  'stok'
]);

function formatDate(ts) {
  if (!ts) return '-';
  return new Date(Number(ts)).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function parsePipeArgs(rest = '') {
  return String(rest || '')
    .split('|')
    .map((item) => item.trim());
}

export function instanceMenuText(record, now = Date.now()) {
  const prefix = record.prefix || config.jadibot?.prefix || '!';
  const active = store.isStoreActive(record, now);
  const left = Math.max(0, Number(record.expiresAt || 0) - now);
  const days = Math.ceil(left / 86_400_000);
  return [
    `🤖 *${config.bot.name} — Bot Instance*`,
    `Nomor: *${record.number || record.key}*`,
    `Status: *${record.status}* • sisa ${days} hari`,
    `Store add-on: ${active ? '✅ aktif' : '❌ nonaktif'}`,
    '',
    '*Perintah:*',
    `• ${prefix}menu — menu ini`,
    `• ${prefix}bantuan — bantuan`,
    `• ${prefix}store — katalog produk`,
    `• ${prefix}daftarproduk — daftar produk (pemilik)`,
    `• ${prefix}tambahproduk nama | harga | stok | kategori | gambar`,
    `• ${prefix}editproduk <id> nama=.. | harga=.. | stok=.. | kategori=..`,
    `• ${prefix}hapusproduk <id>`,
    `• ${prefix}setkategori <id> <kategori>`,
    `• ${prefix}checkout <id> [jumlah]`,
    `• ${prefix}stok — ringkasan stok`,
    '',
    `Masa aktif sampai: ${formatDate(record.expiresAt)} WIB`
  ].join('\n');
}

export function handleInstanceCommand({ record, message, reply, now = Date.now() } = {}) {
  const text = String(getText(message) || '').trim();
  if (!text) return false;
  const prefix = record.prefix || config.jadibot?.prefix || '!';
  const match = text.match(/^[.*?!$#/]([a-z0-9]+)(?:\s+([\s\S]*))?$/i);
  const cmd = match ? match[1].toLowerCase() : text.toLowerCase();
  const rest = match ? String(match[2] || '').trim() : '';

  if (['menu', 'start', 'help', 'bantuan'].includes(cmd)) {
    reply(instanceMenuText(record, now));
    return true;
  }

  if (!STORE_COMMANDS.has(cmd)) return false;

  if (!store.isStoreActive(record, now)) {
    reply('ℹ️ Add-on *Store* belum aktif atau sudah berakhir. Bot tetap berjalan; beli/perpanjang add-on lewat chat bot utama.');
    return true;
  }

  const number = record.number || record.key;
  if (cmd === 'store') {
    const products = store.listProducts(number);
    if (!products.length) {
      reply('🛒 Toko masih kosong. Pemilik bisa menambah produk dengan *!tambahproduk nama | harga | stok | kategori*.');
      return true;
    }
    const lines = products
      .slice(0, 30)
      .map((item) => `• *${item.id}* ${truncate(item.nama, 40)} — ${formatRupiah(item.harga)} (stok ${item.stok}) [${item.kategori}]`);
    reply(`🛒 *Katalog Toko*\n\n${lines.join('\n')}\n\nCheckout: *${prefix}checkout <id> [jumlah]*`);
    return true;
  }

  if (cmd === 'daftarproduk') {
    const products = store.listProducts(number);
    if (!products.length) {
      reply('📦 Belum ada produk.');
      return true;
    }
    const lines = products.map(
      (item, index) =>
        `${index + 1}. *${item.id}* ${truncate(item.nama, 40)} | ${formatRupiah(item.harga)} | stok ${item.stok} | ${item.kategori}${item.gambar ? ' | gambar: ada' : ''}`
    );
    reply(`📦 *Daftar Produk (${products.length})*\n\n${lines.join('\n')}`);
    return true;
  }

  if (cmd === 'tambahproduk') {
    const [nama, harga, stok, kategori, gambar] = parsePipeArgs(rest);
    const result = store.addProduct(number, { nama, harga, stok: stok === undefined || stok === '' ? 0 : stok, kategori, gambar });
    reply(result.ok ? `✅ Produk *${result.product.nama}* ditambahkan. ID: *${result.product.id}*` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'editproduk') {
    const [id, ...parts] = rest.split(/\s+/);
    if (!id) {
      reply(`Gunakan: *${prefix}editproduk <id> nama=.. | harga=.. | stok=.. | kategori=..*`);
      return true;
    }
    const joined = rest.slice(id.length).trim();
    const patch = {};
    for (const piece of joined.split('|').map((item) => item.trim()).filter(Boolean)) {
      const idx = piece.indexOf('=');
      if (idx < 1) continue;
      const key = piece.slice(0, idx).trim().toLowerCase();
      const value = piece.slice(idx + 1).trim();
      if (['nama', 'harga', 'stok', 'kategori', 'gambar'].includes(key)) patch[key] = value;
    }
    if (!Object.keys(patch).length) {
      reply('❌ Tidak ada field yang diubah. Contoh: *!editproduk P1-A1BC harga=25000 | stok=10*');
      return true;
    }
    const result = store.editProduct(number, id, patch);
    reply(result.ok ? `✅ Produk *${result.product.id}* diperbarui.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'hapusproduk') {
    if (!rest) {
      reply(`Gunakan: *${prefix}hapusproduk <id>*`);
      return true;
    }
    const result = store.deleteProduct(number, rest.split(/\s+/)[0]);
    reply(result.ok ? `✅ Produk *${rest.split(/\s+/)[0]}* dihapus.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'setkategori') {
    const [id, ...kategori] = rest.split(/\s+/);
    if (!id || !kategori.length) {
      reply(`Gunakan: *${prefix}setkategori <id> <kategori>*`);
      return true;
    }
    const result = store.setKategori(number, id, kategori.join(' '));
    reply(result.ok ? `✅ Kategori produk *${result.product.id}* menjadi *${result.product.kategori}*.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'checkout') {
    const [id, qty] = rest.split(/\s+/);
    if (!id) {
      reply(`Gunakan: *${prefix}checkout <id> [jumlah]*`);
      return true;
    }
    const sender = message?.key?.participant || message?.key?.remoteJid || '';
    const result = store.checkout(number, id, { buyer: String(sender).split('@')[0], qty });
    reply(
      result.ok
        ? `✅ Checkout berhasil.\nOrder: *${result.order.id}*\nProduk: *${result.order.nama}* x${result.order.qty}\nTotal: *${formatRupiah(result.order.total)}*\nSisa stok: ${result.product.stok}`
        : `❌ ${result.error}`
    );
    return true;
  }

  if (cmd === 'stok') {
    const products = store.listProducts(number);
    const lines = products.length
      ? products.map((item) => `• *${item.id}* ${truncate(item.nama, 30)}: ${item.stok}`).join('\n')
      : 'Belum ada produk.';
    reply(`📊 *Stok Toko*\n\n${lines}\n\nTotal stok: *${store.totalStock(number)}*`);
    return true;
  }

  return false;
}

export function findInstanceRecord(ownerJid) {
  const key = String(ownerJid || '').replace(/@.*/, '').replace(/\D/g, '');
  return db.getJbInstance(key) || db.findJbInstanceByNumber(key);
}
