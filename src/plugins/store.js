import config from '../../config.js';
import {
  cleanDigits,
  formatRupiah,
  footerText,
  makeRefId,
  sendLongText,
  truncate
} from '../helpers.js';
import { getSession, setSession, updateSession, clearSession } from '../state.js';
import { toUserMessage } from '../errors.js';
import {
  buildNote,
  estimateTotal,
  formatTransaction,
  getProviderQtyBounds,
  getRequirements,
  isNeutralCheck,
  isOrderTerminal,
  purchaseCheckReason,
  refreshDetail,
  validateProviderQty,
  validateTargetInput,
  validateZoneInput
} from '../order.js';
import { unwrapData, isNotFoundError } from '../sekalipay.js';
import db from '../db.js';

const ORDER_KEY = (jid) => `order:${jid}`;
const VALIDATED_KEY = (jid) => `validated:${jid}`;
const INPUT_STEPS = new Set(['target', 'zone', 'provider_qty', 'quantity']);
const CANCEL_TEXT = /^(batal|cancel|batalkan)$/i;
const MENU_TEXTS = new Set(['menu', 'start', 'mulai']);
const RETRY_CODES = new Set(['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR']);
const LOCK_CODES = new Set([
  'LOCK_EXPIRED',
  'LOCK_MISMATCH',
  'LOCK_ALREADY_USED',
  'LOCK_RELEASED',
  'LOCK_NOT_FOUND',
  'MAX_ACTIVE_LOCKS_REACHED',
  'INSUFFICIENT_STOCK',
  'MINIMUM_ORDER_NOT_MET'
]);
const CONFIG_ERROR_CODES = new Set([
  'INVALID_API_KEY',
  'MISSING_API_KEY',
  'INVALID_IP',
  'ACCOUNT_MUST_BE_RESELLER',
  'THE_ACCOUNT_HAS_BEEN_SUSPENDED'
]);

export default {
  name: 'store',
  description: 'Katalog per kategori, pencarian, favorit, alur order lengkap, stock lock, dan hasil transaksi.',

  async onMessage(ctx, { text }) {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();
    const prefix = config.bot.prefix;

    if ([`${prefix}katalog`, '/katalog', 'katalog'].includes(lower)) {
      await showCategories(ctx);
      return true;
    }

    if ([`${prefix}favorit`, '/favorit', 'favorit'].includes(lower)) {
      await showFavorites(ctx);
      return true;
    }

    if (lower.startsWith(`${prefix}cari `) || lower.startsWith('/cari ') || lower.startsWith('cari ')) {
      const keyword = trimmed.slice(trimmed.indexOf(' ') + 1).trim();
      if (!keyword) {
        await ctx.sendText(`Contoh: ${prefix}cari pulsa`);
        return true;
      }
      await showProducts(ctx, { keyword });
      return true;
    }

    const key = ORDER_KEY(ctx.jid);
    const order = getSession(key);
    if (!order || !INPUT_STEPS.has(order.step)) return false;

    if (CANCEL_TEXT.test(lower)) {
      await cancelOrder(ctx);
      return true;
    }

    if (MENU_TEXTS.has(lower) || lower === `${prefix}menu` || lower === `${prefix}start` || lower === '/menu' || lower === '/start') {
      await releaseLock(ctx, order);
      clearSession(key);
      return false;
    }

    if (trimmed.startsWith(prefix) || trimmed.startsWith('/')) return false;

    await handleInput(ctx, order, trimmed);
    return true;
  },

  // Dipakai plugin lain (menu) untuk membuka katalog/favorit.
  async showCategories(ctx, page = 0) {
    return showCategories(ctx, page);
  },

  async showFavorites(ctx) {
    return showFavorites(ctx);
  },

  // Dipanggil saat user mengetik menu di tengah flow order: lepas lock & hapus state.
  async cancelForMenu(ctx) {
    const key = ORDER_KEY(ctx.jid);
    const order = getSession(key);
    if (!order) return;
    await releaseLock(ctx, order);
    clearSession(key);
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;

    if (id.startsWith('buy:')) {
      await startBuy(ctx, id.slice('buy:'.length));
      return true;
    }

    if (id.startsWith('view:')) {
      await showProduct(ctx, id.slice('view:'.length));
      return true;
    }

    if (id.startsWith('fav:toggle:')) {
      await toggleFavorite(ctx, id.slice('fav:toggle:'.length));
      return true;
    }

    if (id.startsWith('catalog:cat:')) {
      const parts = id.split(':');
      await showProducts(ctx, {
        category: decodeURIComponent(parts[2] || ''),
        page: Number(parts[3]) || 0
      });
      return true;
    }

    if (id.startsWith('catalog:cats:')) {
      await showCategories(ctx, Number(id.split(':')[2]) || 0);
      return true;
    }

    if (id.startsWith('catalog:search:')) {
      const parts = id.split(':');
      await showProducts(ctx, {
        keyword: decodeURIComponent(parts[2] || ''),
        page: Number(parts[3]) || 0
      });
      return true;
    }

    if (id === 'store:confirm') {
      await confirmOrder(ctx);
      return true;
    }

    if (id === 'store:cancel') {
      await cancelOrder(ctx);
      return true;
    }

    if (id === 'store:qty') {
      await askQuantity(ctx);
      return true;
    }

    if (id === 'store:back') {
      const key = ORDER_KEY(ctx.jid);
      const order = getSession(key);
      if (!order || order.submitting) return true;
      updateSession(key, { step: 'confirm' });
      await sendSummary(ctx, order);
      return true;
    }

    if (id === 'store:skip') {
      const key = ORDER_KEY(ctx.jid);
      const order = getSession(key);
      if (!order || !order.step) return true;
      order.targetSkipped = true;
      order.target = '';
      updateSession(key, { targetSkipped: true, target: '' });
      await continueOrder(ctx, order);
      return true;
    }

    if (id === 'store:recheck' || id === 'store:retry') {
      const key = ORDER_KEY(ctx.jid);
      const order = getSession(key);
      if (!order) {
        await ctx.sendText('Sesi order sudah berakhir. Ketik *menu* untuk mulai lagi.');
        return true;
      }
      if (order.submitting) {
        await ctx.sendText('Order sedang diproses, mohon tunggu...');
        return true;
      }
      await sendSummary(ctx, order);
      return true;
    }

    if (id === 'store:catalog') {
      await showCategories(ctx);
      return true;
    }

    return false;
  }
};

// ---------- Catalog ----------

function groupCategories(items) {
  const map = new Map();
  for (const item of items) {
    const category = item.category || 'Umum';
    if (!map.has(category)) map.set(category, []);
    map.get(category).push(item);
  }
  return map;
}

function stockLabel(row) {
  if (row.stock === null || row.stock === undefined) return 'Stok tersedia';
  if (Number(row.stock) <= 0) return 'Stok habis';
  return `Stok ${row.stock}`;
}

function productRow(row) {
  return {
    id: `buy:${row.id}`,
    title: truncate(row.displayName, 24),
    description: truncate(`${formatRupiah(row.price)} • ${stockLabel(row)} • ${row.orderProcess}`, 72)
  };
}

async function showCategories(ctx, page = 0) {
  try {
    const items = await ctx.api.items();
    if (!items.length) {
      await ctx.sendText('Katalog sedang kosong.');
      return;
    }

    const categories = [...groupCategories(items).entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const perPage = 9;
    const totalPages = Math.max(1, Math.ceil(categories.length / perPage));
    const safePage = Math.min(Math.max(page, 0), totalPages - 1);
    const slice = categories.slice(safePage * perPage, safePage * perPage + perPage);

    const rows = slice.map(([name, list]) => ({
      id: `catalog:cat:${encodeURIComponent(name)}:0`,
      title: truncate(name, 24),
      description: truncate(`${list.length} produk`, 72)
    }));

    if (safePage > 0) {
      rows.push({ id: `catalog:cats:${safePage - 1}`, title: '⬅️ Sebelumnya', description: 'Kategori sebelumnya' });
    }
    if (safePage < totalPages - 1) {
      rows.push({ id: `catalog:cats:${safePage + 1}`, title: '➡️ Berikutnya', description: `Kategori halaman ${safePage + 2}` });
    }

    await ctx.sendList({
      title: '🛒 Katalog Produk',
      body: `Pilih kategori. Total ${items.length} produk dalam ${categories.length} kategori.`,
      footer: footerText(),
      buttonText: 'Pilih Kategori',
      sections: [{ title: 'Kategori', rows: rows.slice(0, 10) }]
    });
  } catch (error) {
    ctx.logger?.warn?.(
      { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Gagal memuat katalog'
    );
    await ctx.sendText(`Gagal memuat katalog: ${toUserMessage(error)}`);
  }
}

async function showProducts(ctx, { category = '', keyword = '', page = 0 } = {}) {
  try {
    const items = await ctx.api.items();
    let list;
    let heading;
    let pageId;
    let emptyText;

    if (keyword) {
      const query = keyword.toLowerCase();
      list = items.filter((row) =>
        `${row.displayName} ${row.productName} ${row.variantName} ${row.category} ${row.sku || ''}`.toLowerCase().includes(query)
      );
      heading = `🔍 Hasil: ${keyword}`;
      pageId = (number) => `catalog:search:${encodeURIComponent(keyword)}:${number}`;
      emptyText = `Produk tidak ditemukan untuk *${keyword}*. Coba kata lain.`;
    } else {
      list = items.filter((row) => String(row.category) === String(category));
      heading = `🛒 ${category}`;
      pageId = (number) => `catalog:cat:${encodeURIComponent(category)}:${number}`;
      emptyText = 'Kategori ini belum punya produk.';
    }

    if (!list.length) {
      await ctx.sendButtons({
        title: 'Produk Tidak Ditemukan',
        body: emptyText,
        buttons: [
          { id: 'menu:catalog', text: '🛒 Kategori' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    const pageSize = Math.min(8, Math.max(1, config.sekalipay.pageSize || 8));
    const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
    const safePage = Math.min(Math.max(page, 0), totalPages - 1);
    const rows = list.slice(safePage * pageSize, safePage * pageSize + pageSize).map(productRow);

    if (safePage < totalPages - 1) {
      rows.push({
        id: pageId(safePage + 1),
        title: '➡️ Berikutnya',
        description: `Halaman ${safePage + 2} dari ${totalPages}`
      });
    }
    if (safePage > 0) {
      rows.push({
        id: pageId(safePage - 1),
        title: '⬅️ Sebelumnya',
        description: `Halaman ${safePage} dari ${totalPages}`
      });
    }

    await ctx.sendList({
      title: heading,
      body: `Halaman ${safePage + 1}/${totalPages} • ${list.length} produk`,
      footer: footerText(),
      buttonText: 'Pilih Produk',
      sections: [{ title: truncate(heading, 24), rows: rows.slice(0, 10) }]
    });
  } catch (error) {
    ctx.logger?.warn?.(
      { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
      'Gagal memuat produk'
    );
    await ctx.sendText(`Gagal memuat produk: ${toUserMessage(error)}`);
  }
}

async function showProduct(ctx, itemId) {
  try {
    const row = await findItem(ctx, itemId);
    if (!row) {
      await ctx.sendButtons({
        title: 'Produk Tidak Ditemukan',
        body: 'Produk tidak ditemukan atau katalog sudah berubah.',
        buttons: [
          { id: 'menu:catalog', text: '🛒 Katalog' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    const outOfStock = row.stock !== null && row.stock !== undefined && Number(row.stock) <= 0;
    const fav = db.isFavorite(ctx.jid, row.id);
    const lines = [
      `*${row.displayName}*`,
      '',
      `Kategori: ${row.category}`,
      `Harga: *${formatRupiah(row.price)}*`,
      `Stok: ${stockLabel(row)}`,
      `Proses: ${row.orderProcess}`
    ];
    if (row.sku) lines.push(`SKU: ${row.sku}`);
    if (row.validation?.available) lines.push('🔍 Cek ID tersedia sebelum order');
    if (row.orderProcess === 'manual') lines.push('⏳ Produk manual: diproses admin setelah order');
    if (row.sellerNote) lines.push('', `ℹ️ ${row.sellerNote}`);
    if (outOfStock) lines.push('', '❌ Stok sedang habis.');

    const buttons = [];
    if (!outOfStock) buttons.push({ id: `buy:${row.id}`, text: '🛒 Beli' });
    if (row.validation?.available) buttons.push({ id: `validate:${row.id}`, text: '🔍 Check ID' });
    buttons.push({ id: `fav:toggle:${row.id}`, text: fav ? '💔 Hapus Favorit' : '⭐ Favorit' });
    if (!buttons.length || (outOfStock && buttons.length < 3)) buttons.push({ id: 'menu:home', text: '🏠 Menu' });

    await ctx.sendButtons({
      title: `📦 ${truncate(row.displayName, 40)}`,
      body: lines.join('\n').slice(0, 1024),
      footer: footerText(),
      buttons: buttons.slice(0, 3)
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Gagal buka produk');
    await ctx.sendText(`Gagal membuka produk: ${toUserMessage(error)}`);
  }
}

async function showFavorites(ctx) {
  try {
    const items = await ctx.api.items();
    const favorites = db.listFavorites(ctx.jid);
    const list = favorites
      .map((id) => items.find((row) => String(row.id) === String(id)))
      .filter(Boolean);

    if (!list.length) {
      await ctx.sendButtons({
        title: '⭐ Favorit Saya',
        body: 'Belum ada produk favorit. Buka produk lalu tekan tombol ⭐ Favorit.',
        buttons: [
          { id: 'menu:catalog', text: '🛒 Katalog' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    await ctx.sendList({
      title: '⭐ Favorit Saya',
      body: 'Pilih produk favorit untuk membuka detail.',
      footer: footerText(),
      buttonText: 'Pilih Produk',
      sections: [{ title: 'Favorit', rows: list.slice(0, 10).map(productRow) }]
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code }, 'Gagal memuat favorit');
    await ctx.sendText(`Gagal memuat favorit: ${toUserMessage(error)}`);
  }
}

async function toggleFavorite(ctx, itemId) {
  try {
    const row = await findItem(ctx, itemId);
    const added = db.toggleFavorite(ctx.jid, itemId);
    await ctx.sendButtons({
      title: added ? '⭐ Ditambahkan ke Favorit' : '💔 Dihapus dari Favorit',
      body: row ? row.displayName : 'Produk',
      buttons: [
        { id: `view:${itemId}`, text: '📦 Lihat Produk' },
        { id: 'menu:favorites', text: '⭐ Favorit' },
        { id: 'menu:home', text: '🏠 Menu' }
      ]
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code }, 'Gagal ubah favorit');
    await ctx.sendText(`Gagal mengubah favorit: ${toUserMessage(error)}`);
  }
}

// ---------- Order flow ----------

async function findItem(ctx, itemId) {
  const items = await ctx.api.items();
  return items.find((row) => String(row.id) === String(itemId)) || null;
}

async function startBuy(ctx, itemId) {
  try {
    const row = await findItem(ctx, itemId);
    if (!row) {
      await ctx.sendText('Produk/variant tidak ditemukan. Silakan buka katalog lagi.');
      return;
    }

    if (row.stock !== null && row.stock !== undefined && Number(row.stock) <= 0) {
      await ctx.sendButtons({
        title: 'Stok Habis',
        body: `*${truncate(row.displayName, 60)}* sedang tidak tersedia.`,
        buttons: [
          { id: 'menu:catalog', text: '🛒 Katalog' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    const validated = getSession(VALIDATED_KEY(ctx.jid));
    const matched = validated && String(validated.itemId) === String(row.id) ? validated : null;

    const order = {
      row,
      step: null,
      quantity: Math.max(1, Number(config.sekalipay.defaultQuantity) || 1),
      target: matched?.customerId || '',
      targetSkipped: false,
      zoneId: matched?.zoneId || '',
      providerQty: null,
      price: row.price,
      check: null,
      refId: null,
      lockToken: null,
      lockExpiresAt: null,
      validation: matched?.result || null,
      submitting: false
    };

    // Bersihkan sisa lock dari order sebelumnya (jika ada).
    const previous = getSession(ORDER_KEY(ctx.jid));
    if (previous?.lockToken) await releaseLock(ctx, previous);

    setSession(ORDER_KEY(ctx.jid), order);
    await continueOrder(ctx, order);
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Gagal memilih produk');
    await ctx.sendText(`Gagal memilih produk: ${toUserMessage(error)}`);
  }
}

async function continueOrder(ctx, order) {
  const key = ORDER_KEY(ctx.jid);
  const row = order.row;
  const req = getRequirements(row);

  const targetMissing =
    req.needsTarget && !order.target && !(req.targetOptional && order.targetSkipped);

  if (targetMissing) {
    updateSession(key, { step: 'target' });
    await promptInput(ctx, {
      title: `📦 ${truncate(row.displayName, 40)}`,
      body: [
        `Harga: *${formatRupiah(order.price)}*`,
        '',
        `Kirim *${req.targetLabel}*.`,
        req.targetOptional ? 'Ketik *skip* jika tidak ada catatan.' : 'Ketik *batal* untuk membatalkan.'
      ].join('\n'),
      buttons: req.targetOptional
        ? [
            { id: 'store:skip', text: '⏭️ Lewati' },
            { id: 'store:cancel', text: '❌ Batal' }
          ]
        : [{ id: 'store:cancel', text: '❌ Batal' }]
    });
    return;
  }

  if (req.requiresZone && !order.zoneId) {
    updateSession(key, { step: 'zone' });
    await promptInput(ctx, {
      title: `📦 ${truncate(row.displayName, 40)}`,
      body: `Kirim *${req.zoneLabel}*.\nKetik *batal* untuk membatalkan.`,
      buttons: [{ id: 'store:cancel', text: '❌ Batal' }]
    });
    return;
  }

  if (req.openDenom && !order.providerQty) {
    const bounds = getProviderQtyBounds(row);
    const range = [];
    if (bounds.min !== null && bounds.min !== undefined) range.push(`min ${formatRupiah(bounds.min)}`);
    if (bounds.max !== null && bounds.max !== undefined) range.push(`maks ${formatRupiah(bounds.max)}`);
    if (Number(bounds.step) > 1) range.push(`kelipatan ${bounds.step}`);
    updateSession(key, { step: 'provider_qty' });
    await promptInput(ctx, {
      title: `📦 ${truncate(row.displayName, 40)}`,
      body: [
        `Kirim *${req.qtyLabel}*${range.length ? ` (${range.join(', ')})` : ''}.`,
        'Contoh: 10000',
        'Ketik *batal* untuk membatalkan.'
      ].join('\n'),
      buttons: [{ id: 'store:cancel', text: '❌ Batal' }]
    });
    return;
  }

  updateSession(key, { step: 'confirm' });
  await sendSummary(ctx, order);
}

async function promptInput(ctx, payload) {
  await ctx.sendButtons({
    ...payload,
    footer: footerText()
  });
}

async function handleInput(ctx, order, input) {
  const key = ORDER_KEY(ctx.jid);
  const row = order.row;
  const req = getRequirements(row);
  const value = String(input).trim();

  if (order.step === 'target') {
    if (req.targetOptional && value.toLowerCase() === 'skip') {
      order.target = '';
      order.targetSkipped = true;
      updateSession(key, { target: '', targetSkipped: true });
      await continueOrder(ctx, order);
      return;
    }

    const check = validateTargetInput(row, value);
    if (!check.ok) {
      await ctx.sendText(`${check.message}\nKirim ${req.targetLabel} lagi.`);
      return;
    }

    order.target = value;
    updateSession(key, { target: value });
    await continueOrder(ctx, order);
    return;
  }

  if (order.step === 'zone') {
    const check = validateZoneInput(value);
    if (!check.ok) {
      await ctx.sendText(`${check.message}\nKirim ${req.zoneLabel} lagi.`);
      return;
    }

    order.zoneId = value;
    updateSession(key, { zoneId: value });
    await continueOrder(ctx, order);
    return;
  }

  if (order.step === 'provider_qty') {
    if (!/^[\d.,\s]+$/.test(value)) {
      await ctx.sendText('Nominal tidak valid. Kirim angka saja, contoh: 10000');
      return;
    }

    const qty = Number(cleanDigits(value));
    const check = validateProviderQty(row, qty);
    if (!check.ok) {
      await ctx.sendText(`${check.message}\nKirim ${req.qtyLabel} lagi.`);
      return;
    }

    order.providerQty = qty;
    updateSession(key, { providerQty: qty });
    if (config.store.usePurchaseCheck) await refreshDetail(ctx.api, order);
    await continueOrder(ctx, order);
    return;
  }

  if (order.step === 'quantity') {
    if (!/^\d+$/.test(value)) {
      await ctx.sendText(`Jumlah tidak valid. Kirim angka bulat 1 - ${config.store.maxQuantity}.`);
      return;
    }

    const quantity = Number(value);
    if (quantity < 1 || quantity > config.store.maxQuantity) {
      await ctx.sendText(`Jumlah harus 1 - ${config.store.maxQuantity}.`);
      return;
    }

    order.quantity = quantity;
    updateSession(key, { quantity });
    if (config.store.usePurchaseCheck) await refreshDetail(ctx.api, order);
    updateSession(key, { step: 'confirm' });
    await sendSummary(ctx, order);
  }
}

async function askQuantity(ctx) {
  const key = ORDER_KEY(ctx.jid);
  const order = getSession(key);
  if (!order) {
    await ctx.sendText('Tidak ada order aktif. Ketik *menu* untuk mulai.');
    return;
  }
  if (order.submitting) {
    await ctx.sendText('Order sedang diproses, mohon tunggu...');
    return;
  }

  updateSession(key, { step: 'quantity' });
  await promptInput(ctx, {
    title: '✏️ Ubah Jumlah',
    body: [
      `Jumlah sekarang: *${order.quantity}*`,
      '',
      `Kirim jumlah baru (1 - ${config.store.maxQuantity}).`,
      'Ketik *batal* untuk membatalkan.'
    ].join('\n'),
    buttons: [
      { id: 'store:back', text: '⬅️ Kembali' },
      { id: 'store:cancel', text: '❌ Batal' }
    ]
  });
}

async function sendSummary(ctx, order) {
  const key = ORDER_KEY(ctx.jid);
  const row = order.row;
  const req = getRequirements(row);
  order.submitting = false;

  if (config.store.usePurchaseCheck) {
    await refreshDetail(ctx.api, order);
  }
  updateSession(key, { submitting: false, step: 'confirm' });

  const check = order.check;
  if (config.store.usePurchaseCheck && check && check.purchasable === false && !isNeutralCheck(check)) {
    await ctx.sendButtons({
      title: '⚠️ Belum Bisa Dibeli',
      body: `*${truncate(row.displayName, 60)}*\n\n${purchaseCheckReason(check)}\n\nKamu bisa cek ulang atau batalkan.`,
      footer: footerText(),
      buttons: [
        { id: 'store:recheck', text: '🔄 Cek Ulang' },
        { id: 'store:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  const total = estimateTotal(row, order);
  const lines = ['📦 *Konfirmasi Order*', '', `Produk: *${row.displayName}*`];

  if (row.sku) lines.push(`SKU: ${row.sku}`);
  lines.push(`Qty: *${order.quantity}*`);
  lines.push(`Harga: ${formatRupiah(order.price)}${req.openDenom ? '' : ' / item'}`);
  if (req.openDenom) lines.push(`${req.qtyLabel}: *${formatRupiah(order.providerQty)}*`);
  lines.push(`Total estimasi: *${formatRupiah(total)}*`);

  if (order.target) {
    const label = req.targetOptional ? 'Catatan' : req.targetLabel;
    lines.push(`${label}: *${order.target}*`);
  }
  if (order.zoneId) lines.push(`${req.zoneLabel}: *${order.zoneId}*`);
  if (order.validation?.name) {
    const region = order.validation.region;
    const regionSuffix = region && region !== '-' && !String(order.validation.name).includes(region) ? ` — ${region}` : '';
    lines.push(`Validasi ID: ${order.validation.name}${regionSuffix}`);
  }
  if (row.stock !== null && row.stock !== undefined) lines.push(`Stok: ${row.stock}`);
  if (req.isManual) lines.push('Proses: manual (admin memproses setelah order)');
  if (check?.purchasable === true) lines.push('✅ Produk bisa dibeli saat ini');
  else if (check?.purchasable === false && isNeutralCheck(check)) {
    lines.push('ℹ️ Cek ketersediaan belum bisa dilakukan saat ini.');
  }

  lines.push('', 'Lanjut buat transaksi?');

  await ctx.sendButtons({
    title: 'Konfirmasi Order',
    body: lines.join('\n').slice(0, 1024),
    footer: footerText(),
    buttons: [
      { id: 'store:confirm', text: '✅ Konfirmasi' },
      { id: 'store:qty', text: '✏️ Ubah Qty' },
      { id: 'store:cancel', text: '❌ Batal' }
    ]
  });
}

async function confirmOrder(ctx) {
  const key = ORDER_KEY(ctx.jid);
  const order = getSession(key);

  if (!order) {
    await ctx.sendText('Tidak ada order aktif. Ketik *menu* untuk mulai.');
    return;
  }
  if (order.submitting) {
    await ctx.sendText('Order sedang diproses, mohon tunggu...');
    return;
  }

  order.submitting = true;
  updateSession(key, { submitting: true });

  const row = order.row;
  const req = getRequirements(row);

  try {
    // 1. Stok lock untuk produk dengan stok terbatas.
    const needsLock = config.store.useStockLock && Number(row.stock) > 0;
    if (needsLock && !order.lockToken) {
      try {
        const lockResponse = await ctx.api.lockStock({
          itemId: row.id,
          quantity: order.quantity,
          durationSec: config.store.lockDurationSec
        });
        const lock = unwrapData(lockResponse);
        if (!lock?.lock_token) {
          throw Object.assign(new Error('lock_token kosong'), { code: 'LOCK_NOT_FOUND' });
        }
        order.lockToken = lock.lock_token;
        order.lockExpiresAt = lock.expires_at || null;
        updateSession(key, { lockToken: order.lockToken, lockExpiresAt: order.lockExpiresAt });
      } catch (error) {
        if (error.code !== 'LOCK_NOT_REQUIRED') throw error;
      }
    }

    // 2. ref_id idempoten: pakai ulang jika sudah ada dari percobaan sebelumnya.
    if (!order.refId) {
      order.refId = makeRefId('WA');
      updateSession(key, { refId: order.refId });
    }

    // 3. Buat transaksi.
    const note = buildNote(row, order);
    const result = await ctx.api.createOrder({
      refId: order.refId,
      itemId: row.id,
      quantity: order.quantity,
      note,
      zoneId: req.requiresZone ? order.zoneId : undefined,
      providerQty: req.openDenom ? order.providerQty : undefined,
      lockToken: order.lockToken || undefined
    });

    await finalizeSuccess(ctx, key, order, result);
  } catch (error) {
    await handleOrderFailure(ctx, key, order, error);
  }
}

async function finalizeSuccess(ctx, key, order, result) {
  const data = unwrapData(result);
  const refId = data.ref_id || order.refId;
  const status = String(data.status || 'pending').toLowerCase();

  clearSession(key);

  db.addOrder({
    refId,
    jid: ctx.jid,
    itemId: order.row.id,
    itemName: order.row.displayName,
    price: order.price,
    quantity: order.quantity,
    status,
    lastStatus: status,
    terminal: isOrderTerminal(result)
  });

  await sendLongText(ctx, formatTransaction(result));
  await ctx.sendButtons({
    title: 'Pesanan Diproses',
    body: `Ref: ${refId}`,
    footer: footerText(),
    buttons: [
      { id: `trx:detail:${refId}`, text: '🔎 Cek Status' },
      { id: `buy:${order.row.id}`, text: '🔁 Beli Lagi' },
      { id: 'menu:home', text: '🏠 Menu' }
    ]
  });
}

async function handleOrderFailure(ctx, key, order, error) {
  order.submitting = false;
  const code = String(error?.code || '');
  ctx.logger?.warn?.({ code, status: error?.status }, 'Order gagal');

  const setState = (patch = {}) => updateSession(key, { ...patch, submitting: false });

  // 1. Timeout/jaringan: cek transaksi dengan ref yang sama; jangan buat ref baru.
  if (RETRY_CODES.has(code) && order.refId) {
    const existing = await tryFetchTransaction(ctx, order.refId);
    if (existing) {
      await finalizeSuccess(ctx, key, order, existing);
      return;
    }
    setState({ step: 'confirm' });
    await ctx.sendButtons({
      title: 'Status Belum Pasti',
      body: `Koneksi ke server terputus. Order dengan ref *${order.refId}* mungkin sudah dibuat.\n\nTekan *Cek Ulang* untuk memeriksa order yang sama, atau batalkan.`,
      footer: footerText(),
      buttons: [
        { id: 'store:confirm', text: '🔄 Cek Ulang' },
        { id: 'store:cancel', text: '❌ Batal' }
      ]
    });
    return;
  }

  // 2. Ref sudah pernah dipakai: ambil transaksi lama atau buat ref baru.
  if (code === 'REF_ID_ALREADY_EXIST' && order.refId) {
    const existing = await tryFetchTransaction(ctx, order.refId);
    if (existing) {
      await finalizeSuccess(ctx, key, order, existing);
      return;
    }
    await releaseLock(ctx, order);
    order.refId = null;
    setState({ step: 'confirm', refId: null, lockToken: null });
    await ctx.sendText('Ref order sudah dipakai dan transaksi lama tidak ditemukan. Sistem akan membuat ref baru — tekan *Konfirmasi* lagi.');
    await sendSummary(ctx, order);
    return;
  }

  // 3. Lock bermasalah: transaksi belum dibuat, lepas lock & minta konfirmasi ulang.
  if (LOCK_CODES.has(code)) {
    order.lockToken = null;
    setState({ step: 'confirm', lockToken: null });
    await ctx.sendText(toUserMessage(error));
    await sendSummary(ctx, order);
    return;
  }

  // 4. Field wajib kurang: kembali ke input yang relevan.
  if (code === 'REQUIRED_FIELD_MISSING') {
    await releaseLock(ctx, order);
    const field = String(error.field || error.data?.field || '').toLowerCase();
    const patch = { lockToken: null, step: null };

    if (field.includes('zone')) {
      order.zoneId = '';
      patch.zoneId = '';
    } else if (field.includes('provider')) {
      order.providerQty = null;
      patch.providerQty = null;
    } else {
      order.target = '';
      order.targetSkipped = false;
      patch.target = '';
      patch.targetSkipped = false;
    }

    setState(patch);
    await ctx.sendText(`${toUserMessage(error)} Silakan isi datanya lagi.`);
    await continueOrder(ctx, order);
    return;
  }

  // 5. Error konfigurasi: hentikan flow.
  if (CONFIG_ERROR_CODES.has(code)) {
    await releaseLock(ctx, order);
    clearSession(key);
    await ctx.sendText(toUserMessage(error));
    return;
  }

  // 6. Penolakan pasti dari server (4xx): transaksi tidak dibuat.
  if (error?.status && error.status >= 400 && error.status < 500) {
    await releaseLock(ctx, order);
    clearSession(key);
    const topupHint = code === 'BALANCE_IS_INSUFFICIENT';
    const buttons = [
      ...(topupHint ? [{ id: 'menu:topup', text: '💳 Top Up' }] : []),
      { id: `buy:${order.row.id}`, text: '🔁 Coba Lagi' },
      { id: 'menu:home', text: '🏠 Menu' }
    ].slice(0, 3);
    await ctx.sendButtons({
      title: 'Order Gagal',
      body: toUserMessage(error),
      footer: footerText(),
      buttons
    });
    return;
  }

  // 7. Error lain yang belum pasti: lepas lock, biarkan coba lagi dengan ref sama.
  await releaseLock(ctx, order);
  setState({ lockToken: null, step: 'confirm' });
  await ctx.sendText(toUserMessage(error));
  await sendSummary(ctx, order);
}

async function cancelOrder(ctx) {
  const key = ORDER_KEY(ctx.jid);
  const order = getSession(key);

  if (!order) {
    await ctx.sendText('Tidak ada order aktif. Ketik *menu* untuk mulai.');
    return;
  }
  if (order.submitting) {
    await ctx.sendText('Order sedang diproses dan tidak bisa dibatalkan sekarang.');
    return;
  }

  await releaseLock(ctx, order);
  clearSession(key);
  await ctx.sendButtons({
    title: 'Order Dibatalkan',
    body: 'Order dibatalkan. Stok lock (jika ada) sudah dilepas.',
    buttons: [
      { id: 'menu:catalog', text: '🛒 Katalog' },
      { id: 'menu:home', text: '🏠 Menu' }
    ]
  });
}

async function releaseLock(ctx, order) {
  const token = order?.lockToken;
  if (!token) return;
  order.lockToken = null;
  try {
    await ctx.api.releaseLock(token);
  } catch (error) {
    ctx.logger?.debug?.({ code: error.code }, 'Release lock gagal');
  }
}

async function tryFetchTransaction(ctx, refId) {
  if (!refId) return null;
  try {
    const response = await ctx.api.transaction(refId);
    const data = unwrapData(response);
    if (data && (data.ref_id || data.id || data.invoice || data.status)) return response;
    return null;
  } catch (error) {
    if (!isNotFoundError(error)) {
      ctx.logger?.debug?.({ refId, code: error.code }, 'Gagal cek transaksi saat recovery');
    }
    return null;
  }
}
