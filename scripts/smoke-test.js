/**
 * Smoke test tanpa WhatsApp dan tanpa jaringan.
 * Menjalankan plugin asli terhadap server SekaliPay tiruan (global fetch di-mock).
 *
 * Jalankan: npm run smoke
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

process.env.PAYMENT_API_KEY = 'test_key_smoke';
process.env.PAYMENT_BASE_URL = 'https://sekalipay.test/api';
process.env.DATABASE_FILE = 'data/smoke-db.json';
process.env.OWNER_NUMBERS = '6281234567890';
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.PAYMENT_POLL_INTERVAL_MS = '30000';

// Mulai dari state kosong agar hasil sama saat smoke dijalankan berulang.
for (const leftover of ['data/smoke-db.json', 'data/smoke-jadibot', 'data/smoke-backups']) {
  fs.rmSync(leftover, { recursive: true, force: true });
}

const { default: config } = await import('../config.js');
const { SekaliPayClient, normalizeCatalog } = await import('../src/sekalipay.js');
const { loadPlugins } = await import('../src/pluginLoader.js');
const { sendButtons, sendList, isOwner, extractInteraction, getSenderNumber } = await import('../src/helpers.js');
const { toUserMessage } = await import('../src/errors.js');
const { getSession } = await import('../src/state.js');
const { createNotifier } = await import('../src/notifier.js');
const dbModule = await import('../src/db.js');
const db = dbModule.default;
const { pollPendingPayments, sendPaymentQr, normalizeChannelList, orderKey } = await import('../src/services/paymentService.js');
const {
  resolveCategoryKey,
  getItemCategory,
  groupCatalog,
  popularRank
} = await import('../src/services/catalogGroups.js');
const { SekaliPayBalanceGateway, handleWebhook } = await import('../src/services/paymentGateway.js');
const { buildMenuSections, buildMenuText, categoryMenuText, maskOwnerNumber, menuPageCount, buildMenuItems, buildFeatureListSections, commandGuide } = await import('../src/plugins/menu.js');
const { buildOwnerCard } = await import('../src/plugins/owner.js');
const { getQuotedMedia } = await import('../src/plugins/rvo.js');
const { rememberViewOnce, getViewOnce, findViewOnce, clearViewOnceCache, isViewOnceContent } = await import('../src/services/viewOnceStore.js');
const groupStore = await import('../src/services/groupStore.js');
const groupTimer = await import('../src/services/groupTimer.js');
const botSettings = await import('../src/services/botSettings.js');
const toolsLib = await import('../src/lib/reusableTools.js');
const { recordCommand, getTopCommands, resetCommandStats } = await import('../src/services/commandStats.js');
const { logError, listErrors, clearErrors } = await import('../src/services/errorLog.js');
const groupSecurity = await import('../src/services/groupSecurity.js');
const stickerLib = await import('../src/services/sticker.js');
const entertainmentLib = await import('../src/lib/entertainment.js');
const entertainmentModule = await import('../src/plugins/entertainment.js');
const rentalModule = await import('../src/plugins/rental.js');
const rentalService = await import('../src/services/rental.js');
const { createAntibanQueue } = await import('../src/services/antiban.js');
const backupLib = await import('../src/services/backup.js');
const botSettingsModule = await import('../src/services/botSettings.js');
const { renderQrPng } = await import('../src/services/qrImage.js');

// ---------- Mock SekaliPay server ----------
const mock = {
  requests: [],
  locks: new Map(),
  created: new Map(),
  topups: new Map(),
  lockSeq: 0,
  trxSeq: 0,
  loseNextOrderResponse: false,
  failNextOrderNoRecord: false,
  loseNextTopupResponse: false,
  insufficientNextTopup: false,
  noQrLink: false,
  balance: 250000,
  orderRefsAttempted: []
};

const variants = [
  {
    id: 3342, sku: 'GA-OPEN', name: '12 Bulan', price: 6000, stock: 50, order_process: 'h2h',
    provider_meta: { open_denom: true, min_qty: 10000, max_qty: 100000, step_qty: 1000, qty_label: 'Nominal' },
    required_fields: [
      { key: 'note', label: 'User ID', required: true },
      { key: 'provider_qty', label: 'Nominal', required: true, min: 10000, max: 100000, step: 1000 }
    ],
    validation: {
      available: true,
      endpoint: '/api/v1/item/validate',
      requires_zone_id: true,
      fields: [
        { key: 'customer_id', label: 'User ID', required: true },
        { key: 'zone_id', label: 'Server ID', required: true }
      ]
    },
    seller_note: 'Masukkan User ID dan Server ID dengan benar.'
  },
  {
    id: 1001, sku: 'NFLX-1M', name: '1 Bulan', price: 45000, stock: null, order_process: 'auto',
    required_fields: [], validation: { available: false }, seller_note: 'Jangan ganti password.'
  },
  {
    id: 1725, sku: 'IG-FOL', name: '100 Followers', price: 5000, stock: null, order_process: 'smm',
    required_fields: [{ key: 'note', label: 'Link Target', required: true }], validation: { available: false }
  },
  {
    id: 900, sku: 'MAN-1', name: 'Manual Top Up', price: 10000, stock: 10, order_process: 'manual',
    required_fields: [], validation: { available: false }
  },
  {
    id: 1500, sku: 'PLN-TOKEN', name: 'Token PLN', price: 20000, stock: null, order_process: 'postpaid',
    required_fields: [{ key: 'note', label: 'Nomor Meter / ID Pelanggan', required: true }],
    validation: { available: false }
  },
  {
    id: 1800, sku: 'SMM-PRO', name: 'Premium SMM', price: 7000, stock: null, order_process: 'smm',
    required_fields: [
      { key: 'link', label: 'Link Post', required: true },
      { key: 'opt_smm', label: 'Opsi Tambahan', required: false },
      { key: 'comment_smm', label: 'Komentar', required: true }
    ],
    validation: { available: false }
  },
  {
    id: 2001, sku: 'ML-ID', name: '86 Diamonds', price: 20000, stock: 10, order_process: 'auto',
    required_fields: [{ key: 'note', label: 'User ID', required: true }], validation: { available: false }
  },
  {
    id: 2002, sku: 'ML-MY', name: '86 Diamonds', price: 21000, stock: 10, order_process: 'auto',
    required_fields: [{ key: 'note', label: 'User ID', required: true }], validation: { available: false }
  },
  {
    id: 2003, sku: 'FF-70', name: '70 Diamonds', price: 10000, stock: 10, order_process: 'auto',
    required_fields: [{ key: 'note', label: 'User ID', required: true }], validation: { available: false }
  }
];

const processOf = (id) => variants.find((variant) => variant.id === Number(id))?.order_process || 'auto';
const baseOf = (id) => variants.find((variant) => variant.id === Number(id)) || {};

const catalogPayload = {
  message: 'OK',
  data: [
    {
      id: 1,
      name: 'Aplikasi Premium',
      products: [
        { id: 10, name: 'Gemini Advanced', variants: variants.filter((v) => [3342, 1001].includes(v.id)) },
        { id: 11, name: 'Instagram SMM', variants: variants.filter((v) => [1725, 1800].includes(v.id)) }
      ]
    },
    {
      id: 2,
      name: 'Layanan Manual',
      products: [
        { id: 20, name: 'Manual Top Up', variants: variants.filter((v) => [900, 1500].includes(v.id)) }
      ]
    },
    {
      id: 3,
      name: 'Game',
      products: [
        { id: 30, name: 'Mobile Legends (Indonesia)', variants: variants.filter((v) => [2001].includes(v.id)) },
        { id: 31, name: 'Mobile Legends (Malaysia)', variants: variants.filter((v) => [2002].includes(v.id)) },
        { id: 32, name: 'Free Fire', variants: variants.filter((v) => [2003].includes(v.id)) }
      ]
    }
  ],
  meta: { total_items: 9 },
  server_time: '2026-12-27T10:00:00+07:00'
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const networkFetch = globalThis.fetch;
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  const method = (options.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/api/, '');
  const body = options.body ? JSON.parse(options.body) : undefined;
  const apiKey = options.headers?.['X-APIKEY'] || options.headers?.['x-apikey'] || '';
  mock.requests.push({ method, path, query: Object.fromEntries(url.searchParams), body, apiKey });
  // Simulasi key gateway salah (F17): key berawalan 'bad' ditolak gateway.
  if (apiKey.startsWith('bad')) return json(401, { message: 'INVALID_API_KEY', error: 'invalid key' });

  if (method === 'GET' && path === '/v1/balance') return json(200, { message: 'OK', data: { balance: mock.balance } });

  if (method === 'GET' && path === '/v1/balance/channels') {
    return json(200, {
      message: 'OK',
      data: [
        { service: 'QRIS_CUSTOM', name: 'QRIS Custom', type: 'qris', minimum: 10000, maximum: 5000000, fee_flat: 0, fee_percentage: 0.7, status: 'on' },
        { service: 'VA_BCA', name: 'VA BCA', type: 'va', minimum: 20000, maximum: 10000000, fee_flat: 4000, fee_percentage: 0, status: 'off' }
      ]
    });
  }

  if (method === 'GET' && (path === '/v1/item' || path === '/v1/item/')) return json(200, catalogPayload);

  if (method === 'GET' && path === '/v1/item/lock') {
    const active = [...mock.locks.values()].filter((lock) => !lock.released && !lock.used);
    return json(200, { success: true, data: active });
  }

  if (method === 'GET' && path.startsWith('/v1/item/')) {
    const id = Number(path.split('/').pop());
    const base = baseOf(id);
    if (!base.id) return json(404, { message: 'ITEM_NOT_FOUND' });
    const providerQty = url.searchParams.get('provider_qty');
    const quantity = Number(url.searchParams.get('quantity') || 1);
    // Open denom: price = biaya produk (nominal provider_qty ditambahkan bot).
    const price = providerQty ? base.price : base.price * quantity;
    return json(200, { message: 'OK', data: { ...base, price, purchase_check: { purchasable: true, code: null, message: null } } });
  }

  if (method === 'POST' && path === '/v1/item/validate') {
    if (body.customer_id === '000') return json(404, { message: 'NOT_FOUND' });
    if (body.item_id === 3342 && !body.zone_id) return json(422, { message: 'ZONE_ID_REQUIRED' });
    return json(200, {
      message: 'OK',
      data: { display_name: 'Aqaa. (Malaysia)', account_name: 'Aqaa.', region: 'Malaysia', region_code: 'MY', cached: false }
    });
  }

  if (method === 'POST' && path === '/v1/item/lock') {
    const token = `LCK-${++mock.lockSeq}`;
    const lock = { lock_token: token, item_id: body.item_id, quantity: body.quantity, released: false, used: false };
    mock.locks.set(token, lock);
    return json(201, { success: true, data: { ...lock, locked_at: new Date().toISOString(), expires_at: new Date(Date.now() + 600000).toISOString() } });
  }

  if (method === 'DELETE' && path.startsWith('/v1/item/lock/')) {
    const token = path.split('/').pop();
    const lock = mock.locks.get(token);
    if (!lock) return json(404, { message: 'LOCK_NOT_FOUND' });
    lock.released = true;
    return json(200, { success: true, message: 'OK' });
  }

  if (method === 'POST' && path === '/v1/trx/inquiry') {
    if (!body.target) return json(422, { message: 'REQUIRED_FIELD_MISSING' });
    return json(200, {
      message: 'OK',
      data: {
        customer_name: 'Budi Santoso',
        period: 'Desember 2026',
        total: 135000,
        admin_fee: 2500,
        inquiry_token: 'INQ-TOKEN-1',
        expired_at: new Date(Date.now() + 600000).toISOString()
      }
    });
  }

  if (method === 'POST' && path === '/v1/trx') {
    const cart = body.carts?.[0] || {
      item_id: body.item_id,
      quantity: body.quantity,
      note: body.note,
      zone_id: body.zone_id,
      provider_qty: body.provider_qty
    };
    if (body.ref_id) mock.orderRefsAttempted.push(body.ref_id);
    if (mock.failNextOrderNoRecord) {
      mock.failNextOrderNoRecord = false;
      throw new Error('socket hang up');
    }
    if (mock.created.has(body.ref_id)) {
      return json(422, { message: 'REF_ID_ALREADY_EXIST', errors: { ref_id: ['REF_ID_ALREADY_EXIST'] } });
    }
    if (body.lock_token) {
      const lock = mock.locks.get(body.lock_token);
      if (!lock || lock.released || lock.used) return json(422, { message: 'LOCK_RELEASED' });
      if (lock.item_id !== Number(cart.item_id) || lock.quantity !== Number(cart.quantity)) {
        return json(422, { message: 'LOCK_MISMATCH' });
      }
      lock.used = true;
    }
    const base = baseOf(cart.item_id);
    const process = base.order_process || 'auto';
    const providerQty = cart.provider_qty ?? (() => {
      try {
        return JSON.parse(cart.note || '{}').provider_qty;
      } catch {
        return undefined;
      }
    })();
    const unitPrice = providerQty ? Math.round(Number(providerQty) / 2) : base.price || 0;
    const status = process === 'manual' ? 'pending' : 'completed';
    const data = {
      id: ++mock.trxSeq,
      ref_id: body.ref_id,
      invoice: `INV${mock.trxSeq}`,
      status,
      amount: unitPrice * Number(cart.quantity),
      items: [
        {
          variant_id: Number(cart.item_id),
          variant_name: base.name,
          product_name: base.id === 3342 ? 'Gemini Advanced' : base.name,
          order_process: process,
          product_license: process === 'auto' ? 'user@mail.com|secret' : null,
          seller_note: base.seller_note || null,
          price: unitPrice,
          qty: Number(cart.quantity),
          note: cart.note || null,
          status: process === 'manual' ? 'pending' : 'sent'
        }
      ]
    };
    if (process === 'h2h') {
      data.h2h_results = [
        {
          variant_id: Number(cart.item_id),
          sn: 'SN-ABC123',
          dispatch_status: 'completed',
          total_units: 1,
          delivered_units: 1,
          failed_units: 0,
          units: [{ sn: 'SN-ABC123', dispatch_status: 'completed' }]
        }
      ];
    }
    const response = { message: 'OK', data };
    mock.created.set(body.ref_id, response);
    if (mock.loseNextOrderResponse) {
      mock.loseNextOrderResponse = false;
      throw new Error('socket hang up');
    }
    return json(200, response);
  }

  if (method === 'GET' && path.startsWith('/v1/trx/')) {
    const refId = decodeURIComponent(path.slice('/v1/trx/'.length));
    const found = mock.created.get(refId) || mock.topups.get(refId);
    if (!found) return json(404, { message: 'NOT_FOUND' });
    return json(200, found);
  }

  if (method === 'POST' && path === '/v1/balance') {
    if (mock.topups.has(body.ref_id)) return json(400, { message: 'REF_ID_ALREADY_EXIST' });
    let price = body.amount;
    if (mock.insufficientNextTopup) {
      mock.insufficientNextTopup = false;
      price = Math.max(1, body.amount - 10000);
    }
    const response = {
      message: 'OK',
      data: {
        invoice: `TOPUP${mock.topups.size + 1}`,
        ref_id: body.ref_id,
        amount: body.amount + (mock.insufficientNextTopup ? 0 : 1000),
        price,
        fees: 1000,
        payment_code: body.code,
        status: 'pending',
        payment_link: 'https://pay.test/invoice/1',
        qr_link: mock.noQrLink ? null : 'https://pay.test/qr/1.png',
        expired_at: new Date(Date.now() + 3600000).toISOString()
      }
    };
    mock.topups.set(body.ref_id, response);
    if (mock.loseNextTopupResponse) {
      mock.loseNextTopupResponse = false;
      throw new Error('socket hang up');
    }
    return json(200, response);
  }

  if (method === 'GET' && path === '/v1/balance/mutations') {
    return json(200, {
      message: 'OK',
      data: [
        {
          id: 1,
          type: 'topup',
          direction: 'credit',
          amount: 100000,
          balance_after: 250000,
          created_at: '2026-12-27T10:00:00+07:00'
        }
      ]
    });
  }

  if (method === 'GET' && path === '/v1/leaderboard') {
    return json(200, { message: 'OK', data: [{ name: 'Reseller 08123456789', total: 100 }] });
  }

  return json(404, { message: 'NOT_FOUND' });
};

// ---------- Harness ----------
const api = new SekaliPayClient();
const logs = [];
const recordLog = (level) => (...args) => {
  logs.push({ level, args });
  if (process.env.SMOKE_DEBUG) console.error(`[${level}]`, ...args);
};
const logger = { info: recordLog('info'), warn: recordLog('warn'), error: recordLog('error'), debug: recordLog('debug') };
const pluginList = await loadPlugins({ api, config, logger });
const plugins = Object.fromEntries(pluginList.map((plugin) => [plugin.name, plugin]));

const sent = [];
const sock = {
  sendMessage: async (to, payload) => {
    sent.push({ to, payload });
    return {};
  },
  relayMessage: async (to, payload, options = {}) => {
    sent.push({ to, payload: { rich: payload }, relayOptions: options });
    return {};
  },
  waUploadToServer: async () => ({
    mediaUrl: 'https://mmg.whatsapp.net/owner-card.mp4',
    directPath: '/v/t62/owner-card'
  }),
  profilePictureUrl: async () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==',
  readMessages: async () => {}
};

function makeCtx(jid, senderIds = [jid]) {
  return {
    sock,
    jid,
    message: { key: { remoteJid: jid } },
    api,
    config,
    logger,
    plugins,
    senderIds,
    senderNumber: getSenderNumber(jid),
    isOwner: isOwner(senderIds),
    sendText: async (text) => {
      sent.push({ to: jid, payload: { text } });
    },
    sendButtons: async (payload) => sendButtons(sock, jid, payload),
    sendList: async (payload) => sendList(sock, jid, payload),
    sendImage: async (image, caption) => {
      sent.push({ to: jid, payload: { image, caption } });
    },
    sendMenu: async () => {}
  };
}

async function sendText(ctx, text) {
  for (const plugin of pluginList) {
    if (typeof plugin.onMessage === 'function' && (await plugin.onMessage(ctx, { text, message: ctx.message }))) {
      return plugin.name;
    }
  }
  return null;
}

async function press(ctx, id) {
  for (const plugin of pluginList) {
    if (typeof plugin.onButton === 'function' && (await plugin.onButton(ctx, { type: 'interactive', id, text: '' }))) {
      return plugin.name;
    }
  }
  return null;
}

const last = () => sent[sent.length - 1];
const textsSince = (index) => sent.slice(index).map((entry) => JSON.stringify(entry.payload)).join('\n');
const payloadText = (entry) => String(entry.payload?.text || entry.payload?.interactive?.body?.text || entry.payload?.interactive?.body || '');
const allTextSince = (index) => sent.slice(index).map(payloadText).join('\n');
const lastBody = () => {
  const payload = last()?.payload || {};
  return String(payload.text || payload.caption || payload.interactive?.body || '');
};
const lastButtonIds = () =>
  (last()?.payload?.interactive?.nativeFlow?.buttons || []).map((button) => button.id);
const lastRows = () => {
  const buttons = last()?.payload?.interactive?.nativeFlow?.buttons || [];
  if (!buttons.length) return [];
  const select = buttons.find((button) => button.type === 'single_select');
  if (select) {
    return (select.sections || []).flatMap((section) =>
      section.rows.map((row) => ({ id: row.id, title: row.title, description: row.description }))
    );
  }
  return buttons.map((button) => ({ id: button.id, title: button.text, description: '' }));
};

// Alur otomatis: buat tagihan QRIS, tandai lunas, lalu polling sampai order dibuat.
async function payAutoWithQris(ctx) {
  await press(ctx, 'pay:auto');
  await press(ctx, 'payment:channel:QRIS_CUSTOM');
  const topupEntry = [...mock.topups.values()].pop();
  topupEntry.data.status = 'paid';
  await pollPendingPayments({ force: true, api, sock });
  return topupEntry;
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✗ ${name}\n    ${error.message}`);
  }
}

// ---------- Tests ----------
console.log('\n▶ Helpers & normalization');

// Tes lain memakai harga penyedia apa adanya; keuntungan diuji sendiri di panel web 18.
(await import('../src/services/hargaJual.js')).setMargin(0);

await test('catalog normalization handles categories/products/variants', () => {
  const rows = normalizeCatalog(catalogPayload);
  assert.equal(rows.length, 9);
  const open = rows.find((row) => row.id === 3342);
  assert.equal(open.category, 'Aplikasi Premium');
  assert.equal(open.productName, 'Gemini Advanced');
  assert.equal(open.displayName, 'Gemini Advanced - 12 Bulan');
  assert.equal(open.providerMeta.openDenom, true);
  assert.equal(open.providerMeta.minQty, 10000);
  assert.equal(open.validation.available, true);
  assert.equal(open.validation.requiresZoneId, true);
  assert.equal(open.requiredFields[1].key, 'provider_qty');
  assert.equal(open.requiredFields[1].min, 10000);
  assert.equal(open.sellerNote, 'Masukkan User ID dan Server ID dengan benar.');
});

await test('catalog normalization handles flat rows and direct variants arrays', () => {
  const flat = normalizeCatalog({ data: [{ id: 77, name: 'Pulsa 10K', price: 10500, stock: 5, order_process: 'auto', category: 'Pulsa' }] });
  assert.equal(flat.length, 1);
  assert.equal(flat[0].id, 77);
  assert.equal(flat[0].displayName, 'Pulsa 10K');
  assert.equal(flat[0].orderProcess, 'auto');

  const direct = normalizeCatalog({
    data: [{ id: 5, name: 'Game', variants: [{ id: 51, name: 'V1', price: 1000, order_process: 'auto' }] }]
  });
  assert.equal(direct.length, 1);
  assert.equal(direct[0].variantId, 51);
  assert.equal(direct[0].productId, 5);
});

await test('sekali client retries GET catalog on 503 and does not retry POST', async () => {
  const originalFetch = globalThis.fetch;
  const cacheFile = `data/smoke-catalog-retry-${Date.now()}.json`;
  let getCalls = 0;
  let postCalls = 0;
  globalThis.fetch = async (input, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    if (method === 'POST') {
      postCalls += 1;
      return new Response('<html>503</html>', { status: 503 });
    }
    getCalls += 1;
    if (getCalls < 3) return new Response('<html>503</html>', { status: 503 });
    return json(200, catalogPayload);
  };
  const client = new SekaliPayClient({ cacheFile, retryDelayMs: 0 });
  try {
    const items = await client.items();
    assert.equal(getCalls, 3);
    assert.ok(items.length > 0);
    await assert.rejects(client.createOrder({ itemId: 3342 }), (error) => error.code === 'HTTP_5XX');
    assert.equal(postCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(cacheFile, { force: true });
  }
});

await test('sekali client retries catalog while SekaliPay is rebuilding and shows friendly message', async () => {
  const originalFetch = globalThis.fetch;
  const cacheFile = `data/smoke-catalog-rebuild-${Date.now()}.json`;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls < 3) {
      return json(503, { message: 'CATALOG_REBUILDING', error: 'The item catalog is being rebuilt. Retry shortly.' });
    }
    return json(200, catalogPayload);
  };
  const client = new SekaliPayClient({ cacheFile, retryDelayMs: 0 });
  try {
    const items = await client.items();
    assert.equal(calls, 3);
    assert.ok(items.length > 0);
    assert.match(toUserMessage({ code: 'CATALOG_REBUILDING', status: 503 }), /diperbarui/);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(cacheFile, { force: true });
  }
});

await test('sekali client uses last saved catalog when SekaliPay returns 503', async () => {
  const originalFetch = globalThis.fetch;
  const cacheFile = `data/smoke-catalog-stale-${Date.now()}.json`;
  const client = new SekaliPayClient({ cacheFile, retryDelayMs: 0 });
  try {
    // Ambil katalog sukses sekali agar tersimpan ke file cache.
    const first = await client.items({ force: true });
    assert.ok(first.length > 0);
    assert.ok(fs.existsSync(cacheFile));
    // SekaliPay membalas 503 untuk /v1/item tanpa garis miring; bot harus pakai '/v1/item/'.
    assert.equal(mock.requests.filter((r) => r.path === '/v1/item' || r.path === '/v1/item/').pop()?.path, '/v1/item/');

    // Server mati total: klien baru tetap bisa membuka katalog dari cache.
    globalThis.fetch = async () => new Response('<html>503 Service Temporarily Unavailable</html>', { status: 503 });
    const failing = new SekaliPayClient({ cacheFile, retryDelayMs: 0 });
    const items = await failing.items({ force: true });
    assert.equal(items.length, first.length);
    const u = makeCtx('14000001@s.whatsapp.net');
    u.api = failing;
    sent.length = 0;
    await plugins.store.showCategories(u);
    assert.ok(!sent.some((entry) => /Gagal memuat kategori/.test(entry.payload?.text || '')));
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(cacheFile, { force: true });
  }
});

await test('sendButtons caps quick replies to 3 and uses quick_reply type', async () => {
  sent.length = 0;
  await sendButtons(sock, '1@s.whatsapp.net', {
    title: 'T',
    body: 'B',
    buttons: [1, 2, 3, 4].map((n) => ({ id: `a:${n}`, text: `Tombol ${n}` }))
  });
  const buttons = last().payload.interactive.nativeFlow.buttons;
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].type, 'quick_reply');
  assert.equal(buttons[0].id, 'a:1');
});

await test('sendList caps total rows to 10 and truncates fields', async () => {
  sent.length = 0;
  const rows = Array.from({ length: 15 }, (_, index) => ({
    id: `row:${index}`,
    title: 'Judul yang sangat panjang sekali melebihi batas',
    description: 'Deskripsi '.repeat(20)
  }));
  await sendList(sock, '1@s.whatsapp.net', { title: 'List', body: 'Body', sections: [{ title: 'S', rows }] });
  const select = last().payload.interactive.nativeFlow.buttons[0];
  assert.equal(select.type, 'single_select');
  const total = select.sections.reduce((sum, section) => sum + section.rows.length, 0);
  assert.equal(total, 10);
  assert.equal(select.sections[0].rows[0].title.length, 24);
  assert.equal(select.sections[0].rows[0].description.length, 72);
});

await test('sendList with 2 rows falls back to buttons', async () => {
  sent.length = 0;
  await sendList(sock, '1@s.whatsapp.net', {
    title: 'List',
    body: 'Body',
    sections: [{ title: 'S', rows: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] }]
  });
  const buttons = last().payload.interactive.nativeFlow.buttons;
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].type, 'quick_reply');
});

await test('extractInteraction reads native flow paramsJson, list and button replies', () => {
  const flow = extractInteraction({
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: 'buy:10', display_text: 'Beli' }) }
      }
    }
  });
  assert.equal(flow.id, 'buy:10');
  assert.equal(flow.type, 'interactive');

  const list = extractInteraction({ message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'menu:catalog' } } } });
  assert.equal(list.id, 'menu:catalog');
  assert.equal(list.type, 'list');

  const button = extractInteraction({ message: { templateButtonReplyMessage: { selectedId: 'store:confirm' } } });
  assert.equal(button.id, 'store:confirm');
});

await test('isOwner works with LID jid plus phone alt id', () => {
  assert.equal(isOwner(['123456789012345@lid', '6281234567890@s.whatsapp.net']), true);
  assert.equal(isOwner(['999@s.whatsapp.net']), false);
});

await test('error mapping never exposes raw messages', () => {
  assert.match(toUserMessage({ code: 'BALANCE_IS_INSUFFICIENT' }), /Saldo reseller tidak mencukupi/);
  assert.match(toUserMessage({ code: 'AMOUNT_MINIMUM_IS_10000' }), /minimum/);
  assert.match(toUserMessage({ code: 'SOMETHING_WEIRD', message: 'stack trace here' }), /Terjadi kesalahan/);
  assert.doesNotMatch(toUserMessage({ code: 'SOMETHING_WEIRD', message: 'sk_live_secret' }), /sk_live_secret/);
});

console.log('\n▶ Store flow');

const userA = makeCtx('1111111@s.whatsapp.net');

await test('catalog opens category list first, not game list', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'menu:catalog'), 'menu');
  const rows = lastRows();
  const ids = rows.map((row) => row.id);
  assert.ok(ids.includes('catalog:group:game:0'));
  assert.ok(ids.includes('catalog:group:lainnya:0'));
  assert.ok(ids.includes('menu:home'));
  assert.ok(!ids.some((id) => id.startsWith('catalog:game:')));
  assert.ok(rows.every((row) => row.title.length <= 24));
  assert.ok(rows.every((row) => (row.description || '').length <= 72));
});

await test('Game category lists popular games first and skips popular games not in API', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:group:game:0'), 'store');
  const rows = lastRows();
  const ids = rows.map((row) => row.id);
  const gameIds = ids.filter((id) => id.startsWith('catalog:game:'));
  // popularGames: PUBG Mobile, Mobile Legends, Free Fire. PUBG tidak ada di API -> tidak tampil.
  assert.deepEqual(gameIds, ['catalog:game:Mobile%20Legends:0', 'catalog:game:Free%20Fire:0']);
  assert.ok(ids.includes('catalog:categories:0'));
  assert.ok(!JSON.stringify(rows).includes('PUBG'));
  assert.ok(!ids.some((id) => id.includes('Gemini')));
});

await test('non-game category groups services, then lists products', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:group:voucher:0'), 'store');
  const serviceIds = lastRows().map((row) => row.id);
  assert.ok(serviceIds.includes('catalog:svc:voucher:Gemini%20Advanced:0'));
  assert.ok(serviceIds.includes('catalog:svc:voucher:Instagram%20SMM:0'));
  assert.ok(serviceIds.includes('catalog:categories:0'));

  sent.length = 0;
  assert.equal(await press(userA, 'catalog:svc:voucher:Gemini%20Advanced:0'), 'store');
  const ids = lastRows().map((row) => row.id);
  assert.ok(ids.includes('buy:3342'));
  assert.ok(ids.includes('buy:1001'));
  assert.ok(!ids.includes('buy:1725'));
});

await test('service with region in product name groups and filters correctly', async () => {
  const added = {
    id: 960,
    name: 'Voucher',
    products: [
      {
        id: 9600,
        name: 'Netflix (Indonesia)',
        variants: [
          {
            id: 96001,
            sku: 'NFLX-ID',
            name: '1 Bulan',
            price: 50000,
            stock: 5,
            order_process: 'auto',
            required_fields: [],
            validation: { available: false }
          }
        ]
      },
      {
        id: 9601,
        name: 'Netflix (Malaysia)',
        variants: [
          {
            id: 96002,
            sku: 'NFLX-MY',
            name: '1 Bulan',
            price: 55000,
            stock: 5,
            order_process: 'auto',
            required_fields: [],
            validation: { available: false }
          }
        ]
      }
    ]
  };
  catalogPayload.data.push(added);
  api.cache.clear();
  try {
    sent.length = 0;
    assert.equal(await press(userA, 'catalog:group:voucher:0'), 'store');
    const serviceIds = lastRows().map((row) => row.id);
    assert.ok(serviceIds.includes('catalog:svc:voucher:Netflix:0'));
    assert.ok(!serviceIds.some((id) => id.includes('Netflix%20(')));

    sent.length = 0;
    assert.equal(await press(userA, 'catalog:svc:voucher:Netflix:0'), 'store');
    const ids = lastRows().map((row) => row.id);
    assert.ok(ids.includes('buy:96001'));
    assert.ok(ids.includes('buy:96002'));
    assert.ok(!ids.includes('buy:1001'));
    assert.ok(!ids.includes('buy:1725'));
  } finally {
    catalogPayload.data.pop();
    api.cache.clear();
  }
});

await test('game with multiple regions asks region first, then lists products', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:game:Mobile%20Legends:0'), 'store');
  const regionRows = lastRows();
  const regionIds = regionRows.map((row) => row.id);
  assert.ok(regionIds.includes('catalog:region:Mobile%20Legends:Indonesia:0'));
  assert.ok(regionIds.includes('catalog:region:Mobile%20Legends:Malaysia:0'));
  assert.ok(regionIds.includes('catalog:group:game:0'));

  sent.length = 0;
  assert.equal(await press(userA, 'catalog:region:Mobile%20Legends:Indonesia:0'), 'store');
  const rows = lastRows();
  assert.ok(rows.some((row) => row.id === 'buy:2001'));
  assert.ok(rows.some((row) => row.title === '86 Diamonds'));
  assert.ok(!rows.some((row) => row.id === 'buy:2002'));
});

await test('game without region goes straight to product list', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:game:Free%20Fire:0'), 'store');
  const rows = lastRows();
  assert.ok(rows.some((row) => row.id === 'buy:2003'));
  assert.ok(rows.some((row) => row.title === '70 Diamonds'));
});

await test('game with one region still asks region first, then lists only that region', async () => {
  const gameCategory = catalogPayload.data.find((category) => category.name === 'Game');
  const added = {
    id: 33,
    name: 'Apex Legends (Singapore)',
    variants: [
      {
        id: 2004,
        sku: 'APEX-SG',
        name: '60 Coins',
        price: 15000,
        stock: 5,
        order_process: 'auto',
        required_fields: [],
        validation: { available: false }
      }
    ]
  };
  gameCategory.products.push(added);
  api.cache.clear();
  try {
    sent.length = 0;
    assert.equal(await press(userA, 'catalog:game:Apex%20Legends:0'), 'store');
    const regionIds = lastRows().map((row) => row.id);
    assert.ok(regionIds.includes('catalog:region:Apex%20Legends:Singapura:0'));
    assert.ok(!regionIds.some((id) => id.startsWith('buy:')));

    sent.length = 0;
    assert.equal(await press(userA, 'catalog:region:Apex%20Legends:Singapura:0'), 'store');
    const ids = lastRows().map((row) => row.id);
    assert.ok(ids.includes('buy:2004'));
    assert.ok(!ids.includes('buy:2001'));
    assert.ok(!ids.includes('buy:2003'));
  } finally {
    gameCategory.products.pop();
    api.cache.clear();
  }
});

await test('region without products shows unavailable message and region back button', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:region:Mobile%20Legends:Singapura:0'), 'store');
  assert.match(lastBody(), /belum tersedia/i);
  assert.match(lastBody(), /Singapura/);
  const buttonIds = lastButtonIds();
  assert.ok(buttonIds.includes('catalog:regions:Mobile%20Legends:0'));
  assert.ok(buttonIds.includes('catalog:group:game:0'));
});

await test('order session stores selected game and region and shows them in summary', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'buy:2001'), 'store');
  const order = getSession(orderKey(userA.jid));
  assert.equal(order.catalog.category, 'game');
  assert.equal(order.catalog.game, 'Mobile Legends');
  assert.equal(order.catalog.region, 'Indonesia');

  sent.length = 0;
  await sendText(userA, '123456789');
  assert.match(lastBody(), /Game: \*Mobile Legends\*/);
  assert.match(lastBody(), /Region: \*Indonesia\*/);
  await press(userA, 'store:cancel');
});

await test('legacy category button still lists products', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:cat:Aplikasi%20Premium:0'), 'store');
  const rows = lastRows();
  const ids = rows.map((row) => row.id);
  assert.ok(ids.includes('buy:3342'));
  assert.ok(ids.includes('buy:1001'));
  assert.ok(ids.includes('buy:1725'));
});

await test('legacy catalog aliases still work', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:root:0'), 'store');
  assert.ok(lastRows().some((row) => row.id === 'catalog:group:game:0'));
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:games:0'), 'store');
  assert.ok(lastRows().some((row) => row.id === 'catalog:game:Mobile%20Legends:0'));
});

await test('category pagination keeps Kembali and stays within 10 rows', async () => {
  const extraNames = ['Pulsa', 'Paket Data', 'E-Wallet', 'Voucher', 'SMM', 'Tagihan/PLN'];
  const added = extraNames.map((name, index) => ({
    id: 950 + index,
    name,
    products: [
      {
        id: 9500 + index,
        name: `Produk ${name}`,
        variants: [
          {
            id: 95000 + index,
            sku: `SKU-${index}`,
            name: 'Varian',
            price: 1000,
            stock: 1,
            order_process: 'auto',
            required_fields: [],
            validation: { available: false }
          }
        ]
      }
    ]
  }));
  catalogPayload.data.push(...added);
  api.cache.clear();
  try {
    sent.length = 0;
    assert.equal(await press(userA, 'catalog:categories:0'), 'store');
    const rows = lastRows();
    assert.ok(rows.length <= 10);
    assert.ok(rows.some((row) => row.id === 'catalog:categories:1'));
    assert.ok(rows.some((row) => row.id === 'menu:home'));

    sent.length = 0;
    assert.equal(await press(userA, 'catalog:categories:1'), 'store');
    const page2 = lastRows();
    assert.ok(page2.length <= 10);
    assert.ok(page2.some((row) => row.id === 'catalog:categories:0'));
    assert.ok(page2.some((row) => row.id === 'menu:home'));
  } finally {
    catalogPayload.data.splice(catalogPayload.data.length - added.length);
    api.cache.clear();
  }
});

await test('search command finds product by keyword', async () => {
  sent.length = 0;
  assert.equal(await sendText(userA, '!cari gemini'), 'store');
  const rows = lastRows();
  assert.ok(rows.some((row) => row.id === 'buy:1001'));
  assert.ok(rows.some((row) => row.id === 'buy:3342'));
});

await test('product detail shows Beli + Favorit, and Check ID only when supported', async () => {
  sent.length = 0;
  await press(userA, 'view:1001');
  assert.deepEqual(lastButtonIds(), ['buy:1001', 'fav:toggle:1001']);

  sent.length = 0;
  await press(userA, 'view:3342');
  assert.deepEqual(lastButtonIds(), ['buy:3342', 'validate:3342', 'fav:toggle:3342']);
});

await test('favorite toggle saves and appears in favorites list', async () => {
  sent.length = 0;
  await press(userA, 'fav:toggle:1001');
  assert.ok(db.isFavorite(userA.jid, 1001));
  sent.length = 0;
  await press(userA, 'menu:favorites');
  const rows = lastRows();
  assert.ok(rows.some((row) => row.id === 'buy:1001'));
});

await test('auto order (unlimited stock): no lock, completes, saved to history', async () => {
  sent.length = 0;
  const start = mock.requests.length;
  await press(userA, 'buy:1001');
  assert.deepEqual(lastButtonIds(), ['pay:auto', 'pay:manual', 'order:cancel']);
  await payAutoWithQris(userA);
  assert.ok(sent.some((entry) => payloadText(entry).includes('user@mail.com|secret')));
  assert.ok(sent.some((entry) => payloadText(entry).includes('Jangan ganti password.')));

  const requests = mock.requests.slice(start);
  assert.ok(!requests.some((request) => request.path === '/v1/item/lock'));
  const create = requests.find((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(create.body.carts[0].item_id, 1001);
  assert.equal(create.body.carts[0].quantity, 1);
  assert.match(create.body.ref_id, /^WA-\d{8}-\d{6}-[A-Z0-9]{6}$/);
  assert.equal(create.body.lock_token, undefined);

  const orders = db.listUserOrders(userA.jid);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].terminal, true);
  assert.equal(orders[0].status, 'completed');
});

await test('ID validation flow validates with zone, saves result, prefills order', async () => {
  sent.length = 0;
  await press(userA, 'validate:3342');
  assert.match(lastBody(), /User ID/);

  sent.length = 0;
  await sendText(userA, '123456');
  assert.match(lastBody(), /Server ID/);

  sent.length = 0;
  await sendText(userA, '9402');
  assert.match(allTextSince(0), /Aqaa\./);
  assert.match(allTextSince(0), /Malaysia/);
  assert.deepEqual(lastButtonIds(), ['buy:3342', 'validate:3342', 'menu:home']);

  const validateRequest = mock.requests.filter((request) => request.path === '/v1/item/validate').pop();
  assert.equal(validateRequest.body.item_id, 3342);
  assert.equal(validateRequest.body.customer_id, '123456');
  assert.equal(validateRequest.body.zone_id, '9402');

  // Lanjut beli: target & zone sudah terisi, hanya nominal yang diminta.
  sent.length = 0;
  await press(userA, 'buy:3342');
  assert.match(lastBody(), /Nominal/);
  assert.match(lastBody(), /10000/);
});

await test('open denom order: validates nominal, refreshes price, locks stock, sends JSON note', async () => {
  const start = mock.requests.length;

  sent.length = 0;
  await sendText(userA, '500'); // di bawah minimum 10000
  assert.match(lastBody(), /minimal/i);

  sent.length = 0;
  await sendText(userA, '50.000');
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'pay:auto');
  const summaryText = JSON.stringify(last().payload);
  assert.match(summaryText, /Nominal: \*Rp[\s\u00a0]50\.000\*/);
  assert.match(summaryText, /Total estimasi: \*Rp[\s\u00a0]56\.000\*/);
  assert.match(summaryText, /User ID: \*123456\*/);
  assert.match(summaryText, /Server ID: \*9402\*/);
  assert.match(summaryText, /Aqaa\./);
  assert.ok(!summaryText.includes('Malaysia (MY)) (Malaysia'));

  sent.length = 0;
  await payAutoWithQris(userA);

  const requests = mock.requests.slice(start);
  const detail = requests.find((request) => request.method === 'GET' && request.path === '/v1/item/3342');
  assert.equal(detail.query.provider_qty, '50000');

  const invoice = requests.find((request) => request.method === 'POST' && request.path === '/v1/balance');
  assert.equal(invoice.body.amount, 56000, 'nominal top up = nominal 50.000 + biaya produk 6.000');
  assert.equal(invoice.body.amount - 50000, 6000, 'biaya produk masuk ke tagihan');

  const lock = requests.find((request) => request.method === 'POST' && request.path === '/v1/item/lock');
  assert.equal(lock.body.item_id, 3342);
  assert.equal(lock.body.quantity, 1);

  const create = requests.find((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(create.body.carts[0].item_id, 3342);
  assert.equal(create.body.carts[0].zone_id, '9402');
  assert.equal(create.body.carts[0].provider_qty, 50000);
  const note = JSON.parse(create.body.carts[0].note);
  assert.deepEqual(note, { target: '123456', provider_qty: 50000, zone_id: '9402' });
  assert.match(create.body.lock_token, /^LCK-/);

  const output = allTextSince(0);
  assert.match(output, /SN-ABC123/);
});

await test('SMM order sends JSON note with target, opt_smm, comment_smm', async () => {
  const smmUser = makeCtx('2222222@s.whatsapp.net');
  const start = mock.requests.length;

  sent.length = 0;
  await press(smmUser, 'buy:1725');
  assert.match(lastBody(), /Link Target|target SMM/i);
  await sendText(smmUser, 'https://instagram.com/p/abc');
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'pay:auto');
  await payAutoWithQris(smmUser);

  const create = mock.requests.slice(start).find((request) => request.method === 'POST' && request.path === '/v1/trx');
  const note = JSON.parse(create.body.carts[0].note);
  assert.equal(note.target, 'https://instagram.com/p/abc');
  assert.deepEqual(note.opt_smm, []);
  assert.equal(note.comment_smm, '');
});

await test('validation NOT_FOUND lets user retry the ID', async () => {
  const vUser = makeCtx('3333333@s.whatsapp.net');
  sent.length = 0;
  await press(vUser, 'validate:3342');
  await sendText(vUser, '000');
  assert.match(lastBody(), /Server ID/);
  sent.length = 0;
  await sendText(vUser, '9402');
  assert.match(allTextSince(0), /tidak ditemukan/i);
  assert.equal(getSession(`validate:${vUser.jid}`)?.step, 'customer_id');
  await sendText(vUser, '777');
  assert.match(lastBody(), /Server ID/);
  sent.length = 0;
  await sendText(vUser, '9402');
  assert.match(allTextSince(0), /Aqaa\./);
});

await test('purchase quantity can be changed and total updates', async () => {
  const qUser = makeCtx('4444444@s.whatsapp.net');
  sent.length = 0;
  await press(qUser, 'buy:1001');
  assert.match(JSON.stringify(last().payload), /45\.000/);
  await sendText(qUser, 'jumlah 3');
  assert.match(JSON.stringify(last().payload), /135\.000/);
  const order = getSession(`order:${qUser.jid}`);
  assert.equal(order.quantity, 3);
  assert.equal(order.step, 'confirm');
});

await test('qty change to invalid value is rejected', async () => {
  const qUser = makeCtx('4444444@s.whatsapp.net');
  sent.length = 0;
  await sendText(qUser, 'jumlah 0');
  assert.match(lastBody(), /1 - 1000/);
  assert.equal(getSession(`order:${qUser.jid}`)?.step, 'confirm');
  await sendText(qUser, 'batal');
  assert.equal(getSession(`order:${qUser.jid}`), null);
});

await test('lost response recovers via GET /v1/trx/{ref} without duplicate order', async () => {
  const tUser = makeCtx('5555555@s.whatsapp.net');
  const start = mock.requests.length;
  mock.loseNextOrderResponse = true;

  sent.length = 0;
  await press(tUser, 'buy:1001');
  await payAutoWithQris(tUser);

  const creates = mock.requests.slice(start).filter((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(creates.length, 1);
  const check = mock.requests.slice(start).find((request) => request.method === 'GET' && request.path === `/v1/trx/${creates[0].body.ref_id}`);
  assert.ok(check, 'harus cek transaksi dengan ref yang sama');
  assert.ok(allTextSince(0).includes('user@mail.com|secret'));
  assert.equal(db.listUserOrders(tUser.jid).length, 1);
  assert.equal(db.listUserOrders(tUser.jid)[0].terminal, true);
});

await test('timeout without record keeps ref and succeeds on retry with the same ref', async () => {
  const tUser = makeCtx('6666666@s.whatsapp.net');
  const start = mock.requests.length;
  mock.failNextOrderNoRecord = true;

  sent.length = 0;
  await press(tUser, 'buy:1001');
  await payAutoWithQris(tUser);
  assert.match(allTextSince(0), /tidak perlu membayar lagi/);

  // Dilanjutkan sendiri, tanpa pembeli menekan apa pun.
  await (await import('../src/services/paymentService.js')).pollPendingPayments({ force: true });
  const creates = mock.requests.slice(start).filter((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(creates.length, 2);
  assert.equal(creates[0].body.ref_id, creates[1].body.ref_id);
  assert.equal(db.listUserOrders(tUser.jid).length, 1);
});

await test('uncertain order releases stock lock and continues by itself', async () => {
  const cUser = makeCtx('7777777@s.whatsapp.net');
  // siapkan validated cache + masuk ke step provider_qty
  await press(cUser, 'validate:3342');
  await sendText(cUser, '123456');
  await sendText(cUser, '9402');

  sent.length = 0;
  await press(cUser, 'buy:3342');
  await sendText(cUser, '50000');
  mock.failNextOrderNoRecord = true;
  await payAutoWithQris(cUser);

  // Pembeli sudah lunas: kunci stok dilepas, sesi chat bebas, dan pesanannya dilanjutkan sendiri.
  assert.ok(mock.locks.size > 0 && [...mock.locks.values()].at(-1).released);
  assert.equal(getSession(`order:${cUser.jid}`), null);
  await (await import('../src/services/paymentService.js')).pollPendingPayments({ force: true });
  assert.equal(db.listUserOrders(cUser.jid).length, 1);
});

await test('manual order is pending and notifier sends update with license', async () => {
  const mUser = makeCtx('8888888@s.whatsapp.net');
  sent.length = 0;
  await press(mUser, 'buy:900');
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'pay:auto');
  const start = mock.requests.length;
  await payAutoWithQris(mUser);

  const create = mock.requests.slice(start).find((request) => request.method === 'POST' && request.path === '/v1/trx');
  const refId = create.body.ref_id;
  const record = db.getOrder(refId);
  assert.equal(record.terminal, false);
  assert.equal(record.status, 'pending');

  const saved = mock.created.get(refId);
  saved.data.status = 'completed';
  saved.data.items[0].status = 'sent';
  saved.data.items[0].product_license = 'LIC-MANUAL-1';

  sent.length = 0;
  const notifier = createNotifier({ api, logger, getSock: () => sock });
  await notifier.poll();
  assert.ok(allTextSince(0).includes('Update Pesanan'), JSON.stringify(logs));
  assert.ok(allTextSince(0).includes('LIC-MANUAL-1'));
  assert.equal(db.getOrder(refId).terminal, true);
  assert.equal(db.getOrder(refId).notifiedAt != null, true);
});

console.log('\n▶ Top up, history, admin');

await test('topup channel list shows active and inactive channels', async () => {
  const tUser = makeCtx('9999999@s.whatsapp.net');
  sent.length = 0;
  assert.equal(await press(tUser, 'menu:topup'), 'menu');
  const rows = lastRows();
  assert.ok(rows.some((row) => /⛔ VA BCA/.test(row.title)));
  assert.ok(rows.some((row) => /QRIS Custom/.test(row.title)));
  assert.ok(rows.some((row) => row.id === 'menu:home'));
});

await test('inactive channel selection is rejected', async () => {
  const tUser = makeCtx('9999999@s.whatsapp.net');
  sent.length = 0;
  await press(tUser, 'topup:create:VA_BCA');
  assert.match(lastBody(), /nonaktif/i);
});

await test('topup validates amount range, creates payment, handles lost response with same ref', async () => {
  const tUser = makeCtx('9999999@s.whatsapp.net');
  const start = mock.requests.length;

  sent.length = 0;
  await press(tUser, 'topup:create:QRIS_CUSTOM');
  assert.match(lastBody(), /Min:/);

  sent.length = 0;
  await sendText(tUser, '5000');
  assert.match(lastBody(), /minimal/i);

  sent.length = 0;
  await sendText(tUser, 'abc');
  assert.match(lastBody(), /tidak valid/i);

  mock.loseNextTopupResponse = true;
  sent.length = 0;
  const topupCountBefore = mock.topups.size;
  await sendText(tUser, '50.000');
  assert.equal(mock.topups.size, topupCountBefore + 1);
  const refId = [...mock.topups.keys()].pop();
  // Respons hilang → recovery menampilkan tagihan yang sama.
  assert.match(textsSince(0), /pay\.test\/invoice\/1/);
  assert.equal(db.getTopup(refId).status, 'pending');

  const topupPosts = mock.requests.slice(start).filter((request) => request.path === '/v1/balance');
  assert.equal(topupPosts.length, 1);
  assert.equal(topupPosts[0].body.amount, 50000);
  assert.equal(topupPosts[0].body.code, 'QRIS_CUSTOM');

  // Notifier: topup paid → user dapat notifikasi.
  const saved = mock.topups.get(refId);
  saved.data.status = 'paid';
  sent.length = 0;
  const notifier = createNotifier({ api, logger, getSock: () => sock });
  await notifier.poll();
  assert.ok(allTextSince(0).includes('Update Top Up'), JSON.stringify(logs));
  assert.ok(allTextSince(0).includes('paid'));
  assert.equal(db.getTopup(refId).terminal, true);
});

await test('history and transaction detail respect ownership', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1212121@s.whatsapp.net');

  sent.length = 0;
  await sendText(userA, '!riwayat');
  const rows = lastRows();
  assert.ok(rows.length >= 1);
  assert.ok(rows[0].id.startsWith('trx:detail:'));

  const refId = db.listUserOrders(userA.jid)[0].refId;
  sent.length = 0;
  await press(userA, `trx:detail:${refId}`);
  assert.match(allTextSince(0), /Status Transaksi/);

  sent.length = 0;
  await press(other, `trx:detail:${refId}`);
  assert.match(lastBody(), /tidak ditemukan/i);

  sent.length = 0;
  await sendText(owner, `!trx ${refId}`);
  assert.match(allTextSince(0), /Status Transaksi/);

  // Riwayat kosong: payload harus objek tombol, bukan string JID.
  const empty = makeCtx('1717171@s.whatsapp.net');
  sent.length = 0;
  await sendText(empty, '!riwayat');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, empty.jid);
  assert.equal(typeof sent[0].payload, 'object');
  assert.match(textsSince(0), /Riwayat Order/);
  assert.match(lastBody(), /belum punya riwayat/i);
  assert.deepEqual(lastButtonIds().sort(), ['menu:catalog', 'menu:home']);
});

await test('balance is owner-only by default', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1313131@s.whatsapp.net');

  sent.length = 0;
  await sendText(other, '!saldo');
  assert.match(lastBody(), /hanya bisa dilihat admin/i);

  sent.length = 0;
  await press(other, 'menu:balance');
  assert.match(lastBody(), /hanya bisa dilihat admin/i);

  sent.length = 0;
  await sendText(owner, '!saldo');
  assert.match(allTextSince(0), /250\.000/);

  sent.length = 0;
  await sendText(other, '!settings');
  assert.equal(sent.length, 0, 'non-owner tidak boleh melihat settings');
});

await test('broadcast requires confirmation, skips opted-out users, and is owner-only', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1414141@s.whatsapp.net');

  sent.length = 0;
  await sendText(owner, '!broadcast halo semua');
  assert.match(lastBody(), /confirm/i);

  sent.length = 0;
  await sendText(other, '!broadcast confirm spam');
  assert.equal(sent.length, 0);

  sent.length = 0;
  await sendText(other, '!stop');
  assert.equal(db.isOptedOut(other.jid), true);

  const targetsBefore = db.listBroadcastUsers().map((user) => user.jid);
  assert.ok(!targetsBefore.includes(other.jid));

  // Percepat jeda broadcast untuk test.
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => originalSetTimeout(fn, 0);
  try {
    sent.length = 0;
    await sendText(owner, '!broadcast confirm Info promo');
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
  const broadcasts = sent.filter((entry) => String(entry.payload?.text || '').includes('Info promo'));
  assert.equal(broadcasts.length, targetsBefore.length);
  assert.ok(broadcasts.every((entry) => !entry.to.includes(other.jid)));
  assert.ok(broadcasts.every((entry) => String(entry.payload.text).includes('!stop')));
});

await test('owner admin commands: stats, locks, leaderboard, settings', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);

  sent.length = 0;
  await sendText(owner, '!stats');
  assert.match(lastBody(), /Laporan Hari Ini/);

  sent.length = 0;
  await sendText(owner, '!locks');
  assert.match(lastBody(), /Stok Lock/i);

  sent.length = 0;
  await sendText(owner, '!leaderboard');
  assert.match(lastBody(), /Top 10 Reseller/);
  assert.ok(!lastBody().includes('6281234567890'), 'nomor lengkap disensor');

  sent.length = 0;
  await sendText(owner, '!settings');
  assert.match(lastBody(), /Pengaturan Aktif/);
  assert.ok(!lastBody().includes('test_key_smoke'), 'API key tidak ditampilkan');
});

await test('owner panel: only owner can open, balance/mutations/stats work', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1818181@s.whatsapp.net');

  // Non-owner ditolak di perintah dan tombol.
  sent.length = 0;
  await sendText(other, '!admin');
  assert.match(lastBody(), /Hubungi admin/i);

  sent.length = 0;
  await sendText(other, '!mutasi');
  assert.equal(sent.length, 0);

  sent.length = 0;
  await press(other, 'admin:open');
  assert.match(lastBody(), /khusus owner\/admin/i);

  sent.length = 0;
  await press(other, 'admin:balance');
  assert.match(lastBody(), /khusus owner\/admin/i);

  // Owner melihat panel dan isinya.
  sent.length = 0;
  await sendText(owner, '!admin');
  assert.match(lastBody(), /Menu khusus owner\/admin/);
  assert.match(lastBody(), /PANEL ADMIN/);
  const ids = lastRows().map((row) => row.id);
  assert.ok(ids.includes('admin:balance'));
  assert.ok(ids.includes('admin:mutations'));
  assert.ok(ids.includes('admin:stats'));

  sent.length = 0;
  await press(owner, 'admin:balance');
  assert.match(allTextSince(0), /250\.000/);

  sent.length = 0;
  await press(owner, 'admin:mutations');
  assert.match(allTextSince(0), /Mutasi Saldo Terakhir/);
  assert.match(allTextSince(0), /100\.000/);

  sent.length = 0;
  await sendText(owner, '!mutasi');
  assert.match(allTextSince(0), /Mutasi Saldo Terakhir/);

  sent.length = 0;
  await press(owner, 'admin:stats');
  assert.match(lastBody(), /Laporan Hari Ini/);
});

console.log('\n▶ Odd interactions');

await test('help command shows help text (not menu)', async () => {
  const u = makeCtx('1515151@s.whatsapp.net');
  sent.length = 0;
  assert.equal(await sendText(u, '!help'), 'menu');
  assert.match(lastBody(), /BANTUAN/);
  assert.match(lastBody(), /topup/);
  // Alur otomatis: tagihan QRIS/e-wallet dulu, order setelah lunas.
  assert.match(lastBody(), /tagihan QRIS\/e-wallet/i);
  assert.match(lastBody(), /pembayaran terverifikasi/i);
  assert.doesNotMatch(lastBody(), /saldo reseller dipotong langsung/i);
  sent.length = 0;
  assert.equal(await sendText(u, '.help'), 'menu', 'prefix . harus diterima di chat pribadi');
  assert.match(lastBody(), /prefix \. ! # \$ \//);
  sent.length = 0;
  assert.equal(await sendText(u, '.menu'), 'menu', 'prefix . harus membuka menu');
});

await test('out of stock product disables Beli button', async () => {
  const u = makeCtx('1616161@s.whatsapp.net');
  const original = catalogPayload.data[1].products[0].variants[0].stock;
  catalogPayload.data[1].products[0].variants[0].stock = 0;
  const { SekaliPayClient: Client } = await import('../src/sekalipay.js');
  const freshApi = new Client();
  const ctx = { ...u, api: freshApi };
  sent.length = 0;
  await press(ctx, 'view:900');
  assert.ok(!lastButtonIds().includes('buy:900'));
  assert.match(lastBody(), /habis/i);
  catalogPayload.data[1].products[0].variants[0].stock = original;
});

await test('cancel clears lock and state; menu during input clears flow', async () => {
  const u = makeCtx('1717171@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1725');
  assert.equal(getSession(`order:${u.jid}`)?.step, 'target');
  await sendText(u, '!menu');
  assert.equal(getSession(`order:${u.jid}`), null);
});

console.log('\n▶ Payment flow (auto & manual)');

await test('dynamic form: field SMM tambahan, field opsional bisa skip, field wajib tidak', async () => {
  const u = makeCtx('2121212@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1800');
  assert.match(lastBody(), /Link Post/);
  assert.ok(!lastButtonIds().includes('store:skip'), 'field wajib tanpa tombol lewati');
  sent.length = 0;
  await sendText(u, 'skip');
  assert.match(lastBody(), /wajib diisi/i);
  await sendText(u, 'https://instagram.com/p/xyz');
  assert.match(lastBody(), /Opsi Tambahan/);
  assert.ok(lastButtonIds().includes('store:skip'), 'field opsional punya tombol lewati');
  await press(u, 'store:skip');
  assert.match(lastBody(), /Komentar/);
  sent.length = 0;
  await sendText(u, 'keren');
  assert.deepEqual(lastButtonIds(), ['pay:auto', 'pay:manual', 'order:cancel']);
  const start = mock.requests.length;
  await payAutoWithQris(u);
  const create = mock.requests.slice(start).find((r) => r.method === 'POST' && r.path === '/v1/trx');
  const note = JSON.parse(create.body.carts[0].note);
  assert.equal(note.target, 'https://instagram.com/p/xyz');
  assert.deepEqual(note.opt_smm, []);
  assert.equal(note.comment_smm, 'keren');
});

await test('customer_topup: invoice QRIS, poll paid, order dibuat otomatis', async () => {
  const originalStrategy = config.payment.auto.strategy;
  config.payment.auto.strategy = 'customer_topup';
  try {
    const u = makeCtx('3131313@s.whatsapp.net');
    sent.length = 0;
    const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    assert.ok(lastRows().some((row) => row.id === 'payment:channel:QRIS_CUSTOM'));
    sent.length = 0;
    await press(u, 'payment:channel:QRIS_CUSTOM');
    assert.equal(
      mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length,
      trxBefore,
      'order tidak dibuat sebelum pembayaran lunas'
    );
    const topupEntry = [...mock.topups.values()].pop();
    const refTopup = topupEntry.data.ref_id;
    assert.match(refTopup, /^TP-/);
    assert.ok(sent.some((entry) => entry.payload?.interactive?.header?.image), 'QR dikirim sebagai gambar');
    assert.equal(topupEntry.data.price, 45000, 'nominal masuk = harga order');
    assert.ok(topupEntry.data.amount > 45000, 'biaya channel ditambahkan SekaliPay di total tagihan');
    const payButtons = last().payload.interactive.nativeFlow.buttons;
    assert.ok(payButtons.some((b) => b.type === 'cta_url' && b.url === 'https://pay.test/invoice/1'), 'tombol buka link');
    assert.ok(payButtons.some((b) => b.id === 'order:cancel'), 'tombol batal');
    assert.ok(payButtons.some((b) => b.id === 'menu:help'), 'tombol bantuan');
    assert.equal(payButtons.length, 3, 'maksimal 3 tombol');
    assert.equal(sent.filter((entry) => entry.to === u.jid).length, 1, 'QR dan tombol dalam satu pesan');

    topupEntry.data.status = 'paid';
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    assert.equal(
      mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length,
      trxBefore + 1,
      'order dibuat setelah pembayaran lunas'
    );

    const create = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').pop();
    assert.equal(create.body.carts[0].item_id, 1001);
    assert.notEqual(create.body.ref_id, refTopup, 'ref order beda dari ref top up');
    assert.match(create.body.ref_id, /^WA-/);
    assert.ok(sent.some((entry) => payloadText(entry).includes('user@mail.com|secret')));
    const orders = db.listUserOrders(u.jid);
    assert.equal(orders.length, 1);
    assert.equal(db.getPendingPurchase(refTopup), null);
  } finally {
    config.payment.auto.strategy = originalStrategy;
  }
});

await test('QR dari payment_link dibuat sebagai PNG murni JS saat qr_link null', async () => {
  const u = makeCtx('3838383@s.whatsapp.net');
  sent.length = 0;
  await sendPaymentQr(u, {
    payment_link: 'https://pay.test/invoice/1',
    qr_link: null,
    amount: 46000
  });
  const image = sent.find((entry) => entry.to === u.jid && entry.payload?.interactive?.header?.image)
    ?.payload?.interactive?.header?.image;
  assert.ok(Buffer.isBuffer(image), 'QR dikirim sebagai buffer gambar di header pesan');
  assert.deepEqual([...image.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'file PNG valid');
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  assert.equal(width, height, 'QR persegi');
  assert.ok(width > 100 && width <= config.payment.qrImageWidth, 'ukuran QR masuk akal');
  assert.ok(image.length > 500, 'isi PNG tidak kosong');
});

await test('pembayaran otomatis tetap buat QR walau saldo cukup, lalu lanjutkan order', async () => {
  mock.balance = 1000;
  try {
    const u = makeCtx('3232323@s.whatsapp.net');
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    assert.ok(lastRows().some((row) => row.id === 'payment:channel:QRIS_CUSTOM'), 'opsi top up muncul');
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const topupEntry = [...mock.topups.values()].pop();
    assert.equal(topupEntry.data.price, 45000);
    topupEntry.data.status = 'paid';
    mock.balance += topupEntry.data.price;
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    const create = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').pop();
    assert.equal(create.body.carts[0].item_id, 1001);
    assert.ok(sent.some((entry) => payloadText(entry).includes('user@mail.com|secret')));
  } finally {
    mock.balance = 250000;
  }
});

await test('customer_topup: harga masuk kurang → paid_but_insufficient, tambah tagihan, lalu order', async () => {
  const originalStrategy = config.payment.auto.strategy;
  config.payment.auto.strategy = 'customer_topup';
  try {
    const u = makeCtx('3333333@s.whatsapp.net');
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    mock.insufficientNextTopup = true;
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const first = [...mock.topups.values()].pop();
    const ref1 = first.data.ref_id;
    assert.ok(first.data.price < 45000);
    first.data.status = 'paid';

    const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    assert.equal(
      mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length,
      trxBefore,
      'tidak buat order saat saldo masuk kurang'
    );
    assert.equal(db.getPendingPurchase(ref1).status, 'paid_but_insufficient');
    assert.match(lastBody(), /kurang/i);
    const userButtons = sent
      .filter((entry) => entry.to === u.jid)
      .flatMap((entry) => (entry.payload?.interactive?.nativeFlow?.buttons || []).map((button) => button.id));
    assert.ok(userButtons.includes('payment:addinvoice'));

    sent.length = 0;
    await press(u, 'payment:addinvoice');
    assert.ok(lastRows().some((row) => row.id === 'payment:channel:QRIS_CUSTOM'));
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const second = [...mock.topups.values()].pop();
    assert.notEqual(second.data.ref_id, ref1, 'tagihan tambahan memakai ref baru');
    second.data.status = 'paid';
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    const create = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').pop();
    assert.equal(create.body.carts[0].item_id, 1001);
    assert.equal(db.listUserOrders(u.jid).length, 1);
  } finally {
    config.payment.auto.strategy = originalStrategy;
    mock.insufficientNextTopup = false;
  }
});

await test('tagihan kedaluwarsa tidak membuat order', async () => {
  const originalStrategy = config.payment.auto.strategy;
  config.payment.auto.strategy = 'customer_topup';
  try {
    const u = makeCtx('3939393@s.whatsapp.net');
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const topupEntry = [...mock.topups.values()].pop();
    const ref = topupEntry.data.ref_id;
    db.updatePendingPurchase(ref, { expiresAt: Date.now() - 1000 });
    const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
    sent.length = 0;
    await pollPendingPayments({ force: true, api, sock });
    assert.equal(mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length, trxBefore);
    assert.match(lastBody(), /kedaluwarsa/i);
    assert.equal(db.getPendingPurchase(ref), null);
  } finally {
    config.payment.auto.strategy = originalStrategy;
  }
});

await test('owner !checkpayment mengecek tagihan dan melanjutkan order saat lunas', async () => {
  const originalStrategy = config.payment.auto.strategy;
  config.payment.auto.strategy = 'customer_topup';
  try {
    const u = makeCtx('3838383@s.whatsapp.net');
    const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:auto');
    await press(u, 'payment:channel:QRIS_CUSTOM');
    const topupEntry = [...mock.topups.values()].pop();
    const ref = topupEntry.data.ref_id;

    sent.length = 0;
    await sendText(owner, `!checkpayment ${ref}`);
    assert.match(allTextSince(0), /Status Pembayaran/i);

    topupEntry.data.status = 'paid';
    sent.length = 0;
    await sendText(owner, `!checkpayment ${ref}`);
    const create = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').pop();
    assert.equal(create.body.carts[0].item_id, 1001);
    assert.ok(sent.some((entry) => entry.to === u.jid && payloadText(entry).includes('user@mail.com|secret')));
    assert.match(allTextSince(0), /lunas/i);
  } finally {
    config.payment.auto.strategy = originalStrategy;
  }
});

await test('manual payment: bukti dikirim, owner dapat Approve/Reject, approve membuat order', async () => {
  const u = makeCtx('3434343@s.whatsapp.net');
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:manual');
  assert.match(lastBody(), /Pembayaran Manual/i);
  assert.equal(getSession(`order:${u.jid}`).step, 'manual_waiting_payment');
  const refId = getSession(`order:${u.jid}`).manualOrderId;
  assert.match(refId, /^WA-/);

  const proof = {
    key: { id: 'proof-1', remoteJid: u.jid, fromMe: false },
    message: { imageMessage: { caption: 'sudah transfer', mimetype: 'image/jpeg' } }
  };
  sent.length = 0;
  await sendText({ ...u, message: proof }, 'sudah transfer');
  assert.match(allTextSince(0), /Bukti pembayaran diterima/i);
  const record = db.getManualOrder(refId);
  assert.equal(record.status, 'waiting_approval');

  const ownerNotifs = sent.filter((entry) => entry.to === '6281234567890@s.whatsapp.net');
  assert.ok(ownerNotifs.length >= 1, 'owner mendapat notifikasi');
  const ownerButtons = ownerNotifs.flatMap((entry) =>
    (entry.payload?.interactive?.nativeFlow?.buttons || []).map((button) => button.id)
  );
  assert.ok(ownerButtons.includes(`admin:approve:${refId}`));
  assert.ok(ownerButtons.includes(`admin:reject:${refId}`));

  const start = mock.requests.length;
  sent.length = 0;
  await press(owner, `admin:approve:${refId}`);
  const create = mock.requests.slice(start).find((r) => r.method === 'POST' && r.path === '/v1/trx');
  assert.equal(create.body.ref_id, refId);
  assert.equal(db.getManualOrder(refId).status, 'approved');
  assert.ok(db.getOrder(refId), 'order tersimpan');
  assert.ok(sent.some((entry) => entry.to === u.jid && payloadText(entry).includes('user@mail.com|secret')));
  assert.equal(getSession(`order:${u.jid}`), null);
});

await test('manual payment: reject tidak memotong saldo dan user diberi tahu', async () => {
  const u = makeCtx('3535353@s.whatsapp.net');
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:manual');
  const refId = getSession(`order:${u.jid}`).manualOrderId;
  const proof = {
    key: { id: 'proof-2', remoteJid: u.jid, fromMe: false },
    message: { imageMessage: { caption: 'bukti', mimetype: 'image/jpeg' } }
  };
  await sendText({ ...u, message: proof }, 'bukti');
  const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
  sent.length = 0;
  await press(owner, `admin:reject:${refId}`);
  assert.equal(mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length, trxBefore);
  assert.equal(db.getManualOrder(refId).status, 'rejected');
  assert.equal(db.getOrder(refId), null);
  assert.ok(sent.some((entry) => entry.to === u.jid && /ditolak/i.test(payloadText(entry))));
  assert.equal(getSession(`order:${u.jid}`), null);
});

await test('manual payment: deductAfterApproval=false hanya mencatat approval', async () => {
  const original = config.payment.manual.deductAfterApproval;
  config.payment.manual.deductAfterApproval = false;
  try {
    const u = makeCtx('3636363@s.whatsapp.net');
    const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
    sent.length = 0;
    await press(u, 'buy:1001');
    await press(u, 'pay:manual');
    const refId = getSession(`order:${u.jid}`).manualOrderId;
    const proof = {
      key: { id: 'proof-3', remoteJid: u.jid, fromMe: false },
      message: { imageMessage: { caption: 'bukti', mimetype: 'image/jpeg' } }
    };
    await sendText({ ...u, message: proof }, 'bukti');
    const trxBefore = mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length;
    sent.length = 0;
    await press(owner, `admin:approve:${refId}`);
    assert.equal(mock.requests.filter((r) => r.method === 'POST' && r.path === '/v1/trx').length, trxBefore);
    assert.equal(db.getManualOrder(refId).status, 'approved');
    assert.ok(sent.some((entry) => entry.to === u.jid && /dikonfirmasi/i.test(payloadText(entry))));
  } finally {
    config.payment.manual.deductAfterApproval = original;
  }
});

await test('manual payment: non-owner tidak bisa approve/reject', async () => {
  const u = makeCtx('3737374@s.whatsapp.net');
  const other = makeCtx('3737375@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:manual');
  const refId = getSession(`order:${u.jid}`).manualOrderId;
  sent.length = 0;
  await press(other, `admin:approve:${refId}`);
  assert.match(lastBody(), /khusus owner\/admin/i);
  assert.equal(db.getManualOrder(refId).status, 'waiting_payment');
});

await test('postpaid: inquiry lalu order memakai inquiry_token', async () => {
  const u = makeCtx('3737373@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1500');
  assert.match(lastBody(), /Nomor Meter/i);
  const inquiryStart = mock.requests.length;
  sent.length = 0;
  await sendText(u, '1234567890');
  const inquiryReq = mock.requests.slice(inquiryStart).find((r) => r.path === '/v1/trx/inquiry');
  assert.ok(inquiryReq, 'inquiry dipanggil');
  assert.equal(inquiryReq.body.item_id, 1500);
  assert.equal(inquiryReq.body.target, '1234567890');
  assert.match(lastBody(), /Detail Tagihan/);
  assert.match(lastBody(), /Budi Santoso/);
  assert.match(lastBody(), /Desember 2026/);
  assert.match(lastBody(), /135\.000/);

  const start = mock.requests.length;
  await payAutoWithQris(u);
  const create = mock.requests.slice(start).find((r) => r.method === 'POST' && r.path === '/v1/trx');
  assert.equal(create.body.carts[0].item_id, 1500);
  assert.equal(create.body.carts[0].inquiry_token, 'INQ-TOKEN-1');
});

// ---------- Katalog lanjutan, top up, menu ----------
console.log('\n▶ Katalog lanjutan, menu, top up');


await test('category aliases map case-insensitively; unknown goes to lainnya', () => {
  assert.equal(resolveCategoryKey('Top Up Game'), 'game');
  assert.equal(resolveCategoryKey('GAMES'), 'game');
  assert.equal(resolveCategoryKey('Dompet Digital'), 'ewallet');
  assert.equal(resolveCategoryKey('Paket Data'), 'data');
  assert.equal(resolveCategoryKey('LISTRIK'), 'tagihan');
  assert.equal(resolveCategoryKey('Sosial Media'), 'smm');
  assert.equal(resolveCategoryKey('Gift Card'), 'voucher');
  assert.equal(resolveCategoryKey('Pulsa Reguler'), 'pulsa');
  assert.equal(resolveCategoryKey('Sesuatu Aneh'), 'lainnya');
  const item = {
    id: 1,
    category: 'Umum',
    productName: 'Top Up Game Mobile Legends',
    variantName: '86 Diamonds',
    sku: 'ML-1'
  };
  assert.equal(getItemCategory(item), 'game');
});

await test('region is detected from prefix codes and product-level region field', async () => {
  const { extractRegion, getItemInfo } = await import('../src/services/catalogGroups.js');
  assert.equal(extractRegion('ID 86 Diamonds').region, 'Indonesia');
  assert.equal(extractRegion('86 Diamonds MY').region, 'Malaysia');
  assert.equal(extractRegion('Indonesia 86 Diamonds').region, 'Indonesia');
  assert.equal(extractRegion('86 Diamonds').region, null);

  const rows = normalizeCatalog({
    data: [
      {
        id: 7,
        name: 'Game',
        products: [
          {
            id: 70,
            name: 'Free Fire',
            region: 'Indonesia',
            variants: [
              { id: 700, name: '70 Diamonds', price: 10000, stock: 1, order_process: 'auto' }
            ]
          }
        ]
      }
    ]
  });
  assert.equal(getItemInfo(rows[0]).region, 'Indonesia');
});

await test('region is detected from raw region field aliases and game SKU', async () => {
  const { getItemInfo } = await import('../src/services/catalogGroups.js');
  const rows = normalizeCatalog({
    data: [
      {
        id: 8,
        name: 'Game',
        products: [
          {
            id: 80,
            name: 'Mobile Legends',
            country_code: 'MY',
            variants: [
              { id: 800, sku: 'ML-X', name: '86 Diamonds', price: 10000, stock: 1, order_process: 'auto' }
            ]
          },
          {
            id: 81,
            name: 'Apex Legends',
            variants: [
              { id: 801, sku: 'APEX-SG-60', name: '60 Coins', price: 10000, stock: 1, order_process: 'auto' }
            ]
          }
        ]
      }
    ]
  });
  assert.equal(getItemInfo(rows.find((row) => row.id === 800)).region, 'Malaysia');
  assert.equal(getItemInfo(rows.find((row) => row.id === 801)).region, 'Singapura');
});

await test('popular game ordering and duplicate names are merged', () => {
  const items = [
    { id: 1, category: 'Game', productName: 'Zeta Heroes', variantName: 'Pack', raw: {} },
    { id: 2, category: 'Game', productName: 'FREE  FIRE', variantName: '70', raw: {} },
    { id: 3, category: 'Game', productName: 'Free Fire', variantName: '140', raw: {} },
    { id: 4, category: 'Game', productName: 'Mobile Legends (Indonesia)', variantName: '86', raw: {} },
    { id: 5, category: 'Game', productName: 'Mobile Legends (Malaysia)', variantName: '86', raw: {} },
    { id: 6, category: 'Game', productName: 'Alpha Quest', variantName: '1', raw: {} }
  ];
  const games = groupCatalog(items);
  assert.deepEqual(
    games.map((game) => game.name),
    ['Mobile Legends', 'FREE FIRE', 'Alpha Quest', 'Zeta Heroes']
  );
  assert.equal(games[0].items.length, 2);
  assert.equal(games[1].items.length, 2);
  assert.ok(popularRank('PUBG Mobile') >= 0);
  assert.equal(popularRank('Alpha Quest'), -1);
});

await test('menu sections use premium layout and owner admin row', () => {
  const pageOne = buildMenuSections({ page: 0 });
  assert.deepEqual(pageOne.map((section) => section.title), ['Belanja', 'Pembayaran', 'Fitur']);
  const collect = (opts) => {
    const pages = menuPageCount({ owner: Boolean(opts.owner) });
    const all = [];
    for (let p = 0; p < pages; p += 1) {
      const sections = buildMenuSections({ ...opts, page: p });
      const rows = sections.flatMap((section) => section.rows);
      assert.ok(rows.length <= 10, 'baris menu maksimal 10 per halaman');
      all.push(...rows);
    }
    return all;
  };
  const normalRows = collect({});
  for (const id of ['menu:catalog', 'menu:favorites', 'menu:history', 'menu:topup', 'menu:help', 'menu:grouphelp', 'menu:features:tools:0', 'menu:features:ai:0', 'menu:features:download:0', 'menu:features:sticker:0', 'menu:features:fun:0', 'menu:features:donate:0', 'menu:features:jadibot:0']) {
    assert.ok(normalRows.some((row) => row.id === id), `baris ${id} ada di list menu`);
  }
  assert.ok(!normalRows.some((row) => row.id === 'menu:balance'), 'Cek Saldo hanya untuk owner');
  assert.ok(normalRows.every((row) => row.title.length <= 24 && row.description.length <= 72));
  const ownerRows = collect({ owner: true });
  assert.ok(ownerRows.some((row) => row.id === 'menu:balance'));
  assert.ok(ownerRows.some((row) => row.id === 'admin:open'));
  assert.ok(ownerRows.some((row) => row.id === 'menu:ownerhelp'), 'Fitur Owner tampil di menu owner');
  assert.ok(ownerRows.some((row) => row.id === 'menu:features:jpm:0'), 'JPM tampil di menu owner');
  assert.ok(menuPageCount({ owner: true }) >= 2, 'menu owner berhalaman');
  for (const id of ['menu:ownerhelp', 'menu:features:channel:0', 'menu:features:jpm:0', 'admin:open']) {
    assert.ok(!normalRows.some((row) => row.id === id), `${id} tidak tampil untuk non-owner`);
  }
  assert.match(maskOwnerNumber('6281234567890'), /^6281••••890$/);
  // Label nomor owner (Bot Info) dan status owner (User Info) harus berbeda.
  const normalText = buildMenuText({ owner: false, senderNumber: '628111' });
  const ownerText = buildMenuText({ owner: true, senderNumber: '628111' });
  assert.match(normalText, /◦ Owner : 6281••••890/);
  assert.match(normalText, /◦ Status Owner : ❌/);
  assert.match(ownerText, /◦ Status Owner : ✅/);
  for (const name of ['menuowner', 'menuchannel', 'menujpm', 'menuadmin']) {
    assert.ok(ownerText.includes(`!${name}`), `${name} tampil untuk owner`);
    assert.ok(!normalText.includes(`!${name}`), `${name} tidak tampil untuk non-owner`);
  }
  assert.match(ownerText, /© aksz[^\n]*AKSZYN STORE/);
  assert.equal((normalText.match(/◦ Owner :/g) || []).length, 1);
});

await test('group menu shows group section and accepts prefixes . ! # $ /', async () => {
  const rows = [];
  for (let p = 0; p < menuPageCount(); p += 1) {
    const sectionList = buildMenuSections({ isGroup: true, page: p });
    rows.push(...sectionList.flatMap((section) => section.rows));
  }
  assert.ok(rows.some((row) => row.id === 'menu:grouphelp'));
  assert.ok(rows.length > 10, 'semua fitur tersebar di beberapa halaman list');
  const text = buildMenuText({ isGroup: true, groupName: 'Grup Tes' });
  assert.match(text, /Chat : 👥 Grup/);
  assert.match(text, /M E N U  F I T U R/);
  assert.match(text, /Grup Tes/);
  assert.ok(buildMenuSections({ isGroup: true, page: 0 }).flatMap((section) => section.rows).some((row) => row.id === 'menu:grouphelp'), 'Menu Grup ada di halaman pertama menu utama');
  assert.doesNotMatch(text, /[!.]kick/, 'menu utama tidak memuat daftar perintah grup');
  const sendMenuSource = fs.readFileSync('src/index.js', 'utf8').split('async sendMenu(')[1].split('\n    }\n')[0];
  assert.doesNotMatch(sendMenuSource, /sendMessage/, 'menu utama hanya satu pesan, termasuk di grup');
  const groupHelp = categoryMenuText('group', { prefix: '.' });
  assert.match(groupHelp, /\.kick/);
  assert.match(groupHelp, /\.tagall/);
  assert.match(groupHelp, /\.open/);
  assert.match(groupHelp, /\.close/);
  // Menu grup hanya memuat perintah grup.
  for (const cmd of ['warn', 'addnote', 'absen']) assert.ok(groupHelp.includes(`.${cmd}`), `menu grup memuat .${cmd}`);
  for (const cmd of ['calc', 'sticker', 'kuis', 'donatur', 'setnamajadibot', 'admin', 'jpm', 'mode', 'ai', 'play']) {
    assert.doesNotMatch(groupHelp, new RegExp(`\\.${cmd}(\\s|$)`), `menu grup tidak memuat .${cmd}`);
  }
  assert.match(buildMenuText({ isGroup: false }), /!menugroup/);
});

await test('channel response normalization supports all API shapes', () => {
  const raw = {
    service: 'QRIS',
    name: 'QRIS',
    status: 'on',
    minimum: 1000,
    maximum: 5000,
    fee_flat: 100,
    fee_percentage: 0.7
  };
  for (const shape of [
    [raw],
    { data: [raw] },
    { data: { data: [raw] } },
    { data: { channels: [raw] } },
    { channels: [raw] }
  ]) {
    const list = normalizeChannelList(shape);
    assert.equal(list.length, 1);
    assert.equal(list[0].service, 'QRIS');
    assert.equal(list[0].status, 'on');
    assert.equal(list[0].feeFlat, 100);
    assert.equal(list[0].feePercentage, 0.7);
  }
});

await test('topup does not handle isSaldo and saldo stays in balance plugin', async () => {
  const tUser = makeCtx('9999999@s.whatsapp.net');
  sent.length = 0;
  const handler = await sendText(tUser, 'isSaldo');
  assert.notEqual(handler, 'topup');
});

await test('payment gateway webhook verifies signature and is idempotent', async () => {
  const gateway = new SekaliPayBalanceGateway(api, { webhookSecret: 'rahasia' });
  const payload = JSON.stringify({ id: 'evt-1', ref_id: 'TP-TEST-1', status: 'paid', price: 45000 });
  const sig = crypto.createHmac('sha256', 'rahasia').update(payload).digest('hex');
  assert.equal(gateway.verifyWebhook(payload, sig), true);
  assert.equal(gateway.verifyWebhook(payload, `sha256=${sig}`), true);
  assert.equal(gateway.verifyWebhook(payload, 'deadbeef'), false);
  await assert.rejects(() => gateway.refund('TP-TEST-1'), /Refund tidak didukung/);

  const oldSecret = config.payment.webhook.secret;
  config.payment.webhook.secret = 'rahasia';
  try {
    const first = await handleWebhook({ payload, signature: sig, api, sock, logger });
    assert.equal(first.ok, true);
    const duplicate = await handleWebhook({ payload, signature: sig, api, sock, logger });
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.duplicate, true);
    const invalid = await handleWebhook({ payload, signature: 'bad', api, sock, logger });
    assert.equal(invalid.ok, false);
  } finally {
    config.payment.webhook.secret = oldSecret;
    db.deletePendingPurchase('TP-TEST-1');
  }
});

await test('cancel pending invoice keeps record and reconciles if paid later', async () => {
  const u = makeCtx('13131313@s.whatsapp.net');
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:auto');
  await press(u, 'payment:channel:QRIS_CUSTOM');
  const entry = [...mock.topups.values()].pop();
  const refId = entry.data.ref_id;
  assert.ok(entry);
  assert.equal(db.getPendingPurchase(refId)?.status, 'pending');

  sent.length = 0;
  await press(u, 'order:cancel');
  const kept = db.getPendingPurchase(refId);
  assert.ok(kept, 'record pending harus tetap ada setelah cancel');
  assert.equal(kept.status, 'cancel_requested');

  // Invoice ternyata sudah dibayar setelah user membatalkan -> rekonsiliasi membuat order.
  entry.data.status = 'paid';
  const start = mock.requests.length;
  await pollPendingPayments({ force: true, api, sock });
  const orderReq = mock.requests
    .slice(start)
    .find((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.ok(orderReq, 'order harus dibuat setelah invoice cancel_requested ternyata lunas');
  assert.equal(db.getPendingPurchase(refId), null);
});

await test('view once store caches incoming view once messages only', () => {
  clearViewOnceCache();
  assert.equal(
    rememberViewOnce({
      key: { id: 'VO-1' },
      message: { imageMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/x', caption: 'a' } }
    }),
    true
  );
  assert.equal(getViewOnce('VO-1')?.message?.imageMessage?.url, 'https://mmg.whatsapp.net/x');
  assert.equal(
    rememberViewOnce({
      key: { id: 'VO-2' },
      message: { viewOnceMessageV2: { message: { videoMessage: { viewOnce: true } } } }
    }),
    true
  );
  assert.equal(getViewOnce('VO-2')?.message?.viewOnceMessageV2 ? true : false, true);
  assert.equal(rememberViewOnce({ key: { id: 'VO-3' }, message: { imageMessage: { caption: 'biasa' } } }), false);
  assert.equal(getViewOnce('VO-3'), null);
  clearViewOnceCache();
});

await test('view once store saves document view once and ignores quotes of view once', () => {
  clearViewOnceCache();
  assert.equal(
    rememberViewOnce({
      key: { id: 'VO-DOC' },
      message: {
        viewOnceMessageV2: {
          message: { documentMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/doc', fileName: 'rahasia.pdf' } }
        }
      }
    }),
    true
  );
  assert.equal(getViewOnce('VO-DOC')?.message?.viewOnceMessageV2 ? true : false, true);
  // Perintah !rvo yang mengutip view once bukan pesan view once.
  const quote = {
    extendedTextMessage: {
      text: '!rvo',
      contextInfo: {
        stanzaId: 'VO-DOC',
        quotedMessage: { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } }
      }
    },
    messageContextInfo: { deviceListMetadataVersion: 2 }
  };
  assert.equal(isViewOnceContent(quote), false);
  assert.equal(rememberViewOnce({ key: { id: 'VO-CMD' }, message: quote }), false);
  assert.equal(isViewOnceContent({ viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } }), true);
  clearViewOnceCache();
});

await test('rvo resends view once document as normal document', async () => {
  clearViewOnceCache();
  const buffer = Buffer.from('doc-media');
  const u = makeCtx('14282828@s.whatsapp.net');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-DOC' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VO-DOC-2',
          quotedMessage: {
            viewOnceMessageV2: {
              message: { documentMessage: { viewOnce: true, fileName: 'rahasia.pdf', mimetype: 'application/pdf' } }
            }
          }
        }
      }
    }
  };
  u.downloadMediaMessage = async () => buffer;
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.equal(last().payload.document, buffer);
  assert.equal(last().payload.fileName, 'rahasia.pdf');
  assert.match(last().payload.caption, /🔓 \*RVO Terbuka!\*/);
});

await test('rvo prefers cached original view once when quoted message has no url', async () => {
  clearViewOnceCache();
  rememberViewOnce({
    key: { id: 'VO-ORIG', remoteJid: '14262626@s.whatsapp.net' },
    message: {
      viewOnceMessageV2: {
        message: { imageMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/orig', caption: 'dari cache' } }
      }
    }
  });
  const u = makeCtx('14262626@s.whatsapp.net');
  const calls = [];
  const buffer = Buffer.from('cached-media');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-CACHE' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VO-ORIG',
          quotedMessage: { imageMessage: { viewOnce: true, caption: 'quoted tanpa url' } }
        }
      }
    }
  };
  u.downloadMediaMessage = async ({ message }) => {
    calls.push(message);
    return buffer;
  };
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.equal(calls[0]?.key?.id, 'VO-ORIG');
  assert.equal(calls[0]?.message?.viewOnceMessageV2 ? true : false, true);
  assert.equal(last().payload.image, buffer);
  assert.match(last().payload.caption, /🔓 \*RVO Terbuka!\*/);
  assert.match(last().payload.caption, /quoted tanpa url/);
  clearViewOnceCache();
});

await test('view once store prefetches buffer and finds entry by mediaKey', async () => {
  clearViewOnceCache();
  const buffer = Buffer.from('prefetched');
  let downloaded = 0;
  rememberViewOnce(
    {
      key: { id: 'VO-PREFETCH' },
      message: {
        imageMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/pre', mediaKey: 'MK-123' }
      }
    },
    {
      download: async () => {
        downloaded += 1;
        return buffer;
      }
    }
  );
  const byId = findViewOnce({ id: 'VO-PREFETCH' });
  assert.equal(await byId.pending, buffer);
  assert.equal(byId.buffer, buffer);
  assert.equal(downloaded, 1);
  const byKey = findViewOnce({ id: 'BEDA-ID', mediaKey: 'MK-123' });
  assert.equal(byKey?.buffer, buffer);

  // Buffer hasil prefetch dipakai langsung oleh !rvo tanpa download ulang.
  const u = makeCtx('14272727@s.whatsapp.net');
  let downloadCalls = 0;
  u.downloadMediaMessage = async () => {
    downloadCalls += 1;
    throw new Error('tidak boleh dipanggil');
  };
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-PREFETCH' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VO-PREFETCH',
          quotedMessage: { imageMessage: { viewOnce: true, mediaKey: 'MK-123', caption: 'prefetch' } }
        }
      }
    }
  };
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.equal(downloadCalls, 0);
  assert.equal(last().payload.image, buffer);
  clearViewOnceCache();
});

await test('rvo falls back to latest view once in the same chat when quoted id differs', async () => {
  clearViewOnceCache();
  const buffer = Buffer.from('same-chat');
  rememberViewOnce(
    {
      key: { id: 'ID-ASLI', remoteJid: '14303030@s.whatsapp.net' },
      message: { imageMessage: { viewOnce: true, url: 'https://mmg.whatsapp.net/a' } }
    },
    { download: async () => buffer }
  );
  const u = makeCtx('14303030@s.whatsapp.net');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-FALLBACK' },
    message: {
      extendedTextMessage: {
        text: 'rvo',
        contextInfo: {
          stanzaId: 'ID-KUTIPAN-BEDA',
          quotedMessage: { imageMessage: { viewOnce: true, caption: 'quoted kosong' } }
        }
      }
    }
  };
  sent.length = 0;
  assert.equal(await sendText(u, 'rvo'), 'rvo');
  assert.equal(last().payload.image, buffer);
  assert.match(last().payload.caption, /🔓 \*RVO Terbuka!\*/);
  assert.match(last().payload.caption, /quoted kosong/);
  clearViewOnceCache();
});

await test('rvo reads quoted view once media and ignores non-media quotes', () => {
  const makeQuoted = (quotedMessage) => ({
    key: { remoteJid: '12121212@s.whatsapp.net' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: { stanzaId: 'QUOTED-1', participant: '12121212@s.whatsapp.net', quotedMessage }
      }
    }
  });

  const direct = getQuotedMedia(
    makeQuoted({ imageMessage: { viewOnce: true, caption: 'foto', mimetype: 'image/jpeg' } })
  );
  assert.equal(direct.type, 'imageMessage');
  assert.equal(direct.stanzaId, 'QUOTED-1');
  assert.equal(direct.media.caption, 'foto');

  const wrapped = getQuotedMedia(
    makeQuoted({
      viewOnceMessageV2: {
        message: { videoMessage: { viewOnce: true, caption: 'video', mimetype: 'video/mp4' } }
      }
    })
  );
  assert.equal(wrapped.type, 'videoMessage');
  assert.equal(wrapped.wrappedViewOnce, true);

  assert.equal(getQuotedMedia(makeQuoted({ conversation: 'halo' })), null);
  assert.equal(getQuotedMedia({ message: { conversation: '!rvo' } }), null);
});

await test('rvo command asks user to reply and resends view once media', async () => {
  const u = makeCtx('14242424@s.whatsapp.net');
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.match(lastBody(), /Reply pesan \*view once\*/i);

  // Reply ke pesan view once: media dikirim ulang tanpa flag viewOnce.
  const buffer = Buffer.from('media-view-once');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-1' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VIEW-ONCE-1',
          quotedMessage: { imageMessage: { viewOnce: true, caption: 'ini fotonya', mimetype: 'image/png' } }
        }
      }
    }
  };
  u.downloadMediaMessage = async () => buffer;
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.equal(last().payload.image, buffer);
  assert.match(last().payload.caption, /🔓 \*RVO Terbuka!\*/);
  assert.match(last().payload.caption, /ini fotonya/);
  assert.equal(last().payload.viewOnce, undefined);
});

await test('rvo command sends helpful error when media download fails', async () => {
  const u = makeCtx('14252525@s.whatsapp.net');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-2' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'VIEW-ONCE-2',
          quotedMessage: { audioMessage: { viewOnce: true, mimetype: 'audio/ogg; codecs=opus', ptt: true } }
        }
      }
    }
  };
  u.downloadMediaMessage = async () => {
    throw new Error('media expired');
  };
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.match(lastBody(), /Gagal membuka pesan view once/i);
  assert.match(lastBody(), /perangkat tertaut/i);
});

await test('rvo rejects quoted media that is not view once', async () => {
  const u = makeCtx('14262627@s.whatsapp.net');
  u.message = {
    key: { remoteJid: u.jid, id: 'RVO-CMD-3' },
    message: {
      extendedTextMessage: {
        text: '!rvo',
        contextInfo: {
          stanzaId: 'BIASA-1',
          quotedMessage: { imageMessage: { caption: 'foto biasa' } }
        }
      }
    }
  };
  let downloaded = 0;
  u.downloadMediaMessage = async () => {
    downloaded += 1;
    return Buffer.from('x');
  };
  sent.length = 0;
  assert.equal(await sendText(u, '!rvo'), 'rvo');
  assert.match(lastBody(), /bukan View Once/i);
  assert.equal(downloaded, 0);
});

// ---------- Summary ----------
dbModule.flushDatabase();
try {
  fs.rmSync(new URL('../data/smoke-db.json', import.meta.url));
} catch {
  // abaikan
}

await test('rvo client payload patch forces android user agent and drops webInfo', async () => {
  const { patchClientPayloadForViewOnce } = await import('../src/services/viewOnceStore.js');
  globalThis.__akszynRvoClientPatch = false;
  let captured = null;
  const fakeProto = {
    ClientPayload: {
      UserAgent: { Platform: { ANDROID: 0 } },
      encode(message) {
        captured = { ...message, userAgent: { ...message.userAgent } };
        return { finish: () => Buffer.from('ok') };
      }
    }
  };
  assert.equal(patchClientPayloadForViewOnce(fakeProto), true);
  const input = {
    userAgent: { platform: 14, osVersion: '0.1', device: 'Desktop' },
    webInfo: { webSubPlatform: 0 },
    pushName: 'tester'
  };
  fakeProto.ClientPayload.encode(input).finish();
  assert.equal(captured.userAgent.platform, 0);
  assert.equal(captured.userAgent.osVersion, '13');
  assert.equal('webInfo' in input, false);
  assert.equal(patchClientPayloadForViewOnce(fakeProto), true);
  assert.equal(patchClientPayloadForViewOnce(null), false);
  globalThis.__akszynRvoClientPatch = false;
});

// ---------- Fitur grup (akszyn) ----------
const GROUP_JID = '1203630000001@g.us';
const GROUP_ADMIN = '628900000001@s.whatsapp.net';
const GROUP_MEMBER = '628900000002@s.whatsapp.net';
const GROUP_BOT = '628900000003@s.whatsapp.net';
const groupCalls = [];

function makeGroupCtx({ sender = GROUP_MEMBER, admin = false, botAdmin = true, text = '' } = {}) {
  const ctx = makeCtx(GROUP_JID, [sender]);
  const participants = [
    { id: GROUP_ADMIN, jid: GROUP_ADMIN, admin: 'admin' },
    { id: GROUP_MEMBER, jid: GROUP_MEMBER, admin: admin && sender === GROUP_MEMBER ? 'admin' : null },
    { id: GROUP_BOT, jid: GROUP_BOT, admin: botAdmin ? 'admin' : null }
  ];
  if (!participants.some((item) => item.id === sender)) {
    participants.push({ id: sender, jid: sender, admin: admin ? 'admin' : null });
  }
  Object.assign(ctx, {
    isGroup: true,
    groupMetadata: {
      id: GROUP_JID,
      subject: 'Grup Tes',
      desc: 'Deskripsi grup',
      owner: GROUP_BOT,
      creation: 1700000000,
      participants
    },
    participants,
    sender,
    isAdmin: admin,
    botIsAdmin: botAdmin,
    mentionedJids: [],
    quoted: null,
    args: [],
    command: '',
    isCommand: true,
    text,
    restText: text,
    reply: async (body, options = {}) => {
      sent.push({ to: GROUP_JID, payload: { text: body, ...options } });
    },
    deleteMessage: async (target) => {
      sent.push({ to: GROUP_JID, payload: { delete: target.key } });
    }
  });
  return ctx;
}

await test('group store saves settings, warnings, toxic and link detection', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  assert.equal(groupStore.containsLink('ayo join https://contoh.com'), true);
  assert.equal(groupStore.containsLink('halo semua'), false);
  assert.equal(groupStore.containsToxic('dasar goblok', ['goblok']), true);
  assert.equal(groupStore.containsToxic('halo semua', ['goblok']), false);

  const first = groupStore.addWarn(GROUP_JID, GROUP_MEMBER, 'link');
  assert.equal(first.count, 1);
  assert.equal(first.kick, false);
  assert.equal(groupStore.warnCount(GROUP_JID, GROUP_MEMBER), 1);
  groupStore.addWarn(GROUP_JID, GROUP_MEMBER, 'toxic');
  const third = groupStore.addWarn(GROUP_JID, GROUP_MEMBER, 'media');
  assert.equal(third.count, 3);
  assert.equal(third.kick, true);
  assert.equal(groupStore.listWarns(GROUP_JID).length, 1);
  assert.equal(groupStore.resetWarn(GROUP_JID, GROUP_MEMBER), true);
  assert.equal(groupStore.listWarns(GROUP_JID).length, 0);

  groupStore.updateGroupSettings(GROUP_JID, { antilink: true, slowmode: { enabled: true, delay: 60, mode: 'all' } });
  const settings = groupStore.getGroupSettings(GROUP_JID);
  assert.equal(settings.antilink, true);
  assert.equal(settings.slowmode.delay, 60);
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
});

await test('groupGuard antilink deletes link, warns member, and admin can toggle it', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  assert.equal(await plugins.groupGuard.onMessage(adminCtx, { text: '!antilink on', message: adminCtx.message }), true);
  assert.match(lastBody(), /antilink.*diaktifkan/i);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).antilink, true);

  sent.length = 0;
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'GRP-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'join https://contoh.com' } }
  };
  const handled = await plugins.groupGuard.onMessage(memberCtx, { text: 'join https://contoh.com', message: memberCtx.message });
  assert.equal(handled, true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id === 'GRP-1'));
  assert.equal(groupStore.warnCount(GROUP_JID, GROUP_MEMBER), 1);
  assert.match(textsSince(0), /warning/i);

  // Admin tidak terkena filter.
  const adminMsgCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  adminMsgCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'GRP-2', participant: GROUP_ADMIN },
    message: { extendedTextMessage: { text: 'https://contoh.com' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(adminMsgCtx, { text: 'https://contoh.com', message: adminMsgCtx.message }), false);
  db.deleteGroup(GROUP_JID);
});

await test('groupGuard slowmode removes repeated messages from non-admin', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupGuard.onMessage(adminCtx, { text: '!slowmode on 60', message: adminCtx.message });
  assert.equal(groupStore.getGroupSettings(GROUP_JID).slowmode.enabled, true);

  const firstCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  firstCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'SLOW-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'halo pertama' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(firstCtx, { text: 'halo pertama', message: firstCtx.message }), false);

  sent.length = 0;
  const secondCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  secondCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'SLOW-2', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'halo kedua' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(secondCtx, { text: 'halo kedua', message: secondCtx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id === 'SLOW-2'));
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
});

await test('groupAdmin tagall mentions members and kick calls groupParticipantsUpdate', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  sent.length = 0;
  assert.equal(await plugins.groupAdmin.onMessage(adminCtx, { text: '!tagall Halo semua', message: adminCtx.message }), true);
  assert.match(lastBody(), /Halo semua/);
  assert.ok(Array.isArray(last().payload.mentions) && last().payload.mentions.length === 3);

  // Non-admin ditolak.
  sent.length = 0;
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  assert.equal(await plugins.groupAdmin.onMessage(memberCtx, { text: '!tagall Halo', message: memberCtx.message }), true);
  assert.match(lastBody(), /khusus admin grup/i);

  // Kick member oleh admin.
  const calls = [];
  const originalUpdate = sock.groupParticipantsUpdate;
  sock.groupParticipantsUpdate = async (jid, targets, action) => {
    calls.push({ jid, targets, action });
    return targets.map(() => ({ status: '200' }));
  };
  try {
    const kickCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    kickCtx.mentionedJids = [GROUP_MEMBER];
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(kickCtx, { text: '!kick @628900000002', message: kickCtx.message }), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, 'remove');
    assert.deepEqual(calls[0].targets, [GROUP_MEMBER]);
    assert.match(lastBody(), /dikeluarkan dari grup/i);
  } finally {
    sock.groupParticipantsUpdate = originalUpdate;
  }
  db.deleteGroup(GROUP_JID);
});

await test('groupWelcome saves template and greets new member on group-participants update', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupWelcome.onMessage(adminCtx, { text: '!welcome set Halo {name}, selamat datang di {group}', message: adminCtx.message });
  await plugins.groupWelcome.onMessage(adminCtx, { text: '!welcome on', message: adminCtx.message });
  assert.equal(groupStore.getGroupSettings(GROUP_JID).welcome.enabled, true);

  const newMember = '628900000009@s.whatsapp.net';
  sent.length = 0;
  await plugins.groupWelcome.onGroupParticipants({
    sock,
    logger,
    groupJid: GROUP_JID,
    action: 'add',
    participants: [{ id: newMember, jid: newMember }],
    groupMetadata: { subject: 'Grup Tes', desc: 'Deskripsi' }
  });
  // Dengan canvas teks menjadi caption kartu, tanpa canvas menjadi pesan teks.
  assert.match(last().payload.caption || last().payload.text, /Halo @628900000009, selamat datang di Grup Tes/);
  assert.deepEqual(last().payload.mentions, [newMember]);

  await plugins.groupWelcome.onMessage(adminCtx, { text: '!rulesgrup', message: adminCtx.message });
  await plugins.groupWelcome.onMessage(adminCtx, { text: '!setrulesgrup Dilarang spam', message: adminCtx.message });
  sent.length = 0;
  await plugins.groupWelcome.onMessage(adminCtx, { text: '!rulesgrup', message: adminCtx.message });
  assert.match(lastBody(), /Dilarang spam/);
  db.deleteGroup(GROUP_JID);
});

await test('group identity maps LID and phone JID to one member with correct mention and action JID', () => {
  const LID = '91784088678556@lid';
  const participants = [
    { id: LID, jid: GROUP_MEMBER, admin: null },
    { id: GROUP_ADMIN, jid: GROUP_ADMIN, admin: 'superadmin' },
    { id: GROUP_BOT, jid: GROUP_BOT, admin: 'admin' }
  ];
  // LID tidak boleh dianggap sama dengan nomor telepon atau grup.
  assert.equal(groupStore.sameUser(LID, GROUP_MEMBER), false);
  assert.equal(groupStore.sameUser(GROUP_MEMBER, '628900000002:9@s.whatsapp.net'), true);
  assert.equal(groupStore.sameUser(GROUP_JID, GROUP_ADMIN), false);
  assert.equal(groupStore.normalizeJid('628900000002:12@c.us'), GROUP_MEMBER);

  const member = groupStore.resolveMember(participants, [LID]);
  assert.equal(member.mentionJid, GROUP_MEMBER);
  assert.equal(member.actionJid, LID);
  const fromPhone = groupStore.resolveMember(participants, [GROUP_MEMBER]);
  assert.equal(fromPhone.mentionJid, GROUP_MEMBER);
  assert.equal(fromPhone.actionJid, LID);
  assert.equal(groupStore.sameMember(member, fromPhone), true);
});

await test('groupGuard stores warnings for LID senders under phone JID and skips bot own messages', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const LID = '91784088678557@lid';
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupGuard.onMessage(adminCtx, { text: '!antilink on', message: adminCtx.message });

  const lidCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  lidCtx.participants = [
    ...lidCtx.participants.filter((p) => p.id !== GROUP_MEMBER),
    { id: LID, jid: GROUP_MEMBER, admin: null }
  ];
  lidCtx.groupMetadata.participants = lidCtx.participants;
  lidCtx.sender = GROUP_MEMBER;
  lidCtx.senderActionJid = LID;
  lidCtx.senderIds = [LID, GROUP_MEMBER];
  lidCtx.senderMember = groupStore.resolveMember(lidCtx.participants, [LID]);
  lidCtx.senderIsBot = false;
  lidCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'LID-1', participant: LID },
    message: { extendedTextMessage: { text: 'join https://contoh.com' } }
  };
  sent.length = 0;
  assert.equal(await plugins.groupGuard.onMessage(lidCtx, { text: 'join https://contoh.com', message: lidCtx.message }), true);
  assert.equal(groupStore.warnCount(GROUP_JID, GROUP_MEMBER), 1);
  assert.equal(groupStore.warnCount(GROUP_JID, LID), 0);
  const warnReply = sent.find((entry) => /warning/i.test(entry.payload?.text || ''));
  assert.ok(warnReply);
  assert.deepEqual(warnReply.payload.mentions, [GROUP_MEMBER]);
  assert.match(warnReply.payload.text, /@628900000002/);

  // Pesan dari nomor bot sendiri tidak boleh dihukum.
  const botCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  botCtx.senderIsBot = true;
  botCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'LID-2', participant: LID },
    message: { extendedTextMessage: { text: 'https://contoh.com' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(botCtx, { text: 'https://contoh.com', message: botCtx.message }), false);
  assert.equal(groupStore.warnCount(GROUP_JID, GROUP_MEMBER), 1);
  db.deleteGroup(GROUP_JID);
});

await test('groupAdmin kick uses LID participant id and phone JID for mention, and refuses to kick bot', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const LID = '91784088678558@lid';
  const calls = [];
  const originalUpdate = sock.groupParticipantsUpdate;
  const originalUser = sock.user;
  sock.user = { id: `${GROUP_BOT.split('@')[0]}:5@s.whatsapp.net` };
  sock.groupParticipantsUpdate = async (jid, targets, action) => {
    calls.push({ jid, targets, action });
    return targets.map(() => ({ status: '200' }));
  };
  try {
    const kickCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    kickCtx.participants = [
      ...kickCtx.participants.filter((p) => p.id !== GROUP_MEMBER),
      { id: LID, jid: GROUP_MEMBER, admin: null }
    ];
    kickCtx.groupMetadata.participants = kickCtx.participants;
    kickCtx.mentionedJids = [LID];
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(kickCtx, { text: '!kick @91784088678558', message: kickCtx.message }), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].action, 'remove');
    assert.deepEqual(calls[0].targets, [LID]);
    assert.deepEqual(last().payload.mentions, [GROUP_MEMBER]);
    assert.match(lastBody(), /@628900000002/);

    // Tidak boleh kick bot sendiri walaupun disebut lewat JID telepon atau LID.
    calls.length = 0;
    const botLid = '99887766554433@lid';
    sock.user = { id: `${GROUP_BOT.split('@')[0]}:5@s.whatsapp.net`, lid: botLid };
    const botKickCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    botKickCtx.participants = botKickCtx.participants.map((p) =>
      p.id === GROUP_BOT ? { id: botLid, jid: GROUP_BOT, admin: 'admin' } : p
    );
    botKickCtx.groupMetadata.participants = botKickCtx.participants;
    botKickCtx.mentionedJids = [GROUP_BOT];
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(botKickCtx, { text: '!kick @628900000003', message: botKickCtx.message }), true);
    assert.equal(calls.length, 0);
    assert.match(lastBody(), /tidak bisa menargetkan bot/i);
  } finally {
    sock.groupParticipantsUpdate = originalUpdate;
    sock.user = originalUser;
  }
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
});

await test('group commands follow configured bot prefix and reply when group metadata is unavailable', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const originalPrefix = config.bot.prefix;
  try {
    config.bot.prefix = '.';
    const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(adminCtx, { text: '.tagall Halo', message: adminCtx.message }), true);
    assert.match(lastBody(), /Halo/);
    sent.length = 0;
    assert.equal(await plugins.groupGuard.onMessage(adminCtx, { text: '.antilink on', message: adminCtx.message }), true);
    assert.match(lastBody(), /on|diaktifkan/i);
    // Semua prefix grup . ! # $ / diterima.
    for (const p of ['.', '!', '#', '$', '/']) {
      assert.equal(
        await plugins.groupGuard.onMessage(adminCtx, { text: `${p}antilink off`, message: adminCtx.message }),
        true,
        `prefix ${p} harus dikenali`
      );
    }
    assert.equal(await plugins.groupGuard.onMessage(adminCtx, { text: 'tanpa prefix antilink off', message: adminCtx.message }), false);

    // Metadata grup gagal diambil: perintah tetap dijawab dengan pesan jelas.
    const noMetaCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    noMetaCtx.groupMetadata = null;
    sent.length = 0;
    assert.equal(await plugins.groupAdmin.onMessage(noMetaCtx, { text: '.tagall Halo', message: noMetaCtx.message }), true);
    assert.match(lastBody(), /info grup belum bisa diambil/i);
  } finally {
    config.bot.prefix = originalPrefix;
  }
  db.deleteGroup(GROUP_JID);
});

await test('groupTools notes: admin adds, member reads, admin deletes', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });

  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: '!addnote aturan Dilarang spam', message: memberCtx.message }), true);
  assert.match(lastBody(), /khusus admin grup/i);

  assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!addnote aturan Dilarang spam', message: adminCtx.message }), true);
  assert.match(lastBody(), /disimpan/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!addnote !! isi', message: adminCtx.message });
  assert.match(lastBody(), /tidak valid/i);

  sent.length = 0;
  await plugins.groupTools.onMessage(memberCtx, { text: '!note aturan', message: memberCtx.message });
  assert.match(lastBody(), /Dilarang spam/);
  await plugins.groupTools.onMessage(adminCtx, { text: '!listnote', message: adminCtx.message });
  assert.match(lastBody(), /aturan/);
  await plugins.groupTools.onMessage(adminCtx, { text: '!delnote aturan', message: adminCtx.message });
  assert.match(lastBody(), /dihapus/i);
  await plugins.groupTools.onMessage(memberCtx, { text: '!note aturan', message: memberCtx.message });
  assert.match(lastBody(), /tidak ditemukan/i);
  db.deleteGroup(GROUP_JID);
});

await test('groupTools mute: muted member message deleted by groupGuard, unmute restores', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  adminCtx.mentionedJids = [GROUP_MEMBER];
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!mute @628900000002 10m', message: adminCtx.message }), true);
  assert.match(lastBody(), /dimute/i);
  assert.ok(groupStore.getGroupMute(GROUP_JID, GROUP_MEMBER));

  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'MUTE-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'halo semua' } }
  };
  sent.length = 0;
  assert.equal(await plugins.groupGuard.onMessage(memberCtx, { text: 'halo semua', message: memberCtx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id === 'MUTE-1'));

  const adminMsgCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  adminMsgCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'MUTE-2', participant: GROUP_ADMIN },
    message: { extendedTextMessage: { text: 'halo' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(adminMsgCtx, { text: 'halo', message: adminMsgCtx.message }), false);

  await plugins.groupTools.onMessage(adminCtx, { text: '!listmute', message: adminCtx.message });
  assert.match(lastBody(), /Daftar Mute/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!unmute @628900000002', message: adminCtx.message });
  assert.match(lastBody(), /tidak lagi dimute/i);
  assert.equal(groupStore.getGroupMute(GROUP_JID, GROUP_MEMBER), null);

  const selfCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  selfCtx.mentionedJids = [GROUP_ADMIN];
  sent.length = 0;
  await plugins.groupTools.onMessage(selfCtx, { text: '!mute @628900000001', message: selfCtx.message });
  assert.match(lastBody(), /tidak bisa menargetkan diri sendiri/i);
  db.deleteGroup(GROUP_JID);
});

await test('groupGuard antidelete and antiedit report original message', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupTools.onMessage(adminCtx, { text: '!antidelete on', message: adminCtx.message });
  await plugins.groupTools.onMessage(adminCtx, { text: '!antiedit on', message: adminCtx.message });
  assert.equal(groupStore.getGroupSettings(GROUP_JID).antidelete, true);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).antiedit, true);

  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'KEEP-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'rahasia grup' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(memberCtx, { text: 'rahasia grup', message: memberCtx.message }), false);

  sent.length = 0;
  const revokeCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  revokeCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'REVOKE-1', participant: GROUP_MEMBER },
    message: { protocolMessage: { type: 0, key: { id: 'KEEP-1' } } }
  };
  assert.equal(await plugins.groupGuard.onMessage(revokeCtx, { text: '', message: revokeCtx.message }), true);
  assert.match(lastBody(), /dihapus/i);
  assert.match(lastBody(), /rahasia grup/);
  assert.deepEqual(last().payload.mentions, [GROUP_MEMBER]);

  const editOriginal = makeGroupCtx({ sender: GROUP_MEMBER });
  editOriginal.message = {
    key: { remoteJid: GROUP_JID, id: 'EDIT-1', participant: GROUP_MEMBER },
    message: { extendedTextMessage: { text: 'teks lama' } }
  };
  assert.equal(await plugins.groupGuard.onMessage(editOriginal, { text: 'teks lama', message: editOriginal.message }), false);
  sent.length = 0;
  const editCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  editCtx.message = {
    key: { remoteJid: GROUP_JID, id: 'EDIT-EVENT', participant: GROUP_MEMBER },
    message: {
      editedMessage: {
        message: { protocolMessage: { type: 14, key: { id: 'EDIT-1' }, editedMessage: { conversation: 'teks baru' } } }
      }
    }
  };
  assert.equal(await plugins.groupGuard.onMessage(editCtx, { text: '', message: editCtx.message }), true);
  assert.match(lastBody(), /diedit/i);
  assert.match(lastBody(), /teks lama/);
  assert.match(lastBody(), /teks baru/);
  db.deleteGroup(GROUP_JID);
});

await test('groupTools tagadmin, ephemeral, pin and unpin', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!tagadmin Rapat malam ini', message: adminCtx.message }), true);
  assert.match(lastBody(), /Rapat malam ini/);
  assert.ok(last().payload.mentions.includes(GROUP_ADMIN));
  assert.ok(!last().payload.mentions.includes(GROUP_MEMBER));

  const ephemeralCalls = [];
  const originalEphemeral = sock.groupToggleEphemeral;
  sock.groupToggleEphemeral = async (jid, seconds) => {
    ephemeralCalls.push({ jid, seconds });
  };
  try {
    await plugins.groupTools.onMessage(adminCtx, { text: '!ephemeral 7d', message: adminCtx.message });
    assert.deepEqual(ephemeralCalls, [{ jid: GROUP_JID, seconds: 604800 }]);
    await plugins.groupTools.onMessage(adminCtx, { text: '!ephemeral off', message: adminCtx.message });
    assert.equal(ephemeralCalls[1].seconds, 0);
    await plugins.groupTools.onMessage(adminCtx, { text: '!ephemeral 1x', message: adminCtx.message });
    assert.match(lastBody(), /off\|1d\|7d\|90d/);
  } finally {
    sock.groupToggleEphemeral = originalEphemeral;
  }

  sent.length = 0;
  const pinCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  pinCtx.quoted = { key: { id: 'PIN-MSG', participant: GROUP_MEMBER }, text: 'pesan penting' };
  assert.equal(await plugins.groupTools.onMessage(pinCtx, { text: '!pin', message: pinCtx.message }), true);
  const pinPayload = sent.find((entry) => entry.payload?.pin?.id === 'PIN-MSG');
  assert.ok(pinPayload);
  assert.equal(pinPayload.payload.type, 1);
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(pinCtx, { text: '!unpin', message: pinCtx.message }), true);
  const unpinPayload = sent.find((entry) => entry.payload?.pin?.id === 'PIN-MSG');
  assert.equal(unpinPayload.payload.type, 2);

  const noReplyCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  assert.equal(await plugins.groupTools.onMessage(noReplyCtx, { text: '!pin', message: noReplyCtx.message }), true);
  assert.match(lastBody(), /Reply pesan/i);

  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.quoted = { key: { id: 'X' }, text: '' };
  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: '!pin', message: memberCtx.message }), true);
  assert.match(lastBody(), /khusus admin grup/i);
  db.deleteGroup(GROUP_JID);
});

await test('groupTools join requests list, approve, reject', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const originalList = sock.groupRequestParticipantsList;
  const originalUpdate = sock.groupRequestParticipantsUpdate;
  const updates = [];
  sock.groupRequestParticipantsList = async () => [
    { jid: '628911111111@s.whatsapp.net' },
    { jid: '628922222222@s.whatsapp.net' }
  ];
  sock.groupRequestParticipantsUpdate = async (jid, targets, action) => {
    updates.push({ jid, targets, action });
    return targets.map(() => ({ status: '200' }));
  };
  try {
    sent.length = 0;
    assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!listreq', message: adminCtx.message }), true);
    assert.match(lastBody(), /Permintaan Bergabung \(2\)/);
    await plugins.groupTools.onMessage(adminCtx, { text: '!acc 08911111111', message: adminCtx.message });
    assert.match(lastBody(), /1 permintaan disetujui/);
    await plugins.groupTools.onMessage(adminCtx, { text: '!tolakreq 628922222222', message: adminCtx.message });
    assert.match(lastBody(), /1 permintaan ditolak/);
    assert.deepEqual(updates, [
      { jid: GROUP_JID, targets: ['628911111111@s.whatsapp.net'], action: 'approve' },
      { jid: GROUP_JID, targets: ['628922222222@s.whatsapp.net'], action: 'reject' }
    ]);
  } finally {
    sock.groupRequestParticipantsList = originalList;
    sock.groupRequestParticipantsUpdate = originalUpdate;
  }
  db.deleteGroup(GROUP_JID);
});

await test('groupTools giveaway start, join, auto finish, and cancel', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(adminCtx, { text: '!giveaway Pulsa 10rb | 10m | 1', message: adminCtx.message }), true);
  assert.match(lastBody(), /GIVEAWAY DIMULAI/i);
  const active = groupStore.getGroupSettings(GROUP_JID).giveaway;
  assert.equal(active.prize, 'Pulsa 10rb');
  assert.equal(active.winners, 1);

  await plugins.groupTools.onMessage(memberCtx, { text: '!ikut', message: memberCtx.message });
  assert.match(lastBody(), /ikut giveaway/i);
  await plugins.groupTools.onMessage(memberCtx, { text: '!ikut', message: memberCtx.message });
  assert.match(lastBody(), /sudah ikut/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!gapeserta', message: adminCtx.message });
  assert.match(lastBody(), /\(1\)/);

  const expired = groupStore.getGroupSettings(GROUP_JID).giveaway;
  groupStore.updateGroupSettings(GROUP_JID, { giveaway: { ...expired, until: Date.now() - 1000 } });
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: 'halo', message: memberCtx.message }), false);
  assert.match(lastBody(), /GIVEAWAY SELESAI/i);
  assert.match(lastBody(), /@628900000002/);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).giveaway.done, true);

  sent.length = 0;
  await plugins.groupTools.onMessage(adminCtx, { text: '!giveaway Hadiah | 1m', message: adminCtx.message });
  await plugins.groupTools.onMessage(adminCtx, { text: '!gabatal', message: adminCtx.message });
  assert.match(lastBody(), /dibatalkan/i);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).giveaway.cancelled, true);
  db.deleteGroup(GROUP_JID);
});

await test('groupTools absen logs once per day and listabsen shows it', async () => {
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  sent.length = 0;
  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: '!absen hadir', message: memberCtx.message }), true);
  assert.match(lastBody(), /tercatat hadir/i);
  await plugins.groupTools.onMessage(memberCtx, { text: '!absen lagi', message: memberCtx.message });
  assert.match(lastBody(), /sudah absen/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!listabsen', message: adminCtx.message });
  assert.match(lastBody(), /ABSEN/);
  assert.match(lastBody(), /@628900000002/);
  await plugins.groupTools.onMessage(memberCtx, { text: '!resetabsen', message: memberCtx.message });
  assert.match(lastBody(), /khusus admin grup/i);
  await plugins.groupTools.onMessage(adminCtx, { text: '!resetabsen', message: adminCtx.message });
  assert.match(lastBody(), /direset/i);
  assert.equal(Object.keys(groupStore.getGroupSettings(GROUP_JID).absen.users).length, 0);
  db.deleteGroup(GROUP_JID);
});

await test('owner command works with prefix . ! # $ / and shows random owner', async () => {
  const ctx = makeCtx('628900000009@s.whatsapp.net');
  for (const p of ['.', '!', '#', '$', '/']) {
    sent.length = 0;
    assert.equal(await plugins.owner.onMessage(ctx, { text: `${p}owner`, message: ctx.message }), true);
    const rich = sent
      .map((entry) => entry.payload?.rich)
      .find((payload) => payload?.botForwardedMessage?.message?.richResponseMessage);
    assert.ok(rich, `prefix ${p} harus kirim kartu rich`);
    // Tanda bot AI wajib ada agar WhatsApp merender kartu rich, bukan pesan diteruskan kosong.
    const richEntry = sent.find((entry) => entry.payload?.rich === rich);
    const richMeta = rich.botForwardedMessage.message.richResponseMessage.contextInfo;
    assert.match(String(richMeta.forwardedAiBotMessageInfo?.botJid), /@bot$/);
    assert.ok(!rich.messageContextInfo?.botMetadata?.verificationMetadata, 'bukti verifikasi palsu tidak boleh dikirim');
    const nodeTags = (richEntry.relayOptions?.additionalNodes || []).map((node) => node.tag);
    assert.ok(!nodeTags.includes('biz'), 'kartu rich tidak boleh memakai node biz');
    const sections = rich.botForwardedMessage.message.richResponseMessage.unifiedResponse.data;
    const decoded = Buffer.from(sections, 'base64').toString('utf8');
    assert.doesNotMatch(decoded, /MBNixel/, 'typename harus nama asli WhatsApp');
    assert.match(decoded, /GenAICompactEntityPrimitive/);
    assert.match(decoded, /GenAIFooterActionPrimitive/);
    assert.match(decoded, /OPEN_URL/);
    assert.match(decoded, /INFORMASI OWNER|KONTAK OWNER|OWNER BOT/);
    assert.match(decoded, /Lead Developer/);
    assert.match(decoded, /Akszayn/);
    assert.match(decoded, /mmg\.whatsapp\.net\/owner-card\.mp4/);
    assert.match(decoded, /video\/mp4/);
    assert.match(decoded, /"duration":4/);
    // Link owner harus selalu ada di kartu (footer action, teks, dan compact entity).
    assert.match(decoded, /CHAT OWNER/);
    assert.match(decoded, /wa\.me\/\d+/);
    assert.match(decoded, /entity_url/);
    // Foto profil owner diunduh lalu diunggah ulang, bukan URL asli WA.
    assert.match(JSON.stringify(JSON.parse(decoded).sections[0]), /"image":\{"url":"https:\/\/mmg\.whatsapp\.net\/owner-card\.mp4"/);
    // Kartu kontak owner tampil di atas video (urutan section pertama) dan bisa digeser.
    assert.ok(decoded.indexOf('entity_url') < decoded.indexOf('video/mp4'), 'kontak owner harus di atas');
    const firstSection = JSON.parse(decoded).sections[0];
    // Layout HScroll memakai daftar primitives; Single memakai satu primitive.
    assert.ok(Array.isArray(firstSection.view_model.primitives), 'kontak owner harus layout HScroll');
    assert.match(JSON.stringify(firstSection), /entity_url/);
    assert.doesNotMatch(decoded, /ichigo/i);
  }
  // Nama "ichigo" tidak dipakai lagi.
  for (const p of ['', '!']) {
    const card = buildOwnerCard({ numbers: ['628111111111', '628222222222'], name: 'Akszayn', botName: 'AKSZYN STORE' });
    assert.ok(['628111111111', '628222222222'].includes(card.cleanNumber));
    assert.doesNotMatch(card.body, /ichigo/i);
    assert.match(card.body, /Akszayn/);
  }
  assert.equal(await plugins.owner.onMessage(ctx, { text: 'halo owner', message: ctx.message }), false);

  // Kartu gagal: kirim GIF biasa (gifPlayback) plus tombol/link owner.
  {
    const failCtx = makeCtx('628900000010@s.whatsapp.net');
    failCtx.sock = {
      ...sock,
      waUploadToServer: async () => {
        throw new Error('upload gagal');
      }
    };
    sent.length = 0;
    assert.equal(await plugins.owner.onMessage(failCtx, { text: '.owner', message: failCtx.message }), true);
    const gifMsg = sent.find((entry) => entry.payload?.gifPlayback === true);
    assert.ok(gifMsg, 'GIF bubble harus dikirim saat kartu gagal');
    assert.ok(Buffer.isBuffer(gifMsg.payload.video));
    assert.match(String(gifMsg.payload.caption), /wa\.me\/\d+/);
    assert.ok(
      sent.some((entry) => entry.payload?.interactive?.nativeFlow || entry.payload?.interactive),
      'tombol owner harus tetap dikirim'
    );
  }

  // Perintah owner lewat routing penuh tidak boleh dicegat plugin admin.
  for (const command of ['!owner', 'owner', '/owner']) {
    sent.length = 0;
    assert.equal(await sendText(ctx, command), 'owner', `${command} harus ke plugin owner`);
    const rich = sent
      .map((entry) => entry.payload?.rich)
      .find((payload) => payload?.botForwardedMessage?.message?.richResponseMessage);
    assert.ok(rich, `${command} harus kirim kartu rich`);
    assert.ok(!sent.some((entry) => entry.payload?.text), `${command} tidak boleh kirim teks biasa`);
  }

  // Semua suggestion di kartu owner harus perintah yang punya handler.
  {
    sent.length = 0;
    await plugins.owner.onMessage(ctx, { text: '.owner', message: ctx.message });
    const rich = sent
      .map((entry) => entry.payload?.rich)
      .find((payload) => payload?.botForwardedMessage?.message?.richResponseMessage);
    const sections = rich.botForwardedMessage.message.richResponseMessage.unifiedResponse.data;
    const decoded = Buffer.from(sections, 'base64').toString('utf8');
    const suggestions = [...decoded.matchAll(/"prompt_text":"([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(suggestions, ['menu', 'katalog', 'topup', 'riwayat']);
    for (const suggestion of suggestions) {
      const fresh = makeCtx('1818181@s.whatsapp.net');
      const handler = await sendText(fresh, suggestion);
      assert.ok(handler, `suggestion ${suggestion} harus punya handler`);
    }
  }
});


await test('menu interaktif menampilkan semua fitur di chat pribadi', async () => {
  sent.length = 0;
  const ctx = makeCtx('628900000011@s.whatsapp.net');
  const body = buildMenuText({ owner: true, isGroup: false, pushName: 'Akszayn', senderNumber: '628111' });
  const sections = buildMenuSections({ owner: true, isGroup: false, page: 0 });
  const lastPage = menuPageCount({ owner: true }) - 1;
  const lastSections = buildMenuSections({ owner: true, isGroup: false, page: lastPage });
  await sendList(
    sock,
    ctx.jid,
    { title: config.menu.title, body, footer: 'footer', buttonText: config.menu.buttonText || 'Buka Menu', sections },
    ctx.message
  );
  const msg = sent.find((entry) => entry.payload?.interactive);
  assert.ok(msg, 'menu list interaktif harus terkirim');
  const interactive = msg.payload.interactive;
  const select = interactive.nativeFlow.buttons.find((b) => b.type === 'single_select');
  assert.ok(select, 'menu harus memakai list single_select');
  const middle = Array.from({ length: lastPage }, (_, page) => buildMenuSections({ owner: true, page })).flat();
  const rows = [...select.sections, ...middle, ...lastSections].flatMap((section) => section.rows);
  assert.ok(select.sections.flatMap((section) => section.rows).length <= 10, 'baris menu maksimal 10 per halaman');
  assert.ok(rows.some((row) => row.id === 'menu:grouphelp'), 'menu fitur grup/channel/jpm tampil di chat pribadi');
  assert.ok(rows.some((row) => row.id === 'menu:ownerhelp'), 'menu owner tools tampil untuk owner');
  // Teks menu lengkap (body) memuat semua fitur; body list WhatsApp dipotong 1024.
  const text = body || interactive.body || '';
  assert.match(text, /M E N U  F I T U R/);
  assert.match(text, /!menuchannel/);
  assert.match(text, /!menujpm/);
  assert.match(text, /!menuowner/);
  assert.match(interactive.body || '', /B O T  I N F O/);
  assert.ok(!sent.some((entry) => entry.payload?.rich), 'kartu rich tidak dipakai lagi');
});

await test('channel plugin: chinfo public, owner controls, saved channel', async () => {
  const calls = [];
  const addedKeys = [
    'newsletterMetadata',
    'newsletterFollow',
    'newsletterUnfollow',
    'newsletterMute',
    'newsletterUnmute',
    'newsletterUpdateName',
    'newsletterUpdateDescription',
    'newsletterCreate'
  ];
  sock.newsletterMetadata = async (type, key) => {
    calls.push(['metadata', type, key]);
    if (key === 'tidakada') return null;
    return {
      id: '1203639999999@newsletter',
      thread_metadata: {
        name: { text: 'Saluran Tes' },
        description: { text: 'Deskripsi saluran' },
        invite: key,
        subscribers_count: 1500,
        verification: 'verified',
        creation_time: 1700000000
      },
      viewer_metadata: { role: 'OWNER' }
    };
  };
  sock.newsletterFollow = async (jid) => calls.push(['follow', jid]);
  sock.newsletterUnfollow = async (jid) => calls.push(['unfollow', jid]);
  sock.newsletterMute = async (jid) => calls.push(['mute', jid]);
  sock.newsletterUnmute = async (jid) => calls.push(['unmute', jid]);
  sock.newsletterUpdateName = async (jid, name) => calls.push(['name', jid, name]);
  sock.newsletterUpdateDescription = async (jid, desc) => calls.push(['desc', jid, desc]);
  sock.newsletterCreate = async (name) => ({
    id: '1203638888888@newsletter',
    name,
    invite: 'ABC123',
    subscribers: 0,
    viewer_metadata: { role: 'OWNER' }
  });
  try {
    db.setSetting('channel.current', null);
    const userCtx = makeCtx('628900000020@s.whatsapp.net');
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    sent.length = 0;
    assert.equal(
      await plugins.channel.onMessage(userCtx, {
        text: '.chinfo https://whatsapp.com/channel/0029VaTest123',
        message: userCtx.message
      }),
      true
    );
    assert.match(lastBody(), /Saluran Tes/);
    assert.match(lastBody(), /1\.500/);

    sent.length = 0;
    await plugins.channel.onMessage(userCtx, {
      text: '!chfollow https://whatsapp.com/channel/0029VaTest123',
      message: userCtx.message
    });
    assert.match(lastBody(), /khusus owner/i);
    assert.equal(calls.filter((item) => item[0] === 'follow').length, 0);

    sent.length = 0;
    await plugins.channel.onMessage(ownerCtx, {
      text: '!setch https://whatsapp.com/channel/0029VaTest123',
      message: ownerCtx.message
    });
    assert.match(lastBody(), /Saluran tujuan/);
    assert.equal(db.getSetting('channel.current').id, '1203639999999@newsletter');

    for (const command of ['!chfollow', '!chunfollow', '!chmute', '!chunmute']) {
      assert.equal(
        await plugins.channel.onMessage(ownerCtx, { text: command, message: ownerCtx.message }),
        true
      );
    }
    for (const kind of ['follow', 'unfollow', 'mute', 'unmute']) {
      assert.deepEqual(
        calls.find((item) => item[0] === kind),
        [kind, '1203639999999@newsletter']
      );
    }

    await plugins.channel.onMessage(ownerCtx, { text: '!chname Saluran Baru', message: ownerCtx.message });
    assert.match(lastBody(), /Nama saluran diubah/);
    assert.deepEqual(calls.find((item) => item[0] === 'name'), [
      'name',
      '1203639999999@newsletter',
      'Saluran Baru'
    ]);
    await plugins.channel.onMessage(ownerCtx, { text: '!chdesc Deskripsi Baru', message: ownerCtx.message });
    assert.match(lastBody(), /Deskripsi saluran/);
    assert.deepEqual(calls.find((item) => item[0] === 'desc'), [
      'desc',
      '1203639999999@newsletter',
      'Deskripsi Baru'
    ]);

    await plugins.channel.onMessage(ownerCtx, { text: '!chcreate Saluran Kedua', message: ownerCtx.message });
    assert.match(lastBody(), /1203638888888@newsletter/);
    assert.equal(db.getSetting('channel.current').id, '1203638888888@newsletter');

    sent.length = 0;
    await plugins.channel.onMessage(ownerCtx, { text: '!setch off', message: ownerCtx.message });
    assert.equal(db.getSetting('channel.current'), null);
    assert.equal(await plugins.channel.onMessage(ownerCtx, { text: '!halo', message: ownerCtx.message }), false);
  } finally {
    for (const key of addedKeys) delete sock[key];
    db.setSetting('channel.current', null);
  }
});

await test('ownerTools: mode, setbio, plugins only for owner', async () => {
  const bioCalls = [];
  sock.updateProfileStatus = async (text) => bioCalls.push(text);
  try {
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    const userCtx = makeCtx('628900000030@s.whatsapp.net');
    sent.length = 0;
    await plugins.ownerTools.onMessage(ownerCtx, { text: '.mode', message: ownerCtx.message });
    assert.match(lastBody(), /Mode Bot/);

    await plugins.ownerTools.onMessage(userCtx, { text: '!mode self', message: userCtx.message });
    assert.match(lastBody(), /khusus owner/i);
    assert.equal(botSettings.getBotMode(), 'Publik');

    await plugins.ownerTools.onMessage(ownerCtx, { text: '!mode self', message: ownerCtx.message });
    assert.match(lastBody(), /Pribadi/);
    assert.equal(db.getSetting('bot.mode'), 'Pribadi');
    assert.equal(botSettings.isSelfMode(), true);
    assert.equal(config.bot.mode, 'Pribadi');

    await plugins.ownerTools.onMessage(ownerCtx, { text: '!mode public', message: ownerCtx.message });
    assert.match(lastBody(), /Publik/);
    assert.equal(db.getSetting('bot.mode'), 'Publik');
    assert.equal(botSettings.isSelfMode(), false);

    await plugins.ownerTools.onMessage(ownerCtx, { text: '!setbio Toko digital cepat', message: ownerCtx.message });
    assert.match(lastBody(), /Bio bot diperbarui/);
    assert.deepEqual(bioCalls, ['Toko digital cepat']);

    await plugins.ownerTools.onMessage(ownerCtx, { text: '.plugins', message: ownerCtx.message });
    assert.match(lastBody(), /Plugin \(/);
    assert.match(lastBody(), /groupTools/);
    assert.match(lastBody(), /jpm/);
    assert.equal(await plugins.ownerTools.onMessage(ownerCtx, { text: '!halo', message: ownerCtx.message }), false);

    // Parsing: prefix campuran, spasi ganda, dan body dipertahankan.
    sent.length = 0;
    assert.equal(await plugins.ownerTools.onMessage(ownerCtx, { text: '  /mode   public  ', message: ownerCtx.message }), true);
    assert.match(lastBody(), /Publik/);
    await plugins.ownerTools.onMessage(ownerCtx, { text: '!setbio  Toko   digital  ', message: ownerCtx.message });
    assert.deepEqual(bioCalls.at(-1), 'Toko digital');
    assert.equal(await plugins.ownerTools.onMessage(ownerCtx, { text: 'mode', message: ownerCtx.message }), false);
  } finally {
    delete sock.updateProfileStatus;
    botSettings.setBotMode('Publik');
    db.setSetting('bot.mode', null);
    config.bot.mode = 'Publik';
  }
});

await test('jpm plugin: owner broadcasts to groups with tag option and stop', async () => {
  const groupIds = ['1203630000101@g.us', '1203630000102@g.us'];
  sock.groupFetchAllParticipating = async () =>
    Object.fromEntries(groupIds.map((id) => [id, { id, subject: `Grup ${id}` }]));
  sock.groupMetadata = async (jid) => ({
    id: jid,
    participants: [
      { id: GROUP_ADMIN, admin: 'admin' },
      { id: GROUP_MEMBER, admin: null }
    ]
  });
  const previousDelay = config.broadcast.jpm.delayMs;
  config.broadcast.jpm.delayMs = 0;
  try {
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    sent.length = 0;
    assert.equal(
      await plugins.jpm.onMessage(ownerCtx, { text: '.jpm Promo hari ini', message: ownerCtx.message }),
      true
    );
    const textSends = sent.filter((entry) => groupIds.includes(entry.to) && entry.payload?.text === 'Promo hari ini');
    assert.equal(textSends.length, 2);
    assert.match(lastBody(), /SELESAI/);
    assert.match(lastBody(), /Berhasil : 2 grup/);

    sent.length = 0;
    await plugins.jpm.onMessage(ownerCtx, { text: '!jpmtag Halo semua', message: ownerCtx.message });
    const tagged = sent.filter((entry) => groupIds.includes(entry.to));
    assert.equal(tagged.length, 2);
    assert.ok(tagged[0].payload.mentions.includes(GROUP_MEMBER));
    assert.match(tagged[0].payload.text, /@628900000002/);
    assert.match(tagged[0].payload.text, /Halo semua/);

    sent.length = 0;
    await plugins.jpm.onMessage(ownerCtx, { text: '!jpmlist', message: ownerCtx.message });
    assert.match(lastBody(), /Grup Bot \(2\)/);

    sent.length = 0;
    const memberCtx = makeCtx('628900000040@s.whatsapp.net');
    await plugins.jpm.onMessage(memberCtx, { text: '!jpm spam', message: memberCtx.message });
    assert.match(lastBody(), /khusus owner/i);
    assert.equal(sent.filter((entry) => groupIds.includes(entry.to)).length, 0);

    sent.length = 0;
    await plugins.jpm.onMessage(ownerCtx, { text: '!jpmstop', message: ownerCtx.message });
    assert.match(lastBody(), /Tidak ada JPM/);
  } finally {
    delete sock.groupFetchAllParticipating;
    delete sock.groupMetadata;
    config.broadcast.jpm.delayMs = previousDelay;
  }
});

await test('groupTools custom commands: admin manage, member trigger replies', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });

  await plugins.groupTools.onMessage(memberCtx, { text: '!addcmd sapa Halo', message: memberCtx.message });
  assert.match(lastBody(), /khusus admin grup/i);

  await plugins.groupTools.onMessage(adminCtx, { text: '!addcmd sapa Halo dari bot', message: adminCtx.message });
  assert.match(lastBody(), /ditambahkan/);
  await plugins.groupTools.onMessage(adminCtx, { text: '!addcmd kick coba', message: adminCtx.message });
  assert.match(lastBody(), /bawaan/);
  await plugins.groupTools.onMessage(adminCtx, { text: '!addcmd nama! salah', message: adminCtx.message });
  assert.match(lastBody(), /Nama perintah/);
  await plugins.groupTools.onMessage(
    adminCtx,
    { text: `!addcmd sapa ${'a'.repeat(1001)}`, message: adminCtx.message }
  );
  assert.match(lastBody(), /terlalu panjang/);

  await plugins.groupTools.onMessage(memberCtx, { text: '!sapa', message: memberCtx.message });
  assert.match(lastBody(), /Halo dari bot/);
  await plugins.groupTools.onMessage(memberCtx, { text: '!listcmd', message: memberCtx.message });
  assert.match(lastBody(), /Perintah Buatan \(1\)/);
  assert.match(lastBody(), /sapa/);

  await plugins.groupTools.onMessage(adminCtx, { text: '!delcmd sapa', message: adminCtx.message });
  assert.match(lastBody(), /dihapus/);
  assert.equal(await plugins.groupTools.onMessage(memberCtx, { text: '!sapa', message: memberCtx.message }), false);
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
});

await test('groupAdmin open/close with duration schedules automatic toggle', async () => {
  db.setGroup(GROUP_JID, {});
  groupStore.clearGroupCache();
  const calls = [];
  sock.groupSettingUpdate = async (jid, action) => calls.push([jid, action]);
  groupTimer.setGcSockProvider(() => sock);
  try {
    const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    sent.length = 0;
    await plugins.groupAdmin.onMessage(adminCtx, { text: '!close 1s', message: adminCtx.message });
    assert.match(lastBody(), /Grup ditutup/i);
    assert.deepEqual(calls[0], [GROUP_JID, 'announcement']);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcTimer.action, 'open');

    sent.length = 0;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.ok(calls.some((item) => item[1] === 'not_announcement'), 'grup harus dibuka otomatis');
    assert.match(textsSince(0), /dibuka otomatis/);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcTimer, null);

    await plugins.groupAdmin.onMessage(adminCtx, { text: '!open 99d', message: adminCtx.message });
    assert.match(lastBody(), /maksimal 7 hari/i);
    await plugins.groupAdmin.onMessage(adminCtx, { text: '!open salah', message: adminCtx.message });
    assert.match(lastBody(), /Durasi tidak valid/i);

    sent.length = 0;
    await plugins.groupAdmin.onMessage(adminCtx, { text: '!open 5m', message: adminCtx.message });
    assert.match(lastBody(), /Otomatis ditutup lagi/);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcTimer.action, 'close');
    await plugins.groupAdmin.onMessage(adminCtx, { text: '!open', message: adminCtx.message });
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcTimer, null);
  } finally {
    groupTimer.clearGroupTimer(GROUP_JID);
    groupTimer.setGcSockProvider(() => null);
    delete sock.groupSettingUpdate;
    db.deleteGroup(GROUP_JID);
    groupStore.clearGroupCache();
  }
});

console.log('\n▶ Buyer tools, command stats, error log');

await test('tools: calc, base64, terbilang, konversi, zakat, readmore, worldclock', async () => {
  const ctx = makeCtx('628900000091@s.whatsapp.net');
  const run = async (text) => {
    sent.length = 0;
    const handled = await plugins.tools.onMessage(ctx, { text, message: ctx.message });
    assert.equal(handled, true, `${text} harus ditangani plugin tools`);
    return lastBody();
  };
  assert.match(await run('!calc 2+3*4'), /14/);
  assert.match(await run('.calc (2+3)*4'), /20/);
  assert.match(await run('!calc process.exit()'), /Hanya angka/);
  assert.match(await run('!base64 encode halo dunia'), new RegExp(toolsLib.encodeBase64('halo dunia')));
  assert.match(await run(`!base64 decode ${toolsLib.encodeBase64('halo dunia')}`), /halo dunia/);
  assert.match(await run('!terbilang 125000'), /seratus dua puluh lima ribu/);
  assert.match(await run('!konversi 10 km m'), /10000 m/);
  assert.match(await run('!zakat maal 150000000'), /Zakat: Rp3\.750\.000/);
  assert.ok((await run('!readmore Judul | Isi panjang')).includes('\u200e'));
  assert.match(await run('!worldclock jakarta'), /Jakarta \(WIB\)/);
  assert.match(await run('!worldclock mars'), /Kota tidak dikenal/);
});

await test('tools: qrcode, barcode, todo, pomodoro', async () => {
  const jid = '628900000092@s.whatsapp.net';
  const ctx = makeCtx(jid);
  const run = async (text) => {
    sent.length = 0;
    const handled = await plugins.tools.onMessage(ctx, { text, message: ctx.message });
    assert.equal(handled, true, `${text} harus ditangani plugin tools`);
    return sent[sent.length - 1];
  };

  const qr = await run('!qrcode halo');
  assert.ok(Buffer.isBuffer(qr.payload.image), 'qrcode harus kirim gambar');
  assert.equal(qr.payload.image.subarray(0, 4).toString('hex'), '89504e47');

  const bar = await run('!barcode AKSZYN-123');
  assert.ok(Buffer.isBuffer(bar.payload.image), 'barcode harus kirim gambar');
  assert.equal(bar.payload.image.subarray(0, 4).toString('hex'), '89504e47');
  assert.match((await run('!barcode \u4e2d\u6587')).payload?.text || '', /ASCII/);

  assert.match((await run('!todo add Belajar')).payload.text, /ditambahkan/);
  assert.match((await run('!todo add Olahraga')).payload.text, /ditambahkan/);
  assert.match((await run('!todo list')).payload.text, /1\. Belajar/);
  assert.match((await run('!todo done 1')).payload.text, /Selesai/);
  assert.match((await run('!todo list')).payload.text, /1\. Olahraga/);
  assert.match((await run('!todo clear')).payload.text, /dikosongkan/);
  assert.match((await run('!todo list')).payload.text, /kosong/);

  assert.match((await run('!pomodoro 1 Fokus')).payload.text, /Pomodoro dimulai/);
  assert.match((await run('!pomodoro status')).payload.text, /sedang berjalan/);
  assert.match((await run('!pomodoro off')).payload.text, /dihentikan/);
  assert.match((await run('!pomodoro off')).payload.text, /Tidak ada/);
  assert.match((await run('!pomodoro 0')).payload.text, /Pomodoro/);
});

await test('command stats and owner topcmd/errorlog', async () => {
  resetCommandStats();
  recordCommand('calc');
  recordCommand('calc');
  recordCommand('menu');
  assert.equal(recordCommand(' '), null);
  const top = getTopCommands(1);
  assert.equal(top[0].name, 'calc');
  assert.equal(top[0].count, 2);

  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('628900000093@s.whatsapp.net');
  sent.length = 0;
  await plugins.ownerTools.onMessage(owner, { text: '!topcmd 1', message: owner.message });
  assert.match(lastBody(), /calc.*2x/);
  sent.length = 0;
  await plugins.ownerTools.onMessage(other, { text: '!topcmd', message: other.message });
  assert.match(lastBody(), /khusus owner/);

  clearErrors();
  logError({
    scope: 'test',
    plugin: 'demo',
    error: new Error('Authorization: Bearer abc123def dan sk_live_secret123 bocor\nbaris dua')
  });
  const entries = listErrors(5);
  assert.equal(entries.length, 1);
  assert.ok(!entries[0].message.includes('sk_live_secret123'), 'token harus disensor');
  assert.ok(!entries[0].message.includes('abc123def'), 'bearer harus disensor');
  assert.ok(!entries[0].message.includes('\n'), 'pesan error satu baris');
  assert.match(entries[0].message, /\[disensor\]/);

  sent.length = 0;
  await plugins.ownerTools.onMessage(owner, { text: '!errorlog', message: owner.message });
  assert.match(lastBody(), /Error Log/);
  assert.match(lastBody(), /demo/);
  sent.length = 0;
  await plugins.ownerTools.onMessage(other, { text: '!errorlog', message: other.message });
  assert.match(lastBody(), /khusus owner/);
  sent.length = 0;
  await plugins.ownerTools.onMessage(owner, { text: '!errorlog clear', message: owner.message });
  assert.match(lastBody(), /dikosongkan/);
  assert.equal(listErrors().length, 0);
  resetCommandStats();

  assert.match(categoryMenuText('owner'), /!topcmd/);
  assert.match(categoryMenuText('owner'), /!errorlog/);
});

console.log('\n▶ Keamanan grup');

await test('groupSecurity: toggle commands, filterkata, whitelistlink, trusted', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  groupSecurity.resetJoinWindows();
  plugins.groupSecurity && (await import('../src/plugins/groupSecurity.js')).resetRaidAlerts();

  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const run = async (ctx, text) => {
    sent.length = 0;
    const handled = await plugins.groupSecurity.onMessage(ctx, { text, message: ctx.message });
    return { handled, body: lastBody() };
  };

  assert.equal((await run(adminCtx, '!antivirtex on')).body.includes('diaktifkan'), true);
  assert.equal((await run(adminCtx, '!antiraid set 3 30')).handled, true);
  assert.equal((await run(adminCtx, '!captcha on')).handled, true);
  assert.equal((await run(adminCtx, '!captcha timeout 90')).handled, true);
  assert.equal((await run(adminCtx, '!filterkata add judi')).handled, true);
  assert.equal((await run(adminCtx, '!whitelistlink add https://www.YouTube.com/watch')).handled, true);

  const memberCmd = makeGroupCtx({ sender: GROUP_MEMBER });
  assert.match((await run(memberCmd, '!filterkata off')).body, /khusus admin/i);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).filterKata.enabled, false);
  assert.equal((await run(adminCtx, '!filterkata on')).handled, true);
  assert.equal((await run(adminCtx, '!whitelistlink on')).handled, true);

  const settings = groupStore.getGroupSettings(GROUP_JID);
  assert.equal(settings.antivirtex, true);
  assert.deepEqual(settings.antiraid, { enabled: false, maxJoins: 3, windowSec: 30 });
  assert.equal(settings.captcha.enabled, true);
  assert.equal(settings.captcha.timeoutSec, 90);
  assert.deepEqual(settings.filterKata.words, ['judi']);
  assert.deepEqual(settings.whitelistLink.domains, ['youtube.com']);

  const trustCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  trustCtx.mentionedJids = [GROUP_MEMBER];
  assert.match((await run(trustCtx, '!trusted add @628900000002')).body, /trusted/i);
  assert.ok(groupStore.getGroupSettings(GROUP_JID).trusted.includes('628900000002'));
  assert.match((await run(adminCtx, '!trusted list')).body, /627?|@/);
});

await test('groupSecurity: antivirtex, filterkata, whitelistlink block only untrusted members', async () => {
  const makeMember = (text, id) => {
    const id2 = id || '628900000004@s.whatsapp.net';
    const ctx = makeGroupCtx({ sender: id2 });
    ctx.message = {
      key: { remoteJid: GROUP_JID, id: `SEC-${Math.random()}`, participant: id2 },
      message: { extendedTextMessage: { text } }
    };
    return { ctx, text };
  };

  // Member trusted (GROUP_MEMBER) tidak terkena filter.
  let item = makeMember('ayo main judi https://tokopedia.com/x', GROUP_MEMBER);
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), false);

  // Member biasa: filterkata.
  item = makeMember('ayo main judi');
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id), 'pesan filterkata dihapus');
  assert.match(textsSince(0), /filterkata/i);
  groupStore.resetWarn(GROUP_JID, '628900000004@s.whatsapp.net');

  // Link di luar whitelist.
  item = makeMember('beli di https://tokopedia.com/x');
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id), 'link asing dihapus');
  assert.match(textsSince(0), /whitelist|tidak diizinkan/i);
  groupStore.resetWarn(GROUP_JID, '628900000004@s.whatsapp.net');

  // Link yang diizinkan.
  item = makeMember('tonton https://youtube.com/watch?v=1');
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), false);

  // Antivirtex.
  item = makeMember('a'.repeat(4100));
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(item.ctx, { text: item.text, message: item.ctx.message }), true);
  assert.ok(sent.some((entry) => entry.payload?.delete?.id), 'pesan besar dihapus');
  assert.match(textsSince(0), /antivirtex/i);
  groupStore.resetWarn(GROUP_JID, '628900000004@s.whatsapp.net');

  assert.equal(groupSecurity.findDisallowedLink('cek youtube.com/video', ['youtube.com']), null);
  assert.equal(groupSecurity.findDisallowedLink('cek https://contoh.com', ['youtube.com']).host, 'contoh.com');
  assert.equal(groupSecurity.normalizeDomain('https://www.Contoh.com/path?x=1'), 'contoh.com');
});

await test('groupSecurity: activity, listinaktif, rekapgrup, kickinaktif', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!antivirtex off', message: adminCtx.message });

  // Member aktif mengirim 2 pesan.
  for (let i = 0; i < 2; i += 1) {
    const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
    const text = `halo ${i}`;
    assert.equal(await plugins.groupSecurity.onMessage(memberCtx, { text, message: memberCtx.message }), false);
  }
  const activity = groupStore.getGroupSettings(GROUP_JID).activity;
  const today = Object.values(activity)[0];
  assert.equal(today['628900000002'], 2);

  // Member kedua tidak pernah bicara.
  const idleJid = '628900000005@s.whatsapp.net';
  const baseParticipants = adminCtx.participants;
  baseParticipants.push({ id: idleJid, jid: idleJid, admin: null });
  const adminCtx2 = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  adminCtx2.participants = baseParticipants;
  adminCtx2.groupMetadata.participants = baseParticipants;

  sent.length = 0;
  await plugins.groupSecurity.onMessage(adminCtx2, { text: '!listinaktif 7', message: adminCtx2.message });
  assert.match(lastBody(), /Member Tidak Aktif/);
  assert.match(lastBody(), /@628900000005/);

  sent.length = 0;
  await plugins.groupSecurity.onMessage(adminCtx2, { text: '!rekapgrup 7', message: adminCtx2.message });
  assert.match(lastBody(), /Rekap Grup 7 Hari/);
  assert.match(lastBody(), /Total pesan: \*2\*/);
  assert.match(lastBody(), /@628900000002/);

  const before = groupCalls.length;
  const originalUpdate = sock.groupParticipantsUpdate;
  sock.groupParticipantsUpdate = async (jid, ids, action) => {
    groupCalls.push([jid, ids, action]);
    return ids.map(() => ({ status: 200 }));
  };
  try {
    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx2, { text: '!kickinaktif 7', message: adminCtx2.message });
    assert.match(lastBody(), /Akan mengeluarkan \*1\*/);
    assert.equal(groupCalls.length, before, 'tanpa confirm tidak boleh kick');

    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx2, { text: '!kickinaktif 7 confirm', message: adminCtx2.message });
    assert.match(lastBody(), /1\* dari 1/);
    assert.ok(groupCalls.length > before, 'kick dipanggil setelah confirm');
    const call = groupCalls[groupCalls.length - 1];
    assert.equal(call[0], GROUP_JID);
    assert.deepEqual(call[1], [idleJid]);
    assert.equal(call[2], 'remove');
  } finally {
    sock.groupParticipantsUpdate = originalUpdate;
  }
});

await test('groupSecurity: captcha add, wrong answer, correct answer, expired sweep', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  groupSecurity.resetJoinWindows();
  const newJid = '628900000006@s.whatsapp.net';
  const botId = '628900000003@s.whatsapp.net';
  const calls = [];
  const testSock = {
    user: { id: botId },
    sendMessage: async (to, payload) => {
      sent.push({ to, payload });
      return {};
    },
    groupMetadata: async () => ({
      participants: [
        { id: GROUP_ADMIN, jid: GROUP_ADMIN, admin: 'admin' },
        { id: botId, jid: botId, admin: 'admin' },
        { id: newJid, jid: newJid, admin: null }
      ]
    }),
    groupParticipantsUpdate: async (jid, ids, action) => {
      calls.push([jid, ids, action]);
      return ids.map(() => ({ status: 200 }));
    }
  };

  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!captcha on', message: adminCtx.message });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!captcha timeout 60', message: adminCtx.message });

  sent.length = 0;
  await plugins.groupSecurity.onGroupParticipants({
    sock: testSock,
    logger,
    groupJid: GROUP_JID,
    action: 'add',
    participants: [{ id: newJid, jid: newJid, admin: null }],
    groupMetadata: { participants: [{ id: botId, jid: botId, admin: 'admin' }] }
  });
  assert.ok(sent.some((entry) => /selesaikan captcha/i.test(String(entry.payload?.text || ''))));
  let pending = groupStore.getGroupSettings(GROUP_JID).captchaPending['628900000006'];
  assert.ok(pending && pending.answer, 'captcha tersimpan');
  const answer = pending.answer;

  // Jawaban salah.
  const memberCtx = makeGroupCtx({ sender: newJid });
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(memberCtx, { text: '999', message: memberCtx.message }), true);
  assert.match(lastBody(), /Jawaban salah/);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).captchaPending['628900000006'].attempts, 1);

  // Jawaban benar.
  sent.length = 0;
  assert.equal(await plugins.groupSecurity.onMessage(memberCtx, { text: answer, message: memberCtx.message }), true);
  assert.match(lastBody(), /Captcha benar/);
  assert.equal(groupStore.getGroupSettings(GROUP_JID).captchaPending['628900000006'], undefined);

  // Kedaluwarsa: sweep kick member.
  await plugins.groupSecurity.onGroupParticipants({
    sock: testSock,
    logger,
    groupJid: GROUP_JID,
    action: 'add',
    participants: [{ id: newJid, jid: newJid, admin: null }],
    groupMetadata: { participants: [{ id: botId, jid: botId, admin: 'admin' }] }
  });
  const removed = await groupSecurity.sweepExpiredCaptchas(testSock, { logger, now: Date.now() + 10 * 60_000 });
  assert.ok(removed >= 1);
  assert.ok(calls.some((call) => call[1].includes(newJid) && call[2] === 'remove'), 'captcha kedaluwarsa dikick');
  assert.equal(groupStore.getGroupSettings(GROUP_JID).captchaPending['628900000006'], undefined);
});

await test('groupSecurity: antiraid closes group on join wave', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  groupSecurity.resetJoinWindows();
  plugins.groupSecurity && (await import('../src/plugins/groupSecurity.js')).resetRaidAlerts();
  const botId = '628900000003@s.whatsapp.net';
  const actions = [];
  const testSock = {
    user: { id: botId },
    sendMessage: async (to, payload) => {
      sent.push({ to, payload });
      return {};
    },
    groupSettingUpdate: async (jid, action) => {
      actions.push([jid, action]);
    }
  };
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!antiraid set 2 60', message: adminCtx.message });
  await plugins.groupSecurity.onMessage(adminCtx, { text: '!antiraid on', message: adminCtx.message });

  const event = (id) => ({
    sock: testSock,
    logger,
    groupJid: GROUP_JID,
    action: 'add',
    participants: [{ id, jid: id, admin: null }],
    groupMetadata: { participants: [{ id: botId, jid: botId, admin: 'admin' }] }
  });
  sent.length = 0;
  await plugins.groupSecurity.onGroupParticipants(event('628900000007@s.whatsapp.net'));
  assert.equal(actions.length, 0);
  await plugins.groupSecurity.onGroupParticipants(event('628900000008@s.whatsapp.net'));
  assert.deepEqual(actions, [[GROUP_JID, 'announcement']]);
  assert.match(textsSince(0), /Antiraid aktif/);
});

await test('groupSecurity: temagc and jadwalgc', async () => {
  db.deleteGroup(GROUP_JID);
  groupStore.clearGroupCache();
  const descCalls = [];
  const originalUpdate = sock.groupUpdateDescription;
  sock.groupUpdateDescription = async (jid, text) => {
    descCalls.push([jid, text]);
  };
  try {
    const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx, { text: '!temagc set Belajar bareng setiap hari', message: adminCtx.message });
    assert.match(lastBody(), /diperbarui/i);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).theme.description, 'Belajar bareng setiap hari');
    assert.deepEqual(descCalls[0], [GROUP_JID, 'Belajar bareng setiap hari']);

    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx, { text: '!temagc reset', message: adminCtx.message });
    assert.match(lastBody(), /dikembalikan/i);
    assert.equal(descCalls[1][1], 'Deskripsi grup');

    // jadwalgc: set lalu off.
    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx, { text: '!jadwalgc set open 07:00', message: adminCtx.message });
    assert.match(lastBody(), /07:00 WIB/);
    const settings = groupStore.getGroupSettings(GROUP_JID);
    assert.equal(settings.gcSchedule.enabled, true);
    assert.equal(settings.gcSchedule.openAt, '07:00');
    assert.ok(groupSecurity.pendingScheduleCount() >= 1);

    sent.length = 0;
    await plugins.groupSecurity.onMessage(adminCtx, { text: '!jadwalgc off', message: adminCtx.message });
    assert.match(lastBody(), /dinonaktifkan/i);
    assert.equal(groupStore.getGroupSettings(GROUP_JID).gcSchedule.enabled, false);

    // Waktu jadwal dihitung dalam WIB (UTC+7).
    const now = Date.UTC(2026, 0, 1, 1, 0, 0); // 08:00 WIB
    const next = groupSecurity.nextScheduleTime(
      { enabled: true, openAt: '07:00', closeAt: '' },
      now
    );
    assert.equal(next.action, 'open');
    assert.equal(next.at, Date.UTC(2026, 0, 2, 0, 0, 0));
    assert.equal(groupSecurity.normalizeClock('7:05'), '07:05');
    assert.equal(groupSecurity.normalizeClock('25:00'), '');
  } finally {
    sock.groupUpdateDescription = originalUpdate;
    db.deleteGroup(GROUP_JID);
    groupStore.clearGroupCache();
  }
});

console.log('\n▶ Sticker, hiburan, owner tools, sewa');

function makeToolCtx(jid = '628900000100@s.whatsapp.net') {
  const ctx = makeCtx(jid);
  ctx.reply = async (text, options = {}) => {
    sent.push({ to: jid, payload: { text, ...options } });
  };
  return ctx;
}

await test('sticker: image -> webp, swm exif, toimg, tovideo, error jelas', async () => {
  const png = renderQrPng('sticker test', { width: 256 });
  const jid = '628900000101@s.whatsapp.net';
  const ctx = makeToolCtx(jid);
  ctx.downloadMedia = async () => png;
  ctx.message = {
    key: { remoteJid: jid, id: 'STK-1' },
    message: { imageMessage: { mimetype: 'image/png' } }
  };

  sent.length = 0;
  assert.equal(await plugins.sticker.onMessage(ctx, { text: '!sticker', message: ctx.message }), true);
  const stickerEntry = sent.find((entry) => Buffer.isBuffer(entry.payload?.sticker));
  assert.ok(stickerEntry, 'sticker WebP harus dikirim');
  const webp = stickerEntry.payload.sticker;
  assert.equal(stickerLib.isWebp(webp), true);
  assert.ok(webp.length < stickerLib.MAX_STICKER_BYTES);

  // swm dengan watermark.
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!swm Pack Ku | Author Ku', message: ctx.message });
  const swm = sent.find((entry) => Buffer.isBuffer(entry.payload?.sticker))?.payload.sticker;
  assert.ok(swm && swm.includes(Buffer.from('EXIF')));
  assert.ok(swm.includes(Buffer.from('Author Ku')));

  // toimg: sticker -> PNG.
  ctx.downloadMedia = async () => webp;
  ctx.message = { key: { remoteJid: jid, id: 'STK-2' }, message: { stickerMessage: { mimetype: 'image/webp' } } };
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!toimg', message: ctx.message });
  const img = sent.find((entry) => Buffer.isBuffer(entry.payload?.image))?.payload.image;
  assert.ok(img, 'gambar PNG harus dikirim');
  assert.equal(img.subarray(0, 4).toString('hex'), '89504e47');

  // tovideo: sticker -> MP4.
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!tovideo', message: ctx.message });
  const video = sent.find((entry) => Buffer.isBuffer(entry.payload?.video))?.payload.video;
  assert.ok(video, 'video MP4 harus dikirim');
  assert.equal(video.subarray(4, 8).toString('ascii'), 'ftyp');

  // Tanpa media dan format salah.
  ctx.message = { key: { remoteJid: jid, id: 'STK-3' }, message: { conversation: '!toimg' } };
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!toimg', message: ctx.message });
  assert.match(lastBody(), /Kirim media|Reply stiker/i);

  ctx.message = { key: { remoteJid: jid, id: 'STK-4' }, message: { imageMessage: { mimetype: 'text/plain' } } };
  ctx.downloadMedia = async () => Buffer.from('bukan gambar');
  sent.length = 0;
  await plugins.sticker.onMessage(ctx, { text: '!sticker', message: ctx.message });
  assert.match(lastBody(), /tidak didukung/i);
});

await test('entertainment: semua perintah lokal berjalan dan kuis bisa dijawab', async () => {
  entertainmentModule.resetEntertainmentState();
  const jid = '628900000103@s.whatsapp.net';
  const ctx = makeToolCtx(jid);
  const run = async (text, jid2 = jid) => {
    const c = makeToolCtx(jid2);
    sent.length = 0;
    const handled = await plugins.entertainment.onMessage(c, { text, message: c.message });
    return { handled, body: lastBody() };
  };
  assert.equal((await run('!kerangajaib apa kabar')).handled, true);
  assert.match((await run('!cekjodoh Andi & Sinta')).body, /Cek Jodoh/);
  assert.match((await run('!cekhodam Budi')).body, /Hodam/);
  assert.match((await run('!ramalan karir')).body, /Ramalan karir/);
  assert.match((await run('!kapal Ani & Budi')).body, /Kapal\/Ship/);
  assert.match((await run('!quotes')).body, /./);
  assert.match((await run('!gombalan')).body, /./);
  const suit = await run('!suit batu');
  assert.match(suit.body, /Kamu: \*batu\*/);
  assert.match((await run('!suit salah', '628900000107@s.whatsapp.net')).body, /batu\|gunting\|kertas/);

  // Tebak-tebakan: jawaban benar.
  const jid2 = '628900000104@s.whatsapp.net';
  const quiz = await run('!tebak-tebakan', jid2);
  assert.match(quiz.body, /TEBAK-TEBAKAN/);
  const question = quiz.body.split('\n\n')[1];
  const item = entertainmentLib.TEBAK_LIST.find((entry) => entry.q === question);
  assert.ok(item, 'soal harus dari data lokal');
  const answer = await run(item.a, jid2);
  assert.match(answer.body, /Benar/);

  // Kuis: salah 2 kali membuka jawaban.
  const jid3 = '628900000105@s.whatsapp.net';
  await run('!kuis', jid3);
  assert.match((await run('salah', jid3)).body, /Salah/);
  assert.match((await run('salah lagi', jid3)).body, /Jawabannya/);
  assert.equal(entertainmentLib.shipPercent('Ani', 'Budi'), entertainmentLib.shipPercent('Budi', 'Ani'));
  entertainmentModule.resetEntertainmentState();
});

await test('owner tools: carifitur, autobio, autoread, autotyping, anticall, backup', async () => {
  const ownerCtx = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const otherCtx = makeCtx('628900000106@s.whatsapp.net');
  const run = async (ctx, text) => {
    sent.length = 0;
    const handled = await plugins.ownerTools.onMessage(ctx, { text, message: ctx.message });
    return { handled, body: lastBody() };
  };

  assert.match((await run(ownerCtx, '!carifitur sticker')).body, /sticker/);
  assert.match((await run(ownerCtx, '!carifitur zzzzz')).body, /Tidak ada fitur/);
  assert.match((await run(otherCtx, '!carifitur sticker')).body, /khusus owner/);

  assert.match((await run(ownerCtx, '!autoread off')).body, /dinonaktifkan/);
  assert.equal(botSettingsModule.getAutoRead(), false);
  assert.match((await run(ownerCtx, '!autoread on')).body, /diaktifkan/);
  assert.equal(botSettingsModule.getAutoRead(), true);

  assert.match((await run(ownerCtx, '!autotyping on')).body, /diaktifkan/);
  assert.equal(botSettingsModule.getAutoTyping(), true);
  await run(ownerCtx, '!autotyping off');
  assert.equal(botSettingsModule.getAutoTyping(), false);

  assert.match((await run(ownerCtx, '!anticall on')).body, /diaktifkan/);
  assert.equal(botSettingsModule.getAntiCall(), true);
  await run(ownerCtx, '!anticall off');
  assert.equal(botSettingsModule.getAntiCall(), false);

  const bioUpdates = [];
  const oldSock = ownerCtx.sock;
  ownerCtx.sock = { ...sock, updateProfileStatus: async (text) => bioUpdates.push(text) };
  try {
    assert.match((await run(ownerCtx, '!autobio Halo dari bot')).body, /Bio otomatis aktif/);
    assert.deepEqual(bioUpdates, ['Halo dari bot']);
    assert.equal(botSettingsModule.getAutoBio().enabled, true);
    assert.equal(botSettingsModule.getAutoBio().text, 'Halo dari bot');
    assert.match((await run(ownerCtx, '!autobio off')).body, /dinonaktifkan/);
    assert.equal(botSettingsModule.getAutoBio().enabled, false);
  } finally {
    ownerCtx.sock = oldSock;
  }

  const oldBackupDir = process.env.BACKUP_DIR;
  const backupDir = 'data/smoke-backups';
  process.env.BACKUP_DIR = backupDir;
  try {
    fs.rmSync(backupDir, { recursive: true, force: true });
    const res = await run(ownerCtx, '!backup');
    assert.match(res.body, /dikirim ke chat pribadi owner/);
    assert.match((await run(ownerCtx, '!backup otomatis')).body, /MATI/);
    assert.match((await run(ownerCtx, '!backup otomatis on')).body, /AKTIF/);
    assert.match((await run(ownerCtx, '!backup otomatis off')).body, /MATI/);
    assert.match((await run(ownerCtx, '!backup lain')).body, /Cara pakai/);
    const files = backupLib.listBackups();
    assert.equal(files.length, 1);
    assert.ok(fs.existsSync(files[0].name ? `${backupDir}/${files[0].name}` : ''));
  } finally {
    fs.rmSync(backupDir, { recursive: true, force: true });
    if (oldBackupDir === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = oldBackupDir;
  }
});

await test('rental: donatur, sewa, pengingat habis, owner-only', async () => {
  const ownerJid = '6281234567890@s.whatsapp.net';
  const groupJid = '1203630000099@g.us';
  const ownerCtx = makeGroupCtx({ sender: ownerJid, admin: true });
  ownerCtx.isOwner = true;
  ownerCtx.jid = groupJid;
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.jid = groupJid;
  memberCtx.isOwner = false;
  const run = async (ctx, text) => {
    sent.length = 0;
    const handled = await plugins.rental.onMessage(ctx, { text, message: ctx.message });
    return { handled, body: lastBody() };
  };

  // Donatur: owner add, publik list, owner del.
  assert.match((await run(ownerCtx, '!donatur add Budi | 50000')).body, /disimpan/);
  assert.ok(db.listDonors().some((item) => item.id === 'budi' && item.amount === 50000));
  assert.match((await run(memberCtx, '!listdonatur')).body, /Budi/);
  assert.match((await run(memberCtx, '!donatur')).body, /Jumlah donatur: \*1\*/);
  assert.match((await run(memberCtx, '!donatur add Joko | 1000')).body, /khusus owner/);
  assert.match((await run(ownerCtx, '!donatur del budi')).body, /dihapus/);
  assert.equal(db.listDonors().length, 0);
  assert.match((await run(memberCtx, '!sewabot')).body, /Sewa Bot/);

  // Sewa: tambah, list, hapus.
  assert.match((await run(ownerCtx, '!addsewa 30d Grup Tes')).body, /Sewa .* disimpan/);
  const rental = db.getRental(groupJid);
  assert.ok(rental && rental.expiresAt > Date.now());
  assert.equal(rental.name, 'Grup Tes');
  assert.match((await run(ownerCtx, '!listsewa')).body, /Grup Tes/);
  assert.match((await run(memberCtx, '!addsewa 30d')).body, /khusus owner/);
  assert.match((await run(ownerCtx, '!addsewa salah')).body, /Durasi tidak valid/);
  assert.match((await run(ownerCtx, '!delsewa')).body, /dihapus/);
  assert.equal(db.getRental(groupJid), null);

  // Pengingat: akan berakhir lalu sudah berakhir.
  const fakeSent = [];
  const fakeSock = {
    sendMessage: async (to, payload) => {
      fakeSent.push({ to, payload });
      return {};
    }
  };
  db.setRental(groupJid, {
    groupJid,
    name: 'Grup Tes',
    expiresAt: Date.now() + 2 * 3_600_000,
    remindedAt: 0,
    expiredNotified: false
  });
  const reminded = await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
  assert.equal(reminded, 1);
  assert.ok(fakeSent.some((entry) => /akan berakhir/.test(entry.payload.text)));
  assert.equal(await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() }), 0);

  fakeSent.length = 0;
  db.setRental(groupJid, { expiresAt: Date.now() - 1000, expiredNotified: false });
  const expired = await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
  assert.equal(expired, 1);
  assert.ok(fakeSent.some((entry) => /sudah berakhir/.test(entry.payload.text)));
  assert.equal(await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() }), 0);

  db.removeRental(groupJid);
  rentalModule.resetRentalState();
});

await test('antiban: antrean, jeda acak, batas global/user/chat, pesan tidak dibuang', async () => {
  let clock = 0;
  const sleeps = [];
  const sleep = async (ms) => {
    sleeps.push(ms);
    clock += ms;
  };
  const options = {
    enabled: true,
    minDelayMs: 1000,
    maxDelayMs: 2000,
    perMinute: 20,
    perUserPerMinute: 2,
    perChatPerMinute: 2
  };
  const queue = createAntibanQueue({ getOptions: () => options, now: () => clock, sleep, random: () => 0.5 });
  const user = '628999999001@s.whatsapp.net';
  const group = '1203630000200@g.us';
  const sent = [];

  // Pesan pertama langsung, pesan berikutnya di chat sama kena jeda acak.
  await queue.enqueue(user, async () => sent.push({ jid: user, at: clock }));
  await queue.enqueue(user, async () => sent.push({ jid: user, at: clock }));
  assert.equal(sent[0].at, 0);
  assert.equal(sent[1].at, 1500);
  assert.deepEqual(sleeps, [1500]);

  // Batas per user (2/menit): pesan ketiga menunggu, lalu tetap terkirim.
  await queue.enqueue(user, async () => sent.push({ jid: user, at: clock }));
  assert.equal(sent.length, 3);
  assert.ok(clock >= 60000);
  assert.ok(sleeps.some((ms) => ms >= 57000));

  // Chat grup punya antrean dan batas sendiri.
  await queue.enqueue(group, async () => sent.push({ jid: group, at: clock }));
  const groupFirst = sent[sent.length - 1].at;
  await queue.enqueue(group, async () => sent.push({ jid: group, at: clock }));
  assert.equal(sent[sent.length - 1].at, groupFirst + 1500);

  // Antrean berurutan untuk chat yang sama walau dipanggil bersamaan.
  const order = [];
  const first = queue.enqueue(group, async () => order.push('a'));
  const second = queue.enqueue(group, async () => order.push('b'));
  await Promise.all([first, second]);
  assert.deepEqual(order, ['a', 'b']);

  // Batas global: semua chat terkena.
  let globalClock = 0;
  const globalSleeps = [];
  const globalOptions = { ...options, minDelayMs: 0, maxDelayMs: 0, perMinute: 2, perUserPerMinute: 0, perChatPerMinute: 0 };
  const globalQueue = createAntibanQueue({
    getOptions: () => globalOptions,
    now: () => globalClock,
    sleep: async (ms) => {
      globalSleeps.push(ms);
      globalClock += ms;
    }
  });
  await globalQueue.enqueue('628999999002@s.whatsapp.net', async () => {});
  await globalQueue.enqueue('628999999003@s.whatsapp.net', async () => {});
  await globalQueue.enqueue('628999999004@s.whatsapp.net', async () => {});
  assert.ok(globalClock >= 60000);
  assert.ok(globalSleeps.some((ms) => ms >= 60000));

  // Pesan kritis (order/pembayaran) dikirim langsung walau batas penuh.
  const criticalAt = clock;
  let criticalSent = false;
  await queue.enqueue(user, async () => { criticalSent = true; }, { immediate: true });
  assert.equal(criticalSent, true);
  assert.equal(clock, criticalAt);

  // Saat antiban mati, pesan langsung dikirim tanpa jeda dan tanpa batas.
  globalOptions.enabled = false;
  const before = globalClock;
  const sleepCount = globalSleeps.length;
  await globalQueue.enqueue('628999999002@s.whatsapp.net', async () => {});
  assert.equal(globalClock, before);
  assert.equal(globalSleeps.length, sleepCount);
});

await test('sewa: paket, mode sewa, keluar otomatis', async () => {
  const ownerJid = '6281234567890@s.whatsapp.net';
  const groupJid = '1203630000201@g.us';
  const otherJid = '1203630000202@g.us';
  const ownerCtx = makeGroupCtx({ sender: ownerJid, admin: true });
  ownerCtx.isOwner = true;
  ownerCtx.jid = groupJid;
  const memberCtx = makeGroupCtx({ sender: GROUP_MEMBER });
  memberCtx.jid = groupJid;
  memberCtx.isOwner = false;
  const run = async (ctx, text) => {
    sent.length = 0;
    const handled = await plugins.rental.onMessage(ctx, { text, message: ctx.message });
    return { handled, body: lastBody() };
  };

  // Info paket.
  const info = await run(memberCtx, '!sewabot');
  assert.match(info.body, /Paket Sewa/);
  assert.match(info.body, /Permanen/);
  assert.match(info.body, /10\.000/);

  // Tambah sewa memakai nama paket.
  assert.match((await run(ownerCtx, '!addsewa bulanan Grup Paket')).body, /Paket: \*30 Hari\*/);
  const rental = db.getRental(groupJid);
  assert.equal(rental.plan, 'bulanan');
  assert.equal(rental.price, 10000);
  assert.ok(rental.expiresAt > Date.now() + 29 * 86_400_000);
  assert.equal(rentalService.isRentalActive(groupJid), true);
  assert.equal(rentalService.isRentalActive(otherJid), false);

  // Mode sewa: owner-only, bisa on/off.
  assert.match((await run(memberCtx, '!sewamode on')).body, /khusus owner/);
  assert.match((await run(ownerCtx, '!sewamode on')).body, /Mode Sewa ON/);
  assert.equal(rentalService.isSewaModeEnabled(), true);
  assert.match((await run(ownerCtx, '!sewamode')).body, /Mode Sewa\*: ✅ ON/);
  assert.match((await run(ownerCtx, '!sewamode off')).body, /Mode Sewa OFF/);
  assert.equal(rentalService.isSewaModeEnabled(), false);

  // Keluar otomatis saat sewa habis, hanya sekali.
  const originalAuto = config.rental.autoLeave;
  try {
    config.rental.autoLeave = true;
    const left = [];
    const fakeSock = {
      sendMessage: async () => ({}),
      groupLeave: async (jid) => left.push(jid)
    };
    db.setRental(groupJid, { expiresAt: Date.now() - 1000, expiredNotified: false, leftAt: 0 });
    await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
    assert.deepEqual(left, [groupJid]);
    assert.ok(db.getRental(groupJid).leftAt > 0);
    await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
    assert.deepEqual(left, [groupJid]);
  } finally {
    config.rental.autoLeave = originalAuto;
    db.removeRental(groupJid);
    rentalModule.resetRentalState();
  }
});

await test('fitur nonaktif: semua plugin baru tidak diproses', async () => {
  const flags = ['sticker', 'entertainment', 'rental', 'ownerTools', 'tools', 'groupSecurity'];
  const original = Object.fromEntries(flags.map((flag) => [flag, config.features[flag]]));
  const jid = '628900000108@s.whatsapp.net';
  let downloads = 0;
  let fetches = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches += 1;
    throw new Error('fetch tidak boleh dipanggil saat fitur nonaktif');
  };
  try {
    for (const flag of flags) config.features[flag] = false;

    const stickerCtx = makeToolCtx(jid);
    stickerCtx.downloadMedia = async () => {
      downloads += 1;
      return Buffer.from('x');
    };
    stickerCtx.message = {
      key: { remoteJid: jid, id: 'OFF-1' },
      message: { imageMessage: { mimetype: 'image/png' } }
    };
    const entertainmentCtx = makeToolCtx(jid);
    const rentalCtx = makeToolCtx(jid);
    const ownerToolsCtx = makeCtx('6281234567890@s.whatsapp.net');
    ownerToolsCtx.reply = async (text) => sent.push({ to: ownerToolsCtx.jid, payload: { text } });
    const toolsCtx = makeToolCtx(jid);
    const groupSecurityCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });

    const cases = [
      ['sticker', stickerCtx, '!sticker'],
      ['sticker', stickerCtx, '!swm Pack | Author'],
      ['entertainment', entertainmentCtx, '!quotes'],
      ['entertainment', entertainmentCtx, '!kerangajaib apa kabar'],
      ['entertainment', entertainmentCtx, '!kuis'],
      ['rental', rentalCtx, '!donatur'],
      ['rental', rentalCtx, '!sewabot'],
      ['rental', rentalCtx, '!listsewa'],
      ['rental', rentalCtx, '!sewamode on'],
      ['ownerTools', ownerToolsCtx, '!mode'],
      ['ownerTools', ownerToolsCtx, '!errorlog'],
      ['tools', toolsCtx, '!calc 1+1'],
      ['tools', toolsCtx, '!qrcode halo'],
      ['groupSecurity', groupSecurityCtx, '!antivirtex on'],
      ['groupSecurity', groupSecurityCtx, '!listinaktif'],
      ['groupSecurity', groupSecurityCtx, '!rekapgrup']
    ];
    for (const [name, ctx, text] of cases) {
      sent.length = 0;
      assert.equal(
        await plugins[name].onMessage(ctx, { text, message: ctx.message }),
        false,
        `${name} harus mengabaikan ${text} saat nonaktif`
      );
      assert.equal(sent.length, 0, `${name} tidak boleh membalas saat nonaktif`);
    }
    assert.equal(downloads, 0, 'media tidak boleh diunduh saat sticker nonaktif');
    assert.equal(fetches, 0, 'tidak ada fetch saat fitur nonaktif');

    // Rental nonaktif: pengingat tidak dikirim.
    db.setRental('1203630000100@g.us', { groupJid: '1203630000100@g.us', name: 'Nonaktif', expiresAt: Date.now() + 1000 });
    const disabledSent = [];
    const fakeSock = { sendMessage: async (to, payload) => disabledSent.push({ to, payload }) };
    const reminded = await rentalModule.checkRentalExpiry({ sock: fakeSock, now: Date.now() });
    assert.equal(reminded, 0);
    assert.equal(disabledSent.length, 0);
    db.removeRental('1203630000100@g.us');
  } finally {
    globalThis.fetch = originalFetch;
    for (const flag of flags) config.features[flag] = original[flag];
  }
});

// ---------- Jadibot: skenario wajib 1-10 ----------
console.log('\n▶ Jadibot');
const { createJadibotManager } = await import('../src/services/jadibot/manager.js');
const jbPayment = await import('../src/services/jadibot/payment.js');
const jbStore = await import('../src/services/jadibot/store.js');
const jbRuntime = await import('../src/services/jadibot/runtime.js');
const { createSessionStore } = await import('../src/services/jadibot/sessionStore.js');
const { handleInstanceCommand } = await import('../src/services/jadibot/instanceHandler.js');
const jbPlugin = (await import('../src/plugins/jadibot.js')).default;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const JB_DIR = 'data/smoke-jadibot';
const JB_LOGS = `${JB_DIR}/logs`;
const JB_SESSIONS = `${JB_DIR}/sessions`;
fs.rmSync(JB_DIR, { recursive: true, force: true });
const jbStorePersist = createSessionStore({ baseDir: JB_SESSIONS, keyFile: `${JB_DIR}/jadibot.key`, secret: 'smoke-jb-secret', graceDays: 3 });
const jbMainSent = [];
const jbMainSock = {
  sendMessage: async (jid, content, options) => {
    jbMainSent.push({ jid, content, options });
    return {};
  }
};
function makeFakeJbFactory() {
  const created = [];
  const factory = async ({ number, sessionDir }) => {
    const handlers = {};
    const sock = {
      number,
      sessionDir,
      sent: [],
      closed: false,
      pairingRequests: 0,
      pairingCode: 'ABCD1234',
      async sendMessage(jid, content, options) {
        sock.sent.push({ jid, content, options });
        return {};
      },
      async requestPairingCode() {
        sock.pairingRequests += 1;
        return sock.pairingCode;
      },
      async close() {
        sock.closed = true;
      },
      on(event, handler) {
        if (!handlers[event]) handlers[event] = [];
        handlers[event].push(handler);
      },
      emit(event, payload) {
        for (const handler of handlers[event] || []) handler(payload);
      }
    };
    created.push(sock);
    return sock;
  };
  return { factory, created };
}

function newJbManager({ now = () => Date.now(), store = jbStorePersist } = {}) {
  const fake = makeFakeJbFactory();
  const manager = createJadibotManager({
    createSocket: fake.factory,
    sessionStore: store,
    getUserSock: () => jbMainSock,
    logDir: JB_LOGS,
    reconnectDelayMs: 10,
    now
  });
  return { manager, fake };
}

async function pairAndOpen(manager, fake, number, { withFile = false, chooseTrial = true } = {}) {
  const ownerJid = `${number}@s.whatsapp.net`;
  const started = await manager.startPairing({ userJid: ownerJid, number });
  assert.equal(started.ok, true, `startPairing ${number}: ${started.error || ''}`);
  const sock = fake.created[fake.created.length - 1];
  sock.emit('qr', 'qr-pairing');
  await sleep(10);
  if (withFile) {
    fs.mkdirSync(jbStorePersist.sessionDir(number), { recursive: true });
    fs.writeFileSync(`${jbStorePersist.sessionDir(number)}/creds.json`, '{"encrypted":true}');
  }
  sock.emit('open');
  await sleep(10);
  if (chooseTrial) {
    const trial = await manager.startTrial({ ownerJid, number });
    assert.equal(trial.ok, true, `startTrial ${number}: ${trial.error || ''}`);
    await sleep(10);
  }
  return sock;
}

const JB_ORIGINAL = {
  pairingCodeTtlMs: config.jadibot.pairingCodeTtlMs,
  maxPairingAttempts: config.jadibot.maxPairingAttempts,
  pairingCooldownMs: config.jadibot.pairingCooldownMs,
  qrRefreshMs: config.jadibot.qrRefreshMs,
  qrTimeoutMs: config.jadibot.qrTimeoutMs
};
const jbOriginalRuntime = jbRuntime.getJadibotRuntime();

await test('jadibot 1: pairing code, refresh kedaluwarsa, 5x gagal cooldown, sukses kirim konfirmasi', async () => {
  config.jadibot.pairingCodeTtlMs = 25;
  config.jadibot.maxPairingAttempts = 5;
  config.jadibot.pairingCooldownMs = 500;
  const { manager, fake } = newJbManager();
  const ownerJid = '6287700000201@s.whatsapp.net';
  jbMainSent.length = 0;
  assert.equal((await manager.startPairing({ userJid: ownerJid, number: '6287700000201' })).ok, true);
  const sock = fake.created[0];
  sock.emit('qr', 'qr-1');
  await sleep(15);
  assert.ok(sock.pairingRequests >= 1, 'kode pairing diminta');
  assert.ok(jbMainSent.some((entry) => /Kode Pairing: ABCD-1234/.test(entry.content.text || '')), 'kode terkirim ke chat');
  // Kode kedaluwarsa di-refresh otomatis.
  await sleep(35);
  assert.ok(sock.pairingRequests >= 2, 'kode di-refresh setelah kedaluwarsa');
  // Tunggu sampai 5 kegagalan lalu cooldown.
  const deadline = Date.now() + 1200;
  while (Date.now() < deadline && Number(db.getJbInstance('6287700000201')?.cooldownUntil || 0) === 0) await sleep(20);
  const record = db.getJbInstance('6287700000201');
  assert.ok(Number(record.cooldownUntil || 0) > Date.now(), 'cooldown aktif setelah 5 kegagalan');
  assert.equal(manager.getInstance('6287700000201'), null, 'socket pairing gagal ditutup');
  assert.ok(jbMainSent.some((entry) => /Pairing gagal 5 kali/.test(entry.content.text || '')), 'notifikasi cooldown terkirim');
  const blocked = await manager.startPairing({ userJid: ownerJid, number: '6287700000201' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'COOLDOWN');

  // Jalur sukses: setelah tertaut tidak langsung trial; user memilih dulu.
  jbMainSent.length = 0;
  const okSock = await pairAndOpen(manager, fake, '6287700000202', { chooseTrial: false });
  const pending = db.getJbInstance('6287700000202');
  assert.equal(pending.status, 'PENDING', 'belum trial otomatis');
  assert.equal(Boolean(pending.trialUsed), false, 'trial belum dipakai');
  const picker = jbMainSent.find((entry) => JSON.stringify(entry.content).includes('Pilih Paket Jadibot'));
  assert.ok(picker, 'pilihan paket dikirim setelah tertaut');
  const pickerText = JSON.stringify(picker.content);
  assert.ok(pickerText.includes('jb:pick:trial:6287700000202'), 'opsi trial ada');
  assert.ok(pickerText.includes('jb:pick:mingguan:6287700000202'), 'opsi 1 minggu ada');
  assert.ok(pickerText.includes('jb:pick:duamingguan:6287700000202'), 'opsi 2 minggu ada');
  assert.ok(pickerText.includes('jb:pick:tigamingguan:6287700000202'), 'opsi 3 minggu ada');
  assert.ok(pickerText.includes('jb:pick:bulanan:6287700000202'), 'opsi 1 bulan ada');
  jbMainSent.length = 0;
  const trialStarted = await manager.startTrial({ ownerJid: '6287700000202@s.whatsapp.net', number: '6287700000202' });
  assert.equal(trialStarted.ok, true, trialStarted.error || '');
  assert.ok(jbMainSent.some((entry) => /Trial gratis aktif/.test(entry.content.text || '') && /Trial 24 jam aktif/.test(entry.content.text || '')), 'konfirmasi trial ke chat pemilik');
  assert.ok(okSock.sent.some((entry) => entry.jid === '6287700000202@s.whatsapp.net' && /Ketik \*\!menu\*/.test(entry.content.text || '')), 'konfirmasi ke nomor instance');
  await manager.closeAll();
});

await test('jadibot 2: QR terkirim sebagai gambar, refresh 60 detik, batal 3 menit bersihkan resource', async () => {
  config.jadibot.qrRefreshMs = 25;
  config.jadibot.qrTimeoutMs = 90;
  const { manager, fake } = newJbManager();
  jbMainSent.length = 0;
  assert.equal((await manager.startQr({ userJid: '6287700000203@s.whatsapp.net', number: '6287700000203' })).ok, true);
  const sock = fake.created[0];
  sock.emit('qr', 'qr-string-1');
  await sleep(15);
  const images = jbMainSent.filter((entry) => Buffer.isBuffer(entry.content.image));
  assert.ok(images.length >= 1, 'gambar QR terkirim');
  assert.ok(/Scan QR/.test(images[0].content.caption || ''), 'panduan scan ada');
  await sleep(30);
  assert.ok(jbMainSent.filter((entry) => Buffer.isBuffer(entry.content.image)).length >= 2, 'QR di-refresh setelah interval');

  jbMainSent.length = 0;
  assert.equal((await manager.startQr({ userJid: '6287700000204@s.whatsapp.net', number: '6287700000204' })).ok, true);
  const sock2 = fake.created[1];
  sock2.emit('qr', 'qr-string-2');
  await sleep(120);
  assert.equal(sock2.closed, true, 'socket ditutup setelah 3 menit tanpa scan');
  assert.equal(manager.getInstance('6287700000204'), null, 'resource instance dibersihkan');
  assert.equal(fs.existsSync(jbStorePersist.sessionDir('6287700000204')), false, 'folder sesi dibersihkan');
  assert.ok(jbMainSent.some((entry) => /QR kedaluwarsa/.test(entry.content.text || '')), 'notifikasi QR kedaluwarsa');
});

await test('jadibot 3: trial 24 jam dipilih manual sekali per nomor, expired tidak dapat trial kedua', async () => {
  config.jadibot.qrRefreshMs = 60000;
  config.jadibot.qrTimeoutMs = 180000;
  const { manager, fake } = newJbManager();
  const number = '6287700000205';
  await pairAndOpen(manager, fake, number, { chooseTrial: false });
  const pending = db.getJbInstance(number);
  assert.equal(pending.status, 'PENDING', 'tidak langsung trial saat tertaut');
  assert.equal(Boolean(pending.trialUsed), false);
  const trial = await manager.startTrial({ ownerJid: `${number}@s.whatsapp.net`, number });
  assert.equal(trial.ok, true, trial.error || '');
  const record = db.getJbInstance(number);
  assert.equal(record.status, 'TRIAL');
  assert.equal(record.trialUsed, true);
  const left = Number(record.expiresAt) - Date.now();
  assert.ok(left > 23 * 3_600_000 && left <= 24 * 3_600_000 + 1000, 'trial 24 jam');
  await manager.expireInstance(number);
  assert.equal(db.getJbInstance(number).status, 'EXPIRED');
  const expiredAt = db.getJbInstance(number).expiresAt;
  const createdBefore = fake.created.length;
  const started = await manager.startPairing({ userJid: `${number}@s.whatsapp.net`, number });
  assert.equal(started.ok, true);
  const sock = fake.created[createdBefore];
  sock.emit('qr', 'qr');
  await sleep(10);
  sock.emit('open');
  await sleep(10);
  assert.equal(db.getJbInstance(number).status, 'EXPIRED', 'status tidak kembali TRIAL');
  assert.equal(db.getJbInstance(number).expiresAt, expiredAt, 'masa aktif tidak bertambah');
  const secondTrial = await manager.startTrial({ ownerJid: `${number}@s.whatsapp.net`, number });
  assert.equal(secondTrial.ok, false, 'trial kedua ditolak');
  assert.match(secondTrial.error, /sudah pernah dipakai/);
  assert.equal(db.getJbInstance(number).status, 'EXPIRED', 'tidak ada trial kedua');
  await manager.closeAll();
});

await test('jadibot 4: webhook otomatis aktifkan paket, idempoten, nominal/order salah ditolak', async () => {
  const { manager } = newJbManager();
  const secret = 'smoke-jb-webhook-secret';
  const prevSecret = config.payment.webhook.secret;
  config.payment.webhook.secret = secret;
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const sendWebhook = async (body) => {
    const payload = JSON.stringify(body);
    return handleWebhook({ payload, signature: sign(payload), api, sock, logger });
  };
  try {
    const ownerJid = '6287700000206@s.whatsapp.net';
    const created = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000206', planId: 'mingguan', method: 'auto', api });
    assert.equal(created.ok, true, created.error || '');
    const order = created.order;
    assert.equal(order.status, 'PENDING');
    assert.ok(order.payment_ref);
    const paid = await sendWebhook({ id: 'evt-jb-1', data: { ref_id: order.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    assert.equal(paid.ok, true, JSON.stringify(paid));
    assert.equal(db.getJbOrder(order.id).status, 'PAID');
    const rec = db.getJbInstance('6287700000206');
    assert.equal(rec.status, 'ACTIVE');
    const firstExpiry = rec.expiresAt;
    assert.ok(firstExpiry > Date.now() + 6.9 * 86_400_000, 'paket 7 hari aktif');
    // Webhook ganda (event sama) tidak menambah masa aktif.
    const dup = await sendWebhook({ id: 'evt-jb-1', data: { ref_id: order.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    assert.equal(dup.duplicate, true);
    // Replay dengan event berbeda juga tidak menggandakan masa aktif.
    const replay = await sendWebhook({ id: 'evt-jb-2', data: { ref_id: order.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    assert.equal(replay.duplicate, true);
    assert.equal(db.getJbInstance('6287700000206').expiresAt, firstExpiry);

    // Nominal salah ditolak, order tetap PENDING.
    const second = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000206', planId: 'bulanan', method: 'auto', api });
    assert.equal(second.ok, true);
    const wrongAmount = await sendWebhook({ id: 'evt-jb-3', data: { ref_id: second.order.payment_ref, status: 'paid', price: 1000, amount: 1000 } });
    assert.equal(wrongAmount.ok, false);
    assert.equal(wrongAmount.error, 'AMOUNT_MISMATCH');
    assert.equal(db.getJbOrder(second.order.id).status, 'PENDING');
    assert.equal(db.getJbInstance('6287700000206').expiresAt, firstExpiry);
    // Order tidak dikenal ditolak.
    const unknown = await jbPayment.handleJadibotWebhook({ event: { refId: 'JB-TIDAK-ADA', status: 'paid', price: 15000, amount: 15000 }, api, manager });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error, 'ORDER_NOT_FOUND');
  } finally {
    config.payment.webhook.secret = prevSecret;
  }
});

await test('jadibot 5: pembayaran manual konfirmasi aktif, tolak batalkan dan kirim notifikasi', async () => {
  const { manager } = newJbManager();
  jbMainSent.length = 0;
  const ownerJid = '6287700000207@s.whatsapp.net';
  const created = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000207', planId: 'bulanan', method: 'manual', api });
  assert.equal(created.ok, true);
  const order = created.order;
  const beforeConfirm = await jbPayment.confirmManualOrder(order.id, { manager });
  assert.equal(beforeConfirm.ok, false, 'tanpa bukti tidak bisa dikonfirmasi');
  db.updateJbOrder(order.id, { bukti: 'image', proofPath: 'data/smoke-jadibot/proof-test-5.jpg', proofType: 'image' });
  const confirmed = await jbPayment.confirmManualOrder(order.id, { manager, by: 'owner' });
  assert.equal(confirmed.ok, true, confirmed.error || '');
  assert.equal(db.getJbOrder(order.id).status, 'PAID');
  assert.equal(db.getJbInstance('6287700000207').status, 'ACTIVE');
  assert.ok(db.getJbInstance('6287700000207').expiresAt > Date.now() + 29 * 86_400_000, 'paket 30 hari aktif');

  const rejectedOrder = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: '6287700000208@s.whatsapp.net', number: '6287700000208', planId: 'mingguan', method: 'manual', api })).order;
  db.updateJbOrder(rejectedOrder.id, { bukti: 'image', proofPath: 'data/smoke-jadibot/proof-test-5b.jpg', proofType: 'image' });
  jbMainSent.length = 0;
  const rejected = await jbPayment.rejectManualOrder(rejectedOrder.id, { manager, reason: 'Bukti buram' });
  assert.equal(rejected.ok, true);
  assert.equal(db.getJbOrder(rejectedOrder.id).status, 'REJECTED');
  assert.ok(jbMainSent.some((entry) => /ditolak/i.test(entry.content.text || '') && /Bukti buram/.test(entry.content.text || '')), 'notifikasi penolakan terkirim');
  assert.equal(db.getJbInstance('6287700000208'), null, 'instance tidak aktif karena ditolak');
});

await test('jadibot 6: peringatan H-3/H-1, expired tutup socket, perpanjangan menumpuk, sesi tenggang pulih', async () => {
  let fakeNow = Date.now();
  const { manager, fake } = newJbManager({ now: () => fakeNow });
  const number = '6287700000209';
  await pairAndOpen(manager, fake, number, { withFile: true });
  assert.equal(db.getJbInstance(number).status, 'TRIAL');
  // Perpanjang 7 hari saat trial masih aktif: menumpuk dari expiresAt lama.
  const trialExpiry = db.getJbInstance(number).expiresAt;
  await manager.activate({ ownerJid: `${number}@s.whatsapp.net`, number, days: 7, plan: 'mingguan' });
  const stacked = db.getJbInstance(number).expiresAt;
  assert.equal(stacked, trialExpiry + 7 * 86_400_000, 'masa aktif menumpuk');

  // Set sisa 2,5 hari -> peringatan H-3.
  db.setJbInstance(number, { expiresAt: fakeNow + 2.5 * 86_400_000, warned1: 0, warned3: 0 });
  jbMainSent.length = 0;
  await jbPayment.checkJadibotExpiry({ manager, now: fakeNow });
  assert.ok(jbMainSent.some((entry) => /akan habis dalam 3 hari/.test(entry.content.text || '')), 'peringatan H-3 terkirim');
  // Maju 1,6 hari -> sisa 0,9 hari -> peringatan H-1.
  jbMainSent.length = 0;
  fakeNow += Math.floor(1.6 * 86_400_000);
  await jbPayment.checkJadibotExpiry({ manager, now: fakeNow });
  assert.ok(jbMainSent.some((entry) => /akan habis dalam 1 hari/.test(entry.content.text || '')), 'peringatan H-1 terkirim');
  // Maju lewat expiresAt -> socket ditutup, status EXPIRED, sesi diarsipkan.
  const sock = manager.getInstance(number).socket;
  fakeNow = Number(db.getJbInstance(number).expiresAt) + 1000;
  jbMainSent.length = 0;
  await jbPayment.checkJadibotExpiry({ manager, now: fakeNow });
  assert.equal(sock.closed, true, 'socket ditutup saat expired');
  assert.equal(manager.getInstance(number), null, 'instance dilepas');
  assert.equal(db.getJbInstance(number).status, 'EXPIRED');
  assert.equal(jbStorePersist.hasSession(number), false, 'folder sesi tidak tersisa polos');
  assert.equal(jbStorePersist.hasArchive(number), true, 'sesi diarsipkan terenkripsi');
  assert.ok(jbMainSent.some((entry) => /Masa aktif bot/.test(entry.content.text || '') && /habis/.test(entry.content.text || '')), 'notifikasi expired');
  const archivedRaw = fs.readFileSync(jbStorePersist.archiveFile(number), 'utf8');
  assert.ok(!archivedRaw.includes('encrypted'), 'isi sesi terenkripsi, bukan teks polos');

  // Perpanjang setelah expired: dihitung dari sekarang, bukan dari masa lalu.
  await manager.activate({ ownerJid: `${number}@s.whatsapp.net`, number, days: 7, plan: 'mingguan', now: fakeNow });
  assert.equal(db.getJbInstance(number).expiresAt, fakeNow + 7 * 86_400_000);
  assert.equal(jbStorePersist.hasSession(number), true, 'sesi masa tenggang dipulihkan');
  await manager.closeAll();
});

await test('jadibot 7: add-on store (belum bayar ditolak, PAID jalan, expired nonaktif, data terisolasi)', async () => {
  const numberA = '6287700000210';
  const numberB = '6287700000211';
  const now = Date.now();
  db.setJbInstance(numberA, { ownerJid: `${numberA}@s.whatsapp.net`, number: numberA, status: 'ACTIVE', plan: 'bulanan', expiresAt: now + 30 * 86_400_000, trialUsed: true, storeActive: false });
  db.setJbInstance(numberB, { ownerJid: `${numberB}@s.whatsapp.net`, number: numberB, status: 'ACTIVE', plan: 'bulanan', expiresAt: now + 30 * 86_400_000, trialUsed: true, storeActive: true, storeExpiresAt: now + 30 * 86_400_000 });
  const makeReplyRecorder = () => {
    const replies = [];
    return { replies, reply: (payload) => replies.push(typeof payload === 'string' ? payload : payload.text || payload.caption || '') };
  };
  const sender = { key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false } };
  const recA = makeReplyRecorder();
  const msg = (text) => ({ key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false }, message: { conversation: text } });
  // Belum bayar: perintah toko ditolak, bot tetap menjawab menu.
  handleInstanceCommand({ record: db.getJbInstance(numberA), message: msg('!tambahproduk Kaos | 50000 | 5 | Baju'), reply: recA.reply });
  assert.ok(/belum aktif/.test(recA.replies.join('\n')), 'toko nonaktif menolak');
  assert.match(recA.replies.join('\n'), /Unlock Fitur Store/, 'pemilik diberi tahu cara membeli di bot');
  assert.equal(jbStore.listProducts(numberA).length, 0);
  recA.replies.length = 0;
  handleInstanceCommand({ record: db.getJbInstance(numberA), message: msg('!menu'), reply: recA.reply });
  assert.ok(/Perintah/.test(recA.replies.join('\n')), 'bot tetap jalan walau store nonaktif');

  // Menu bot instance sama formatnya dengan bot utama: kartu info + tombol daftar.
  const menuLists = [];
  handleInstanceCommand({
    record: db.getJbInstance(numberA),
    message: msg('!menu'),
    reply: recA.reply,
    sendList: (payload) => menuLists.push(payload)
  });
  assert.equal(menuLists.length, 1, 'menu instance dikirim sebagai list seperti bot utama');
  assert.ok(/B O T  I N F O/.test(menuLists[0].body) && /B O T  I N S T A N C E/.test(menuLists[0].body), 'kartu menu instance');
  assert.equal(menuLists[0].title, '🛍️ MENU UTAMA', 'judul menu sama dengan bot utama');
  assert.ok(menuLists[0].sections?.[0]?.rows?.some((row) => row.id === 'inst:store'), 'baris katalog toko');
  // Tombol list instance diarahkan ke perintah bot instance.
  recA.replies.length = 0;
  handleInstanceCommand({
    record: db.getJbInstance(numberA),
    message: {
      key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'inst:store' }, title: 'Katalog Toko' } }
    },
    reply: recA.reply
  });
  assert.ok(/belum aktif/.test(recA.replies.join('\n')), 'tombol list instance menjalankan perintah toko');

  // Bayar add-on store manual lalu konfirmasi.
  const { manager } = newJbManager();
  const order = (await jbPayment.createJbOrder({ type: 'store', ownerJid: `${numberA}@s.whatsapp.net`, number: numberA, method: 'manual', api })).order;
  assert.equal(order.harga, jbPayment.jbStoreAddon().harga);
  db.updateJbOrder(order.id, { bukti: 'image', proofPath: 'data/smoke-jadibot/proof-test-7.jpg', proofType: 'image' });
  assert.equal((await jbPayment.confirmManualOrder(order.id, { manager })).ok, true);
  const activeA = db.getJbInstance(numberA);
  assert.equal(activeA.storeActive, true);
  assert.ok(activeA.storeExpiresAt > now + 29 * 86_400_000);

  // Perintah toko berjalan.
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg('!tambahproduk Kaos | 50000 | 5 | Baju |'), reply: recA.reply });
  handleInstanceCommand({ record: activeA, message: msg('!tambahproduk Topi | 25000 | 2 | Aksesoris'), reply: recA.reply });
  const productsA = jbStore.listProducts(numberA);
  assert.equal(productsA.length, 2);
  const kaos = productsA.find((item) => item.nama === 'Kaos');
  assert.equal(kaos.harga, 50000);
  assert.equal(kaos.stok, 5);
  assert.equal(kaos.kategori, 'Baju');
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg('!store'), reply: recA.reply });
  assert.ok(/Katalog Toko/.test(recA.replies.join('\n')) && /Kaos/.test(recA.replies.join('\n')));
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg(`!checkout ${kaos.id} 2`), reply: recA.reply });
  assert.ok(/Checkout berhasil/.test(recA.replies.join('\n')));
  assert.equal(jbStore.getProduct(numberA, kaos.id).stok, 3);
  assert.equal(db.listJbStoreOrders(numberA).length, 1);
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg(`!editproduk ${kaos.id} harga=55000 | stok=10`), reply: recA.reply });
  assert.equal(jbStore.getProduct(numberA, kaos.id).harga, 55000);
  assert.equal(jbStore.getProduct(numberA, kaos.id).stok, 10);
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg(`!setkategori ${kaos.id} Pakaian`), reply: recA.reply });
  assert.equal(jbStore.getProduct(numberA, kaos.id).kategori, 'Pakaian');
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg('!stok'), reply: recA.reply });
  assert.ok(/Total stok: \*12\*/.test(recA.replies.join('\n')));
  recA.replies.length = 0;
  handleInstanceCommand({ record: activeA, message: msg(`!hapusproduk ${productsA.find((p) => p.nama === 'Topi').id}`), reply: recA.reply });
  assert.equal(jbStore.listProducts(numberA).length, 1);

  // Semua tombol menu bot instance menjalankan perintahnya.
  const clickList = async (id, record) => {
    recA.replies.length = 0;
    await handleInstanceCommand({
      record,
      message: {
        key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false },
        message: { listResponseMessage: { singleSelectReply: { selectedRowId: id }, title: id } }
      },
      reply: recA.reply
    });
    return recA.replies.join('\n');
  };
  const clickButton = async (id, record) => {
    recA.replies.length = 0;
    await handleInstanceCommand({
      record,
      message: {
        key: { remoteJid: `${numberA}@s.whatsapp.net`, fromMe: false },
        message: {
          interactiveResponseMessage: {
            nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }), displayText: id }
          }
        }
      },
      reply: recA.reply
    });
    return recA.replies.join('\n');
  };
  const freshA = db.getJbInstance(numberA);
  let clickOut = await clickList('inst:store', freshA);
  assert.ok(/Katalog Toko/.test(clickOut) && /Kaos/.test(clickOut), `tombol Katalog Toko: ${clickOut}`);
  clickOut = await clickButton('inst:stok', freshA);
  assert.ok(/Stok Toko/.test(clickOut), `tombol Stok: ${clickOut}`);
  clickOut = await clickList('inst:help', freshA);
  assert.ok(/Bantuan/.test(clickOut) && /Perintah toko/.test(clickOut), `tombol Bantuan: ${clickOut}`);
  clickOut = await clickList('inst:daftarproduk', freshA);
  assert.ok(/Daftar Produk/.test(clickOut), `tombol Daftar Produk: ${clickOut}`);
  clickOut = await clickList('inst:orderlist', freshA);
  assert.ok(/Order Toko/.test(clickOut), `tombol Order Toko: ${clickOut}`);

  // Isolasi: produk instance A tidak terlihat oleh instance B.
  const recB = makeReplyRecorder();
  handleInstanceCommand({ record: db.getJbInstance(numberB), message: { key: { remoteJid: `${numberB}@s.whatsapp.net` }, message: { conversation: '!daftarproduk' } }, reply: recB.reply });
  assert.ok(!/Kaos/.test(recB.replies.join('\n')), 'data instance lain tidak terbongkar');
  assert.equal(jbStore.listProducts(numberB).length, 0);

  // Add-on expired: toko nonaktif, bot tetap jalan.
  db.setJbInstance(numberA, { storeExpiresAt: Date.now() - 1000 });
  jbMainSent.length = 0;
  await jbPayment.checkJadibotExpiry({ manager });
  assert.equal(db.getJbInstance(numberA).storeActive, false);
  recA.replies.length = 0;
  handleInstanceCommand({ record: db.getJbInstance(numberA), message: msg('!store'), reply: recA.reply });
  assert.ok(/belum aktif/.test(recA.replies.join('\n')));
  recA.replies.length = 0;
  handleInstanceCommand({ record: db.getJbInstance(numberA), message: msg('!menu'), reply: recA.reply });
  assert.ok(/Perintah/.test(recA.replies.join('\n')));
  assert.equal(db.getJbInstance(numberA).status, 'ACTIVE', 'bot jadibot tetap aktif');
});

await test('jadibot 8: perintah stop owner (non-owner ditolak, konfirmasi, target, data tetap, socket turun)', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    // Bersihkan status instance dari test sebelumnya agar hitungan target pasti.
    for (const record of db.listJbInstances()) db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
    const n1 = '6287700000212';
    const n2 = '6287700000213';
    await pairAndOpen(manager, fake, n1, { withFile: true });
    await pairAndOpen(manager, fake, n2, { withFile: true });
    const expiryBefore = db.getJbInstance(n1).expiresAt;
    assert.equal(manager.sockets.size, 2);
    const ownerJid = '6281234567890@s.whatsapp.net';
    const ownerCtx = makeCtx(ownerJid);
    const userCtx = makeCtx('6287700000299@s.whatsapp.net');

    sent.length = 0;
    const nonOwnerHandled = await jbPlugin.onMessage(userCtx, { text: '!stopjadibotall', message: userCtx.message });
    assert.equal(nonOwnerHandled, true);
    assert.ok(/khusus owner/i.test(lastBody()), 'non-owner ditolak');
    assert.equal(manager.sockets.size, 2, 'socket tidak berubah oleh non-owner');

    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: '!stopjadibotall', message: ownerCtx.message });
    assert.ok(/2\* instance aktif/.test(lastBody()), 'jumlah target ditampilkan');
    assert.equal(manager.sockets.size, 2, 'belum berhenti sebelum konfirmasi');
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: 'YA', message: ownerCtx.message });
    assert.ok(/Dihentikan: \*2\*/.test(lastBody()), `ringkasan stopall: ${lastBody()}`);
    assert.equal(manager.sockets.size, 0, 'semua socket ditutup');
    assert.equal(fake.created.filter((sock) => sock.closed).length >= 2, true);
    assert.equal(db.getJbInstance(n1).status, 'STOPPED_OWNER');
    assert.equal(db.getJbInstance(n2).status, 'STOPPED_OWNER');
    assert.equal(db.getJbInstance(n1).expiresAt, expiryBefore, 'masa aktif tersimpan');
    assert.equal(db.listJbInstances().filter((r) => r.number === n1 || r.number === n2).length, 2, 'data instance tetap ada');
    assert.ok(jbMainSent.some((entry) => /dihentikan owner/.test(entry.content.text || '')), 'notifikasi ke pemilik terkirim');

    // stopjadibotuser hanya target.
    const n3 = '6287700000214';
    const n4 = '6287700000215';
    await pairAndOpen(manager, fake, n3, { withFile: true });
    await pairAndOpen(manager, fake, n4, { withFile: true });
    assert.equal(manager.sockets.size, 2);
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: `!stopjadibotuser ${n3}`, message: ownerCtx.message });
    assert.ok(/Hentikan instance/.test(lastBody()) && /Sisa:/.test(lastBody()), 'rincian target tampil');
    assert.equal(manager.sockets.size, 2);
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: 'YA', message: ownerCtx.message });
    assert.ok(/dihentikan/.test(lastBody()));
    assert.equal(manager.sockets.size, 1, 'hanya target dihentikan');
    assert.equal(db.getJbInstance(n3).status, 'STOPPED_OWNER');
    assert.equal(db.getJbInstance(n4).status, 'TRIAL', 'instance lain tetap aktif');
    assert.ok(manager.getInstance(n4), 'socket instance lain tetap ada');
    await manager.closeAll();
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 9: isolasi instance (error satu instance tidak keluar, pesan tidak ke bot utama)', async () => {
  const { manager, fake } = newJbManager();
  const a = '6287700000216';
  const b = '6287700000217';
  await pairAndOpen(manager, fake, a, { withFile: true });
  await pairAndOpen(manager, fake, b, { withFile: true });
  const sockA = manager.getInstance(a).socket;
  const sockB = manager.getInstance(b).socket;
  const mainSentBefore = sent.length;
  // Pesan ke instance hanya diproses socket instance, bukan plugin bot utama.
  sockA.emit('message', { key: { remoteJid: '6287700000888@s.whatsapp.net', fromMe: false }, message: { conversation: '!menu' } });
  await sleep(15);
  const instanceText = (entry) =>
    entry.content.text || entry.content.caption || entry.content.interactive?.body || '';
  assert.ok(sockA.sent.some((entry) => entry.jid === '6287700000888@s.whatsapp.net' && /P E R I N T A H/.test(instanceText(entry))), 'instance A membalas sendiri');
  assert.equal(sent.length, mainSentBefore, 'handler bot utama tidak menerima pesan instance');
  assert.equal(jbMainSent.filter((entry) => /Perintah/.test(entry.content.text || '')).length, 0);

  // Error di satu instance tertangkap dan tercatat ke log, tidak keluar ke proses utama.
  sockA.sendMessage = async () => {
    throw new Error('boom-instance');
  };
  sockA.emit('message', { key: { remoteJid: '6287700000889@s.whatsapp.net', fromMe: false }, message: { conversation: '!menu' } });
  await sleep(15);
  const logFile = `${JB_LOGS}/${a}.log`;
  assert.ok(fs.existsSync(logFile), 'log instance dibuat');
  assert.ok(/boom-instance/.test(fs.readFileSync(logFile, 'utf8')), 'error tertulis di log instance');
  // Instance lain dan bot utama tetap berjalan.
  sockB.emit('message', { key: { remoteJid: '6287700000887@s.whatsapp.net', fromMe: false }, message: { conversation: '!menu' } });
  await sleep(15);
  assert.ok(sockB.sent.some((entry) => entry.jid === '6287700000887@s.whatsapp.net'), 'instance B tidak terpengaruh');
  assert.ok(manager.getInstance(b) && manager.getInstance(b).ready, 'instance B tetap siap');

  // Matikan satu instance: instance lain tidak ikut tertutup.
  await manager.stopInstance(a);
  assert.equal(manager.getInstance(a), null);
  assert.ok(manager.getInstance(b), 'instance B tetap ada');
  assert.equal(sockB.closed, false);
  await manager.closeAll();
});

await test('jadibot 10: edge koneksi (reconnect tanpa dobel, permintaan ganda, pesan sebelum siap, restore dari DB)', async () => {
  const { manager, fake } = newJbManager();
  const number = '6287700000218';
  const sock = await pairAndOpen(manager, fake, number);
  assert.equal(manager.sockets.size, 1);

  // Dua permintaan untuk nomor yang sama tidak membuat dua socket.
  db.setJbInstance(number, { status: 'STOPPED_OWNER' });
  await manager.closeAll();
  const first = await manager.startPairing({ userJid: `${number}@s.whatsapp.net`, number });
  const second = await manager.startPairing({ userJid: `${number}@s.whatsapp.net`, number });
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(second.error, 'IN_PROGRESS');
  assert.equal(manager.sockets.size, 1, 'hanya satu socket untuk satu nomor');
  db.setJbInstance(number, { status: 'TRIAL', expiresAt: Date.now() + 86_400_000 });
  const createdBeforeReconnect = fake.created.length;
  const connecting = manager.getInstance(number).socket;
  connecting.emit('qr', 'qr');
  await sleep(10);
  connecting.emit('open');
  await sleep(10);
  // Putus setelah tersambung -> reconnect tanpa instance ganda.
  connecting.emit('close', { statusCode: 428 });
  await sleep(40);
  assert.equal(fake.created.length, createdBeforeReconnect + 1, 'socket baru dibuat untuk reconnect');
  assert.equal(manager.sockets.size, 1, 'tidak ada instance ganda');
  const reconnected = manager.getInstance(number).socket;
  reconnected.emit('open');
  await sleep(10);
  assert.equal(manager.getInstance(number).ready, true, 'tersambung kembali');
  assert.equal(manager.sockets.size, 1);

  // Pesan masuk sebelum sesi siap tidak hilang dan tidak crash.
  await manager.closeAll();
  db.setJbInstance(number, { status: 'TRIAL', expiresAt: Date.now() + 86_400_000, trialUsed: true });
  assert.equal((await manager.startQr({ userJid: `${number}@s.whatsapp.net` })).ok, false, 'QR tanpa nomor target ditolak');
  await manager.startQr({ userJid: `${number}@s.whatsapp.net`, number });
  const earlySock = fake.created[fake.created.length - 1];
  earlySock.emit('message', { key: { remoteJid: '6287700000666@s.whatsapp.net', fromMe: false }, message: { conversation: '!menu' } });
  earlySock.emit('open');
  await sleep(15);
  assert.ok(earlySock.sent.some((entry) => entry.jid === '6287700000666@s.whatsapp.net' && /P E R I N T A H/.test(entry.content.text || entry.content.caption || entry.content.interactive?.body || '')), 'pesan sebelum siap diproses setelah open');
  await manager.closeAll();

  // Restart proses: hanya instance aktif yang disambungkan ulang dari database.
  const nActive = '6287700000219';
  const nExpired = '6287700000220';
  const nStopped = '6287700000221';
  for (const n of [nActive, nExpired, nStopped]) {
    fs.mkdirSync(jbStorePersist.sessionDir(n), { recursive: true });
    fs.writeFileSync(`${jbStorePersist.sessionDir(n)}/creds.json`, '{"encrypted":true}');
  }
  db.setJbInstance(nActive, { ownerJid: `${nActive}@s.whatsapp.net`, number: nActive, status: 'ACTIVE', plan: 'mingguan', trialUsed: true, expiresAt: Date.now() + 5 * 86_400_000 });
  db.setJbInstance(nExpired, { ownerJid: `${nExpired}@s.whatsapp.net`, number: nExpired, status: 'ACTIVE', plan: 'mingguan', trialUsed: true, expiresAt: Date.now() - 1000 });
  db.setJbInstance(nStopped, { ownerJid: `${nStopped}@s.whatsapp.net`, number: nStopped, status: 'STOPPED_OWNER', plan: 'mingguan', trialUsed: true, expiresAt: Date.now() + 5 * 86_400_000 });
  const restarted = newJbManager();
  // Matikan socket dari instance lain yang masih aktif di DB agar hitungan bersih.
  for (const record of db.listJbInstances()) {
    if (![nActive, nExpired, nStopped].includes(record.key) && ['ACTIVE', 'TRIAL'].includes(record.status)) {
      db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
    }
  }
  const restored = await restarted.manager.restoreActive();
  assert.equal(restored.started, 1, 'hanya satu instance aktif disambungkan');
  assert.ok(restarted.manager.getInstance(nActive));
  assert.equal(restarted.manager.getInstance(nExpired), null);
  assert.equal(restarted.manager.getInstance(nStopped), null);
  assert.equal(db.getJbInstance(nExpired).status, 'EXPIRED');
  restarted.fake.created[0].emit('qr', 'qr');
  await sleep(10);
  restarted.fake.created[0].emit('open');
  await sleep(10);
  assert.equal(restarted.manager.getInstance(nActive).ready, true);
  await restarted.manager.closeAll();
});

await test('jadibot 11: webhook asli tanpa price cek gateway, nominal kurang ditolak, polling memulihkan dan respons hilang', async () => {
  const { manager } = newJbManager();
  const secret = 'smoke-jb-webhook-secret-2';
  const prevSecret = config.payment.webhook.secret;
  config.payment.webhook.secret = secret;
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const sendWebhook = async (body) => {
    const payload = JSON.stringify(body);
    return handleWebhook({ payload, signature: sign(payload), api, sock, logger });
  };
  try {
    // 1) Webhook tanpa price, amount = harga + fee. Gateway mengonfirmasi paid + price = harga.
    const ownerJidA = '6287700000230@s.whatsapp.net';
    const orderA = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: ownerJidA, number: '6287700000230', planId: 'mingguan', method: 'auto', api })).order;
    const topupA = mock.topups.get(orderA.payment_ref);
    assert.ok(topupA, 'invoice dibuat di gateway');
    topupA.data.status = 'paid';
    const paidNoPrice = await sendWebhook({ id: 'evt-jb-real-1', data: { ref_id: orderA.payment_ref, status: 'paid', amount: 16000 } });
    assert.equal(paidNoPrice.ok, true, JSON.stringify(paidNoPrice));
    assert.equal(db.getJbOrder(orderA.id).status, 'PAID');
    assert.equal(db.getJbInstance('6287700000230').status, 'ACTIVE');

    // 2) Nominal kurang (tanpa price) ditolak dan event tidak dikunci.
    const ownerJidB = '6287700000231@s.whatsapp.net';
    const orderB = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: ownerJidB, number: '6287700000231', planId: 'mingguan', method: 'auto', api })).order;
    const topupB = mock.topups.get(orderB.payment_ref);
    topupB.data.status = 'paid';
    const lowAmount = await sendWebhook({ id: 'evt-jb-real-2', data: { ref_id: orderB.payment_ref, status: 'paid', amount: 1000 } });
    assert.equal(lowAmount.ok, false);
    assert.equal(lowAmount.error, 'AMOUNT_MISMATCH');
    assert.equal(db.getJbOrder(orderB.id).status, 'PENDING');
    // Event ID sama dengan nominal benar tetap bisa diproses (tidak dianggap duplikat).
    const retried = await sendWebhook({ id: 'evt-jb-real-2', data: { ref_id: orderB.payment_ref, status: 'paid', price: 15000, amount: 16000 } });
    assert.equal(retried.ok, true, JSON.stringify(retried));
    assert.equal(db.getJbOrder(orderB.id).status, 'PAID');

    // 3) Webhook tidak masuk: polling gateway mengaktifkan order otomatis.
    const ownerJidC = '6287700000232@s.whatsapp.net';
    const orderC = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: ownerJidC, number: '6287700000232', planId: 'bulanan', method: 'auto', api })).order;
    const topupC = mock.topups.get(orderC.payment_ref);
    assert.equal(topupC.data.status, 'pending');
    const notYet = await jbPayment.pollPendingJbOrders({ api, manager });
    assert.equal(db.getJbOrder(orderC.id).status, 'PENDING', 'belum dibayar tidak aktif');
    assert.ok(notYet.checked >= 1);
    topupC.data.status = 'paid';
    const polled = await jbPayment.pollPendingJbOrders({ api, manager });
    assert.ok(polled.paid >= 1, 'polling mengaktifkan order');
    assert.equal(db.getJbOrder(orderC.id).status, 'PAID');
    assert.equal(db.getJbInstance('6287700000232').status, 'ACTIVE');
    assert.ok(db.getJbInstance('6287700000232').expiresAt > Date.now() + 29 * 86_400_000);

    // 4) Respons invoice hilang: ref tetap sama dan tagihan dipulihkan dari gateway.
    mock.loseNextTopupResponse = true;
    const ownerJidD = '6287700000233@s.whatsapp.net';
    const createdD = await jbPayment.createJbOrder({ type: 'bot', ownerJid: ownerJidD, number: '6287700000233', planId: 'mingguan', method: 'auto', api });
    assert.equal(createdD.ok, true, `recover invoice: ${createdD.error || ''}`);
    assert.equal(createdD.invoice.recovered, true);
    assert.equal(createdD.order.payment_ref, createdD.order.id, 'ref deterministik sama dengan ID order');
    const topupD = mock.topups.get(createdD.order.payment_ref);
    assert.ok(topupD, 'tagihan yang sama ada di gateway');
    topupD.data.status = 'paid';
    const polledD = await jbPayment.pollPendingJbOrders({ api, manager });
    assert.ok(polledD.paid >= 1);
    assert.equal(db.getJbOrder(createdD.order.id).status, 'PAID');
  } finally {
    config.payment.webhook.secret = prevSecret;
  }
});

await test('jadibot 12: otorisasi toko (publik vs pemilik/fromMe), checkout terkunci, qty, order toko, prefix tak dikenal', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const bot = '6287700000301';
    const buyer = '6287700000400';
    const inst = await pairAndOpen(manager, fake, bot, { withFile: true });
    const active = db.setJbInstance(bot, {
      status: 'ACTIVE',
      plan: 'bulanan',
      trialUsed: true,
      expiresAt: Date.now() + 30 * 86_400_000,
      storeActive: true,
      storeExpiresAt: Date.now() + 30 * 86_400_000,
      ownerJid: `${bot}@s.whatsapp.net`
    });
    const sockRef = manager.getInstance(bot).socket;
    const send = async (text, { jid = buyer, fromMe = false } = {}) => {
      const live = manager.getInstance(bot);
      if (live) live.rate = [];
      sockRef.sent.length = 0;
      sockRef.emit('message', {
        key: { remoteJid: `${jid}@s.whatsapp.net`, fromMe },
        message: { conversation: text }
      });
      await sleep(25);
      return sockRef.sent.map((entry) => entry.content.text || '').join('\n');
    };

    // Pemilik dari HP bot (fromMe) menambah produk.
    let reply = await send('!tambahproduk Kaos | 50000 | 5 | Baju', { fromMe: true });
    assert.ok(/ditambahkan/.test(reply), `owner fromMe bisa tambah produk: ${reply}`);
    const product = jbStore.listProducts(bot).find((item) => item.nama === 'Kaos');
    assert.ok(product, 'produk tersimpan');

    // Pembeli ditolak pada perintah pemilik, DB tidak berubah.
    reply = await send(`!hapusproduk ${product.id}`);
    assert.ok(/khusus pemilik bot/.test(reply), `pembeli ditolak hapus: ${reply}`);
    assert.ok(jbStore.getProduct(bot, product.id), 'produk tidak terhapus oleh pembeli');
    reply = await send('!daftarproduk');
    assert.ok(/khusus pemilik bot/.test(reply), 'daftar produk khusus pemilik');

    // Pembeli tetap boleh memakai perintah publik.
    reply = await send('!store');
    assert.ok(/Katalog Toko/.test(reply) && /Kaos/.test(reply), 'pembeli bisa lihat katalog');
    // Tombol list dan tombol quick reply menu instance diteruskan manager ke handler.
    sockRef.sent.length = 0;
    sockRef.emit('message', {
      key: { remoteJid: `${buyer}@s.whatsapp.net`, fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'inst:store' }, title: 'Katalog Toko' } }
    });
    await sleep(25);
    const listReply = sockRef.sent.map((entry) => entry.content.text || entry.content.caption || '').join('\n');
    assert.ok(/Katalog Toko/.test(listReply) && /Kaos/.test(listReply), `tombol list diproses manager: ${listReply}`);
    sockRef.sent.length = 0;
    sockRef.emit('message', {
      key: { remoteJid: `${buyer}@s.whatsapp.net`, fromMe: false },
      message: {
        interactiveResponseMessage: {
          nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: 'inst:stok' }), displayText: 'Stok' }
        }
      }
    });
    await sleep(25);
    const buttonReply = sockRef.sent.map((entry) => entry.content.text || '').join('\n');
    assert.ok(/Stok Toko/.test(buttonReply), `tombol quick reply diproses manager: ${buttonReply}`);
    jbMainSent.length = 0;
    reply = await send(`!checkout ${product.id} 2`);
    assert.ok(/Checkout berhasil/.test(reply), `pembeli bisa checkout: ${reply}`);
    assert.equal(jbStore.getProduct(bot, product.id).stok, 3);
    const order = db.listJbStoreOrders(bot)[0];
    assert.equal(order.buyerNumber, buyer);
    assert.equal(order.buyerJid, `${buyer}@s.whatsapp.net`);
    assert.equal(order.status, 'PENDING');
    assert.ok(order.createdAt, 'createdAt tercatat');
    await sleep(10);
    assert.ok(jbMainSent.some((entry) => /Order toko baru/.test(entry.content.text || '') && entry.content.text.includes(order.id)), 'pemilik dapat notifikasi order');

    // Validasi qty dan lock stok.
    reply = await send(`!checkout ${product.id} 0`);
    assert.ok(/Jumlah harus angka 1 sampai 100/.test(reply), 'qty 0 ditolak');
    reply = await send(`!checkout ${product.id} 101`);
    assert.ok(/Jumlah harus angka 1 sampai 100/.test(reply), 'qty 101 ditolak');
    jbStore.editProduct(bot, product.id, {});
    db.setJbStoreProduct(bot, product.id, { ...jbStore.getProduct(bot, product.id), lockedUntil: Date.now() + 10_000 });
    reply = await send(`!checkout ${product.id} 1`);
    assert.ok(/sedang diproses/.test(reply), 'lock menolak checkout bersamaan');
    assert.equal(jbStore.getProduct(bot, product.id).stok, 3, 'stok tidak berkurang saat terkunci');
    db.setJbStoreProduct(bot, product.id, { ...jbStore.getProduct(bot, product.id), lockedUntil: 0 });
    assert.equal(jbStore.checkout(bot, product.id, { qty: 1.5 }).ok, false, 'qty pecahan ditolak');

    // Prefix dikenal tetapi command tidak ada: balas bantuan singkat.
    reply = await send('!perintahngawur');
    assert.ok(/Perintah tidak dikenal/.test(reply) && /Perintah tersedia/.test(reply), 'command tak dikenal dibalas bantuan');

    // Perintah order pemilik.
    reply = await send('!orderlist', { fromMe: true });
    assert.ok(reply.includes(order.id), 'orderlist menampilkan order');
    reply = await send(`!orderdone ${order.id}`, { fromMe: true });
    assert.ok(/ditandai DONE/.test(reply), 'orderdone berhasil');
    assert.equal(db.getJbStoreOrder(order.id).status, 'DONE');
    reply = await send(`!checkout ${product.id} 2`);
    const order2 = db.listJbStoreOrders(bot).find((item) => item.id !== order.id);
    assert.ok(order2, 'order kedua dibuat');
    reply = await send(`!orderbatal ${order2.id}`, { fromMe: true });
    assert.ok(/dibatalkan dan stok dikembalikan/.test(reply), 'orderbatal berhasil');
    assert.equal(db.getJbStoreOrder(order2.id).status, 'CANCELED');
    assert.equal(jbStore.getProduct(bot, product.id).stok, 3, 'stok kembali setelah batal');

    // fromMe yang bukan perintah tidak dibalas (mencegah loop balasan bot).
    reply = await send('halo ini balasan bot', { fromMe: true });
    assert.equal(reply, '', 'balasan bot non-perintah diabaikan');

    // Pemilik fromMe menghapus produk.
    reply = await send(`!hapusproduk ${product.id}`, { fromMe: true });
    assert.ok(/dihapus/.test(reply), 'owner fromMe bisa hapus');
    assert.equal(jbStore.getProduct(bot, product.id), null);
    assert.equal(active.number, bot);
    await manager.closeAll();
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 13: order paket terikat nomor bot target, aktivasi tidak menimpa nomor lain', async () => {
  const { manager } = newJbManager();
  const owner = '6287700000500';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const botA = '6287700000501';
  const botB = '6287700000502';
  const now = Date.now();
  db.setJbInstance(botA, {
    ownerJid,
    ownerNumber: owner,
    number: botA,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: now + 10 * 86_400_000
  });
  const expA = db.getJbInstance(botA).expiresAt;
  const orderA = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: botA, botNumber: botA, planId: 'mingguan', method: 'manual', api })).order;
  const orderB = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: botB, botNumber: botB, planId: 'bulanan', method: 'auto', api })).order;
  assert.equal(orderA.number, botA, 'order A memakai nomor bot A');
  assert.equal(orderB.number, botB, 'order B memakai nomor bot B');
  assert.equal(orderA.ownerNumber, owner, 'nomor pemesan disimpan terpisah');
  assert.equal(orderB.ownerNumber, owner);
  assert.ok(!db.getJbInstance(owner), 'nomor pemesan tidak dipakai sebagai record instance');
  assert.ok(mock.topups.get(orderB.payment_ref), 'invoice order B dibuat');

  // Bayar hanya order B.
  const paid = await jbPayment.handleJadibotWebhook({ event: { refId: orderB.payment_ref, status: 'paid', price: 25000, amount: 26000 }, api, manager });
  assert.equal(paid.ok, true, JSON.stringify(paid));
  assert.equal(db.getJbOrder(orderB.id).status, 'PAID');
  assert.equal(db.getJbOrder(orderA.id).status, 'PENDING', 'order A tetap pending');
  const recB = db.getJbInstance(botB);
  assert.equal(recB.status, 'ACTIVE');
  assert.equal(recB.number, botB, 'nomor bot B tidak ditimpa');
  assert.equal(recB.ownerNumber, owner);
  assert.ok(recB.expiresAt > now + 29 * 86_400_000, 'masa aktif B bertambah');
  assert.equal(db.getJbInstance(botA).expiresAt, expA, 'masa aktif bot A tidak berubah');
  assert.ok(!db.findJbInstanceByNumber(owner), 'tidak ada record memakai nomor pemesan');

  // Aktivasi ulang nomor B tidak menimpa nomor dan tidak menyentuh A.
  const beforeB = db.getJbInstance(botB).expiresAt;
  await manager.activate({ ownerJid, number: botB, days: 1, plan: 'bulanan' });
  assert.equal(db.getJbInstance(botB).number, botB);
  assert.equal(db.getJbInstance(botB).expiresAt, beforeB + 86_400_000, 'perpanjangan menumpuk di B');
  assert.equal(db.getJbInstance(botA).expiresAt, expA, 'A tetap tidak berubah');
  await manager.closeAll();
});

await test('jadibot 14: alur beli minta nomor bot, bukti manual tersimpan dan terkirim ke owner', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const buyer = '6287700000600@s.whatsapp.net';
    const botNumber = '6287700000601';
    const ctx = makeCtx(buyer);
    sent.length = 0;
    await jbPlugin.onButton(ctx, { id: 'jb:buy:mingguan:manual' });
    assert.ok(/Kirim nomor bot/.test(lastBody()), 'alur beli meminta nomor bot dulu');
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botNumber, message: ctx.message });
    const order = db.listJbOrders().find((item) => item.ownerJid === buyer && item.number === botNumber);
    assert.ok(order, 'order dibuat dengan nomor bot target');
    assert.equal(order.ownerNumber, '6287700000600');
    assert.equal(order.method, 'manual');
    assert.ok(/Nomor bot: \*6287700000601\*/.test(lastBody()), 'rincian order menampilkan nomor bot');

    // Bukti gambar tanpa caption: diunduh, disimpan 0600, dikirim ke owner.
    const proofCtx = makeCtx(buyer);
    proofCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-1', fromMe: false },
      message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 2048, caption: '' } }
    };
    proofCtx.downloadMediaMessage = async () => Buffer.from('fake-proof-content');
    sent.length = 0;
    await jbPlugin.onMessage(proofCtx, { text: '', message: proofCtx.message });
    const saved = db.getJbOrder(order.id);
    assert.ok(saved.proofPath && fs.existsSync(saved.proofPath), 'file bukti tersimpan');
    assert.equal(saved.proofType, 'image');
    assert.equal(saved.bukti, 'image');
    assert.equal(fs.readFileSync(saved.proofPath, 'utf8'), 'fake-proof-content');
    assert.equal(fs.statSync(saved.proofPath).mode & 0o777, 0o600, 'permission bukti 0600');
    const ownerMsg = sent.find((entry) => entry.to === '6281234567890@s.whatsapp.net');
    assert.ok(ownerMsg, 'bukti diteruskan ke owner');
    assert.ok(Buffer.isBuffer(ownerMsg.payload.image), 'media gambar dikirim ke owner');
    assert.ok(ownerMsg.payload.caption.includes(order.id) && /jadibotconfirm/.test(ownerMsg.payload.caption), 'caption memuat id dan perintah konfirmasi');
    assert.ok(ownerMsg.payload.caption.includes(botNumber) && /mingguan/.test(ownerMsg.payload.caption), 'caption memuat nomor bot dan paket');

    // Batas tipe dan ukuran.
    const beforePath = saved.proofPath;
    const badTypeCtx = makeCtx(buyer);
    badTypeCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-2' },
      message: { imageMessage: { mimetype: 'image/gif', fileLength: 100 } }
    };
    badTypeCtx.downloadMediaMessage = async () => Buffer.from('x');
    sent.length = 0;
    await jbPlugin.onMessage(badTypeCtx, { text: '', message: badTypeCtx.message });
    assert.ok(/tidak didukung/.test(lastBody()), 'tipe bukti salah ditolak');
    const bigCtx = makeCtx(buyer);
    bigCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-3' },
      message: { imageMessage: { mimetype: 'image/png', fileLength: 6 * 1024 * 1024 } }
    };
    bigCtx.downloadMediaMessage = async () => Buffer.from('x');
    sent.length = 0;
    await jbPlugin.onMessage(bigCtx, { text: '', message: bigCtx.message });
    assert.ok(/terlalu besar/.test(lastBody()), 'bukti > 5 MB ditolak');
    assert.equal(db.getJbOrder(order.id).proofPath, beforePath, 'bukti lama tidak tertimpa');
    await manager.closeAll();
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 15: flush DB setelah PAID bertahan, order PENDING lewat 24 jam jadi EXPIRED', async () => {
  const { manager } = newJbManager();
  const ownerJid = '6287700000700@s.whatsapp.net';
  const bot = '6287700000701';
  const created = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, planId: 'mingguan', method: 'auto', api });
  assert.equal(created.ok, true, created.error || '');
  const dbFile = process.env.DATABASE_FILE || 'data/smoke-db.json';
  let disk = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  assert.ok(disk.jbOrders[created.order.id], 'order baru langsung ditulis sinkron');

  const paid = await jbPayment.handleJadibotWebhook({ event: { refId: created.order.payment_ref, status: 'paid', price: 15000, amount: 16000 }, api, manager });
  assert.equal(paid.ok, true, JSON.stringify(paid));
  const expiresAt = db.getJbInstance(bot).expiresAt;
  disk = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  assert.equal(disk.jbOrders[created.order.id].status, 'PAID', 'status PAID tertulis ke disk');
  assert.equal(disk.jbInstances[bot].expiresAt, expiresAt, 'expiresAt tertulis ke disk');
  assert.equal(disk.jbInstances[bot].status, 'ACTIVE');

  // Order manual PENDING lewat 24 jam -> EXPIRED + notifikasi.
  const oldManual = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000702', planId: 'mingguan', method: 'manual', api })).order;
  db.updateJbOrder(oldManual.id, { createdAt: Date.now() - 25 * 3_600_000 });
  // Order otomatis PENDING lewat 24 jam -> EXPIRED dan tidak dipolling lagi.
  const oldAuto = (await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: '6287700000703', planId: 'mingguan', method: 'auto', api })).order;
  db.updateJbOrder(oldAuto.id, { createdAt: Date.now() - 25 * 3_600_000 });
  jbMainSent.length = 0;
  const result = await jbPayment.checkJadibotExpiry({ manager });
  assert.ok(result.expiredOrders >= 2, 'order lama ditandai expired');
  assert.equal(db.getJbOrder(oldManual.id).status, 'EXPIRED');
  assert.equal(db.getJbOrder(oldAuto.id).status, 'EXPIRED');
  assert.ok(jbMainSent.some((entry) => /kedaluwarsa/.test(entry.content.text || '') && entry.content.text.includes(oldManual.id)), 'user manual diberi tahu');
  await manager.closeAll();
});

await test('jadibot 16: stopjadibotall menghitung target dari manager dan hanya menutup socket target', async () => {
  const a = newJbManager();
  const b = newJbManager();
  const x = '6287700000901';
  const y = '6287700000902';
  const z = '6287700000903';
  const w = '6287700000904';
  // Bersihkan status record lama agar hitungan target pasti.
  for (const record of db.listJbInstances()) {
    if (![x, y, z, w].includes(record.key)) db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
  }
  const sockX = await pairAndOpen(a.manager, a.fake, x, { withFile: true });
  const sockY = await pairAndOpen(a.manager, a.fake, y, { withFile: true });
  // Socket X masih tersambung walau status DB belum final.
  db.setJbInstance(x, { status: 'STOPPED_OWNER' });
  // Record Z aktif tanpa socket.
  db.setJbInstance(z, { ownerJid: `${z}@s.whatsapp.net`, number: z, status: 'ACTIVE', plan: 'bulanan', trialUsed: true, expiresAt: Date.now() + 5 * 86_400_000 });
  // Manager B punya socket sendiri yang tidak boleh ikut ditutup.
  const sockW = await pairAndOpen(b.manager, b.fake, w, { withFile: true });
  // Socket W milik manager lain; status DB-nya belum final sehingga bukan target manager A.
  db.setJbInstance(w, { status: 'STOPPED_OWNER' });
  const targets = a.manager.listStopTargets().map((item) => item.key).sort();
  assert.deepEqual(targets, [x, y, z].sort(), 'target dari manager termasuk socket non-final dan record aktif');
  const result = await a.manager.stopAll({ reason: 'uji stopall' });
  assert.equal(result.total, 3);
  assert.equal(result.stopped, 3);
  assert.equal(result.failed.length, 0);
  assert.deepEqual(result.numbers.slice().sort(), [x, y, z].sort());
  assert.equal(sockX.closed, true);
  assert.equal(sockY.closed, true);
  assert.equal(sockW.closed, false, 'socket manager lain tidak ikut ditutup');
  assert.ok(b.manager.getInstance(w), 'instance manager lain tetap ada');
  for (const n of [x, y, z]) {
    const rec = db.getJbInstance(n);
    assert.equal(rec.status, 'STOPPED_OWNER');
    assert.ok(rec.stoppedAt, 'stoppedAt tercatat');
    assert.equal(rec.stoppedBy, 'owner');
    assert.equal(rec.stopReason, 'uji stopall');
  }
  assert.equal(db.getJbInstance(w).status, 'STOPPED_OWNER', 'record instance lain tidak berubah');
  assert.equal(db.getJbInstance(w).stopReason || '', '', 'instance lain tidak ikut dihentikan');
  await a.manager.closeAll();
  await b.manager.closeAll();
});

await test('jadibot 17: alur QR meminta nomor target bot dan kebijakan trial per nomor/pemilik', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  const prevScope = config.jadibot.trialScope;
  try {
    const owner = '6287700000800';
    const ownerJid = `${owner}@s.whatsapp.net`;
    const bot = '6287700000801';
    const ctx = makeCtx(ownerJid);
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: 'jb:qr' });
    assert.ok(/Kirim nomor bot/.test(lastBody()), 'QR meminta nomor target dulu');
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: bot, message: ctx.message });
    // Daftar pilihan dikirim dulu sebelum QR/pairing dimulai.
    assert.equal(fake.created.length, 0, 'belum ada socket sebelum pilihan paket');
    assert.ok(JSON.stringify(sent).includes(`jb:go:qr:trial:${bot}`), 'opsi trial tampil sebelum QR');
    assert.ok(JSON.stringify(sent).includes(`jb:go:qr:mingguan:${bot}`), 'opsi 1 minggu tampil sebelum QR');
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:qr:mingguan:${bot}` });
    assert.ok(/QR untuk nomor/.test(lastBody()), 'QR dimulai setelah pilih paket');
    const sockQr = fake.created[fake.created.length - 1];
    assert.equal(sockQr.number, bot, 'socket memakai nomor target');
    assert.ok(sockQr.sessionDir.endsWith(bot), 'folder sesi memakai nomor target');
    const recQr = db.getJbInstance(bot);
    assert.equal(recQr.number, bot);
    assert.equal(recQr.ownerJid, ownerJid, 'pemilik tersimpan terpisah dari nomor bot');
    assert.equal(recQr.pendingPlan, 'mingguan', 'paket terpilih tersimpan');
    jbMainSent.length = 0;
    sockQr.emit('qr', 'qr-target');
    await sleep(15);
    const qrImage = jbMainSent.find((entry) => Buffer.isBuffer(entry.content.image));
    assert.ok(qrImage, 'QR terkirim');
    assert.ok(qrImage.content.caption.includes(`Nomor bot: *${bot}*`), 'caption QR menampilkan nomor target');
    await manager.closeAll();
    db.setJbInstance(bot, { status: 'STOPPED_OWNER' });

    // Nomor target tidak valid ditolak sebelum socket dibuat.
    await jbPlugin.onList(ctx, { id: 'jb:qr' });
    const before = fake.created.length;
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: '12345', message: ctx.message });
    assert.ok(/tidak valid/.test(lastBody()), 'nomor target tidak valid ditolak');
    assert.equal(fake.created.length, before, 'tidak ada socket dibuat');

    const openFor = async (ownerJidValue, botNumber) => {
      const started = await manager.startPairing({ userJid: ownerJidValue, number: botNumber });
      assert.equal(started.ok, true, started.error || '');
      const s = fake.created[fake.created.length - 1];
      s.emit('qr', 'q');
      await sleep(10);
      s.emit('open');
      await sleep(10);
      return s;
    };

    // Scope owner: satu pemilik hanya sekali trial (dipilih manual setelah tertaut).
    config.jadibot.trialScope = 'owner';
    const ownerA = '6287700000810@s.whatsapp.net';
    const ownerB = '6287700000820@s.whatsapp.net';
    fc1: {
      const firstSock = await openFor(ownerA, '6287700000811');
      assert.equal(db.getJbInstance('6287700000811').status, 'PENDING', 'tidak langsung trial');
      assert.equal(firstSock.closed, false, 'socket tetap siap memilih paket');
      assert.equal((await manager.startTrial({ ownerJid: ownerA, number: '6287700000811' })).ok, true);
      assert.equal(db.getJbInstance('6287700000811').status, 'TRIAL');
      assert.equal(db.getJbInstance('6287700000811').trialScope, 'owner');
      await openFor(ownerA, '6287700000812');
      const secondTrial = await manager.startTrial({ ownerJid: ownerA, number: '6287700000812' });
      assert.equal(secondTrial.ok, false, 'pemilik sama tidak dapat trial kedua');
      assert.match(secondTrial.error, /sudah pernah dipakai/);
      assert.notEqual(db.getJbInstance('6287700000812').status, 'TRIAL');
      await openFor(ownerB, '6287700000821');
      assert.equal((await manager.startTrial({ ownerJid: ownerB, number: '6287700000821' })).ok, true);
      assert.equal(db.getJbInstance('6287700000821').status, 'TRIAL', 'pemilik lain tetap dapat trial');
      await manager.closeAll();
    }

    // Scope number (default): nomor bot lain milik pemilik sama tetap dapat trial.
    config.jadibot.trialScope = 'number';
    await openFor(ownerA, '6287700000813');
    assert.equal((await manager.startTrial({ ownerJid: ownerA, number: '6287700000813' })).ok, true);
    assert.equal(db.getJbInstance('6287700000813').status, 'TRIAL', 'trial per nomor bot');
    assert.equal(db.getJbInstance('6287700000813').trialScope, 'number');

    // Tombol/list pilihan: pick trial mengaktifkan trial, pick paket menampilkan metode bayar dengan nomor bot.
    await openFor(ownerA, '6287700000814');
    const ctxPick = makeCtx(ownerA);
    sent.length = 0;
    await jbPlugin.onList(ctxPick, { id: 'jb:pick:trial:6287700000814' });
    assert.match(lastBody(), /Trial gratis untuk \*6287700000814\*/);
    assert.equal(db.getJbInstance('6287700000814').status, 'TRIAL');
    await openFor(ownerA, '6287700000815');
    sent.length = 0;
    await jbPlugin.onList(ctxPick, { id: 'jb:pick:mingguan:6287700000815' });
    assert.ok(/Harga: \*Rp\s?15\.000\*/.test(lastBody()), 'detail paket 1 minggu tampil');
    assert.ok(sent.some((m) => JSON.stringify(m).includes('jb:buy:mingguan:auto:6287700000815')), 'tombol bayar membawa nomor bot');
    assert.notEqual(db.getJbInstance('6287700000815').status, 'TRIAL', 'pilih paket tidak mengaktifkan trial');
    await manager.closeAll();
    for (const n of ['6287700000811', '6287700000812', '6287700000821', '6287700000813', '6287700000814', '6287700000815']) {
      db.setJbInstance(n, { status: 'STOPPED_OWNER' });
    }
  } finally {
    config.jadibot.trialScope = prevScope;
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 17b: daftar pilihan sebelum pairing, trial otomatis setelah tertaut, paket terpilih lanjut bayar', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const owner = '6287700000830';
    const ownerJid = `${owner}@s.whatsapp.net`;
    const ctx = makeCtx(ownerJid);
    const botTrial = '6287700000831';

    // Pairing Code: setelah nomor dikirim, daftar pilihan muncul dulu, belum ada socket.
    await jbPlugin.onList(ctx, { id: 'jb:pairing' });
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botTrial, message: ctx.message });
    assert.equal(fake.created.length, 0, 'pairing belum dimulai sebelum pilih paket');
    const rows = lastRows();
    assert.ok(rows.some((row) => row.id === `jb:go:pairing:trial:${botTrial}`), 'opsi trial tampil');
    assert.ok(rows.some((row) => row.id === `jb:go:pairing:bulanan:${botTrial}`), 'opsi 1 bulan tampil');
    assert.equal(db.getJbInstance(botTrial), null, 'record belum dibuat sebelum pilih paket');

    // Pilih Trial: pairing mulai, trial diaktifkan otomatis setelah nomor tertaut.
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:trial:${botTrial}` });
    assert.ok(/Menyiapkan kode pairing/.test(lastBody()), 'pairing dimulai setelah pilih trial');
    const sockTrial = fake.created[fake.created.length - 1];
    assert.equal(sockTrial.number, botTrial);
    assert.equal(db.getJbInstance(botTrial).pendingPlan, 'trial');
    jbMainSent.length = 0;
    sockTrial.emit('qr', 'qr-trial');
    await sleep(10);
    sockTrial.emit('open');
    await sleep(20);
    const recTrial = db.getJbInstance(botTrial);
    assert.equal(recTrial.status, 'TRIAL', 'trial aktif otomatis setelah memilih trial lalu tertaut');
    assert.equal(recTrial.trialUsed, true);
    assert.equal(recTrial.pendingPlan, '', 'pendingPlan dibersihkan');
    assert.ok(jbMainSent.some((entry) => /Trial gratis aktif/.test(entry.content.text || '')), 'konfirmasi trial terkirim');
    await manager.closeAll();
    db.setJbInstance(botTrial, { status: 'STOPPED_OWNER' });

    // Nomor yang trial-nya sudah dipakai tidak menampilkan opsi trial lagi.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibot pairing ${botTrial}`, message: ctx.message });
    const rowsUsed = lastRows();
    assert.ok(!rowsUsed.some((row) => row.id.includes(':trial:')), 'opsi trial disembunyikan bila sudah dipakai');
    assert.ok(rowsUsed.some((row) => row.id === `jb:go:pairing:mingguan:${botTrial}`), 'opsi paket tetap ada');

    // Pilih paket berbayar: pairing tetap jalan, setelah tertaut muncul tombol bayar dengan nomor bot.
    const botPaid = '6287700000832';
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibot pairing ${botPaid}`, message: ctx.message });
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:mingguan:${botPaid}` });
    const sockPaid = fake.created[fake.created.length - 1];
    assert.equal(sockPaid.number, botPaid);
    jbMainSent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:mingguan:${botPaid}` });
    assert.ok(/sedang|berjalan|Menyiapkan|IN_PROGRESS|Terlalu/.test(lastBody()) || lastBody().includes('❌'), 'permintaan ganda ditolak');
    sockPaid.emit('qr', 'qr-paid');
    await sleep(10);
    sockPaid.emit('open');
    await sleep(20);
    const recPaid = db.getJbInstance(botPaid);
    assert.equal(recPaid.status, 'PENDING', 'paket berbayar belum aktif sebelum bayar');
    const payMsg = jbMainSent.find((entry) => JSON.stringify(entry.content).includes(`jb:buy:mingguan:auto:${botPaid}`));
    assert.ok(payMsg, 'tombol bayar otomatis terkirim setelah tertaut');
    assert.ok(JSON.stringify(payMsg.content).includes(`jb:buy:mingguan:manual:${botPaid}`), 'tombol transfer manual terkirim');
    jbMainSent.length = 0;
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:mingguan:${botPaid}` });
    assert.ok(
      jbMainSent.some((entry) => JSON.stringify(entry.content).includes(`jb:buy:mingguan:auto:${botPaid}`)),
      'pilihan paket dikirim ulang saat bot tertaut menunggu pembayaran'
    );
    assert.ok(/menunggu pilihan paket/.test(lastBody()), 'pemberitahuan menunggu pilihan paket');
    await manager.closeAll();
    db.setJbInstance(botPaid, { status: 'STOPPED_OWNER' });
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('jadibot 18: panel admin (token via form/header, tanpa query, CSRF, rate limit, bukti, stop dengan alasan)', async () => {
  const http = await import('node:http');
  const { createJadibotAdminHandler } = await import('../src/services/jadibot/adminPanel.js');
  const { manager } = newJbManager();
  const adminToken = 'smoke-admin-token-123';
  const proofDir = 'data/smoke-jadibot/proofs-admin';
  const cfg = { ...config, jadibot: { ...config.jadibot, adminToken, proofDir, adminHost: '127.0.0.1' } };
  const handler = createJadibotAdminHandler({ manager, config: cfg, logger });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const request = (method, path, { headers = {}, body = null } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', reject);
      if (body !== null) req.write(body);
      req.end();
    });
  try {
    // Siapkan instance aktif dan order manual dengan bukti gambar.
    for (const record of db.listJbInstances()) {
      if (record.key !== '6287700000950') db.setJbInstance(record.key, { status: 'STOPPED_OWNER' });
    }
    db.setJbInstance('6287700000950', {
      ownerJid: '6287700000950@s.whatsapp.net',
      number: '6287700000950',
      status: 'ACTIVE',
      plan: 'mingguan',
      trialUsed: true,
      expiresAt: Date.now() + 5 * 86_400_000
    });
    const order = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: '6287700000960@s.whatsapp.net', number: '6287700000961', planId: 'mingguan', method: 'manual', api })).order;
    fs.mkdirSync(proofDir, { recursive: true });
    const proofFile = `${proofDir}/${order.id}.jpg`;
    fs.writeFileSync(proofFile, Buffer.from('admin-proof-bytes'));
    db.updateJbOrder(order.id, { bukti: 'image', proofType: 'image', proofPath: proofFile, proofAt: Date.now() });

    let res = await request('GET', '/');
    assert.equal(res.status, 200);
    assert.ok(res.body.toString().includes('Token admin'), 'tanpa sesi menampilkan form login');
    res = await request('GET', `/?token=${adminToken}`);
    assert.equal(res.status, 401, 'token di query string ditolak');
    res = await request('POST', '/login', { body: 'token=salah', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.equal(res.status, 401);
    res = await request('POST', '/login', { body: `token=${adminToken}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.equal(res.status, 303, 'login berhasil redirect');
    const cookie = String(res.headers['set-cookie'] || '').split(';')[0];
    assert.ok(cookie.startsWith('jadibot_admin='), 'cookie sesi HttpOnly diset');
    assert.ok(/HttpOnly/i.test(String(res.headers['set-cookie'])), 'cookie HttpOnly');

    res = await request('GET', '/', { headers: { Cookie: cookie } });
    const page = res.body.toString();
    assert.equal(res.status, 200);
    assert.ok(page.includes(order.id) && page.includes(`/proof?id=${order.id}`), 'panel menampilkan order dan bukti');
    const csrf = (page.match(/name="_csrf" value="([a-f0-9]+)"/) || [])[1];
    assert.ok(csrf, 'nonce CSRF ada di form');

    // Bukti hanya untuk pemegang sesi/token.
    res = await request('GET', `/proof?id=${order.id}`);
    assert.equal(res.status, 401, 'bukti tanpa token ditolak');
    res = await request('GET', `/proof?id=${order.id}`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.body.toString(), 'admin-proof-bytes');
    assert.equal(res.headers['content-type'], 'image/jpeg');
    const headerRes = await request('GET', `/proof?id=${order.id}`, { headers: { 'x-admin-token': adminToken } });
    assert.equal(headerRes.status, 200, 'header x-admin-token diterima');

    // CSRF wajib untuk aksi berbasis sesi.
    res = await request('POST', '/stop-all', { headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
    assert.equal(res.status, 403, 'aksi tanpa CSRF ditolak');
    res = await request('POST', '/stop-all', {
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `_csrf=${csrf}`
    });
    assert.equal(res.status, 303, 'aksi sukses redirect memuat ulang halaman');
    res = await request('GET', '/', { headers: { Cookie: cookie } });
    assert.ok(res.body.toString().includes('Stop semua:'), 'pesan hasil tampil di halaman');
    const stopped = db.getJbInstance('6287700000950');
    assert.equal(stopped.status, 'STOPPED_OWNER');
    assert.equal(stopped.stopReason, 'Stop semua dari panel admin');
    assert.ok(stopped.stoppedAt);

    // Rate limit percobaan auth gagal.
    let limited = false;
    for (let i = 0; i < 12; i += 1) {
      const attempt = await request('POST', '/login', { body: 'token=tebakan', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (attempt.status === 429) {
        limited = true;
        break;
      }
    }
    assert.equal(limited, true, 'percobaan login gagal dibatasi');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await manager.closeAll();
  }
});

await test('jadibot 19: pembayaran otomatis masuk ke gateway bot utama, bukan kunci pembeli', async () => {
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  const realKey = config.sekalipay.apiKey;
  const realSecret = config.payment.webhook.secret;
  const bot = '6287700001101';
  const ownerJid = `${bot}@s.whatsapp.net`;
  try {
    config.sekalipay.apiKey = 'kunci-owner';
    // Kunci lama milik pembeli diabaikan.
    db.setJbInstance(bot, { ownerJid, number: bot, status: 'PENDING', gateway: { enabled: true, baseUrl: 'https://gw-pembeli.test/api', apiKeyCipher: 'x' } });
    const before = mock.requests.length;
    const created = await jbPayment.createJbOrder({ ownerJid, number: bot, planId: 'mingguan', method: 'auto', api: null });
    assert.equal(created.ok, true, created.error || '');
    assert.equal(mock.requests.slice(before).find((item) => item.method === 'POST' && item.path === '/v1/balance').apiKey, api.apiKey);
    mock.topups.get(created.order.payment_ref).data.status = 'paid';
    await jbPayment.pollPendingJbOrders({ api, manager });
    assert.equal(db.getJbOrder(created.order.id).status, 'PAID');
    assert.equal(db.getJbInstance(bot).status, 'ACTIVE');

    // Tagihan lama di gateway pembeli tidak pernah mengaktifkan paket.
    const old = db.addJbOrder({ id: 'JB-LAMA', type: 'bot', ownerJid, number: bot, paket: 'bulanan', harga: 1000, days: 30, method: 'auto', payment_ref: created.order.payment_ref, gatewayVia: 'instance' });
    await jbPayment.pollPendingJbOrders({ api, manager });
    config.payment.webhook.secret = 'rahasia-owner';
    const payload = JSON.stringify({ id: 'evt-lama', data: { ref_id: 'JB-LAMA', status: 'paid', price: 1000 } });
    const sign = (secret) => crypto.createHmac('sha256', secret).update(payload).digest('hex');
    assert.equal((await handleWebhook({ payload, signature: sign('rahasia-pembeli'), api })).error, 'INVALID_SIGNATURE');
    assert.equal((await handleWebhook({ payload, signature: sign('rahasia-owner'), api })).ok, false);
    assert.equal(db.getJbOrder(old.id).status, 'PENDING');

    // Chat mengirim gambar QRIS asli dari gateway.
    const ctx = makeCtx(ownerJid);
    sent.length = 0;
    await jbPlugin.onButton?.(ctx, { id: `jb:buy:mingguan:auto:${bot}` });
    if (!sent.length) await jbPlugin.onMessage({ ...ctx, message: { message: { buttonsResponseMessage: { selectedButtonId: `jb:buy:mingguan:auto:${bot}` } } } }, { text: '' });
    assert.ok(JSON.stringify(sent).includes('https://pay.test/qr/1.png'), 'gambar QRIS dikirim apa adanya');

    config.sekalipay.apiKey = '';
    const none = await jbPayment.createJbOrder({ ownerJid, number: bot, planId: 'mingguan', method: 'auto', api });
    assert.match(none.error, /transfer manual/);
    sent.length = 0;
    await jbPlugin.onButton?.(ctx, { id: 'jb:plan:mingguan' });
    assert.ok(!JSON.stringify(sent).includes('Bayar Otomatis'), 'tombol otomatis disembunyikan tanpa gateway');
  } finally {
    config.sekalipay.apiKey = realKey;
    config.payment.webhook.secret = realSecret;
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
    await manager.closeAll();
  }
});

await test('jadibot 20: harga paket dari panel berlaku juga di chat jadibot', async () => {
  const { runInScope } = await import('../src/services/scope.js');
  const before = db.getSetting('jadibot.prices');
  db.setSetting('jadibot.prices', { mingguan: 17777 });
  try {
    assert.equal(runInScope({ key: '6287700001101' }, () => jbPayment.findJbPlan('mingguan').harga), 17777);
  } finally {
    db.setSetting('jadibot.prices', before);
  }
});

await test('jadibot 25: nomor bot milik akun lain ditolak untuk pairing, QR, aktivasi, dan order', async () => {
  const { manager } = newJbManager();
  const owner = '6287700000800';
  const other = '6287700000809';
  const bot = '6287700000801';
  const ownerJid = `${owner}@s.whatsapp.net`;
  const otherJid = `${other}@s.whatsapp.net`;
  db.setJbInstance(bot, {
    ownerJid,
    ownerNumber: owner,
    number: bot,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: Date.now() + 10 * 86_400_000
  });
  const expiresBefore = db.getJbInstance(bot).expiresAt;
  try {
    const pairing = await manager.startPairing({ userJid: otherJid, number: bot });
    assert.equal(pairing.ok, false, 'pairing oleh akun lain ditolak');
    assert.match(pairing.error, /milik akun lain/);
    const qr = await manager.startQr({ userJid: otherJid, number: bot });
    assert.equal(qr.ok, false, 'QR oleh akun lain ditolak');
    assert.match(qr.error, /milik akun lain/);
    const activated = await manager.activate({ ownerJid: otherJid, number: bot, days: 7, plan: 'bulanan' });
    assert.equal(activated.ok, false, 'aktivasi oleh akun lain ditolak');
    assert.match(activated.error, /milik akun lain/);
    const record = db.getJbInstance(bot);
    assert.equal(record.ownerJid, ownerJid, 'pemilik tidak berpindah');
    assert.equal(record.expiresAt, expiresBefore, 'masa aktif tidak berubah');
    const order = await jbPayment.createJbOrder({ type: 'bot', ownerJid: otherJid, number: bot, planId: 'mingguan', method: 'manual', api });
    assert.equal(order.ok, false, 'order oleh akun lain ditolak');
    assert.match(order.error, /milik akun lain/);
    assert.ok(
      !db.listJbOrders().some((item) => item.ownerJid === otherJid && item.number === bot),
      'tidak ada order milik akun lain'
    );
    const own = await jbPayment.createJbOrder({ type: 'bot', ownerJid, number: bot, planId: 'mingguan', method: 'manual', api });
    assert.equal(own.ok, true, own.error || 'pemilik tetap bisa order');
  } finally {
    await manager.closeAll();
  }
});

await test('jadibot 26: sessionStore menolak nomor kosong', () => {
  assert.equal(jbStorePersist.ensureSessionDir(''), null, 'tidak membuat folder untuk nomor kosong');
  assert.equal(jbStorePersist.deleteSession(''), false, 'tidak menghapus sesi untuk nomor kosong');
  assert.equal(jbStorePersist.restore(''), false, 'tidak memulihkan sesi untuk nomor kosong');
});

await test('jadibot 27: setgambar menolak file yang bukan gambar', async () => {
  const bot = '6287700000820';
  const now = Date.now();
  db.setJbInstance(bot, {
    ownerJid: `${bot}@s.whatsapp.net`,
    ownerNumber: bot,
    number: bot,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    expiresAt: now + 30 * 86_400_000,
    storeActive: true,
    storeExpiresAt: now + 30 * 86_400_000
  });
  const added = jbStore.addProduct(bot, { nama: 'Kaos', harga: 50000, stok: 5, kategori: 'Baju' });
  assert.equal(added.ok, true, added.error || '');
  const replies = [];
  let downloaded = false;
  handleInstanceCommand({
    record: db.getJbInstance(bot),
    message: {
      key: { remoteJid: `${bot}@s.whatsapp.net`, fromMe: true },
      message: { imageMessage: { mimetype: 'application/pdf', fileLength: 1024, caption: `!setgambar ${added.product.id}` } }
    },
    reply: (payload) => replies.push(typeof payload === 'string' ? payload : payload.text || payload.caption || ''),
    downloadMedia: async () => {
      downloaded = true;
      return Buffer.from('bukan-gambar');
    }
  });
  assert.ok(replies.some((text) => /harus berupa gambar/.test(text)), 'mimetype bukan image/ ditolak');
  assert.equal(downloaded, false, 'file bukan gambar tidak diunduh');
  assert.ok(!jbStore.getProduct(bot, added.product.id).gambar, 'gambar produk tidak berubah');
});

await test('jadibot 28: sesi bukti manual dilepas saat order tidak lagi PENDING', async () => {
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const buyer = '6287700000810@s.whatsapp.net';
    const botNumber = '6287700000811';
    const ctx = makeCtx(buyer);
    sent.length = 0;
    await jbPlugin.onButton(ctx, { id: 'jb:buy:mingguan:manual' });
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botNumber, message: ctx.message });
    const order = db.listJbOrders().find((item) => item.ownerJid === buyer && item.number === botNumber);
    assert.ok(order, 'order manual dibuat');
    db.updateJbOrder(order.id, { status: 'PAID' });
    const proofCtx = makeCtx(buyer);
    proofCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-stale', fromMe: false },
      message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 2048, caption: '' } }
    };
    proofCtx.downloadMediaMessage = async () => Buffer.from('x');
    sent.length = 0;
    const handled = await jbPlugin.onMessage(proofCtx, { text: '', message: proofCtx.message });
    assert.equal(handled, false, 'media untuk order non-PENDING tidak ditelan');
    assert.equal(sent.length, 0, 'tidak ada bukti yang dikirim');
  } finally {
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
    await manager.closeAll();
  }
});

await test('jadibot 29: keamanan panel admin (cookie rusak, trust proxy, cookie Secure) dan batas body webhook', async () => {
  const http = await import('node:http');
  const { createJadibotAdminHandler } = await import('../src/services/jadibot/adminPanel.js');
  const gatewayMod = await import('../src/services/paymentGateway.js');
  const { manager } = newJbManager();
  const adminToken = 'smoke-admin-token-29';
  const cfg = {
    ...config,
    jadibot: { ...config.jadibot, adminToken, adminTrustProxy: true, proofDir: 'data/smoke-jadibot/proofs-29', adminHost: '127.0.0.1' }
  };
  const handler = createJadibotAdminHandler({ manager, config: cfg, logger });
  try {
    // Cookie rusak tidak boleh melempar error (sebelumnya URIError mematikan proses).
    const res = {
      status: 0,
      headers: {},
      body: '',
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers || {};
      },
      end(body) {
        this.body = String(body || '');
      }
    };
    await handler(
      { url: '/', method: 'GET', headers: { cookie: 'jadibot_admin=%E0%A4%A' }, socket: { remoteAddress: '10.9.9.1' } },
      res
    );
    assert.equal(res.status, 200, 'cookie rusak ditangani sebagai tanpa sesi');
    assert.ok(/Token admin/.test(res.body), 'halaman login tetap tampil');

    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const request = (method, path, { headers = {}, body = null } = {}) =>
      new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (response) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
        });
        req.on('error', reject);
        if (body !== null) req.write(body);
        req.end();
      });
    try {
      const malformed = await request('GET', '/', { headers: { Cookie: 'jadibot_admin=%E0%A4%A' } });
      assert.equal(malformed.status, 200, 'request dengan cookie rusak tetap dilayani');
      const alive = await request('GET', '/', { headers: { Cookie: 'jadibot_admin=%E0%A4%A' } });
      assert.equal(alive.status, 200, 'server tetap hidup setelah cookie rusak');

      // Rate limit per IP klien dari X-Forwarded-For saat trust proxy aktif.
      const formHeaders = { 'Content-Type': 'application/x-www-form-urlencoded' };
      for (let i = 0; i < 10; i += 1) {
        const fail = await request('POST', '/login', {
          headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.1' },
          body: 'token=salah'
        });
        assert.equal(fail.status, 401, 'token salah ditolak');
      }
      const blocked = await request('POST', '/login', {
        headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.1' },
        body: 'token=salah'
      });
      assert.equal(blocked.status, 429, 'IP penyerang dibatasi');
      const otherIp = await request('POST', '/login', {
        headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.2' },
        body: 'token=salah'
      });
      assert.equal(otherIp.status, 401, 'IP klien lain tidak ikut terkunci');

      // Cookie Secure saat request lewat HTTPS (reverse proxy).
      const secured = await request('POST', '/login', {
        headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.3', 'x-forwarded-proto': 'https' },
        body: `token=${adminToken}`
      });
      assert.equal(secured.status, 303, 'login berhasil');
      assert.ok(/;\s*Secure/i.test(String(secured.headers['set-cookie'] || '')), 'cookie memakai flag Secure saat HTTPS');
      const plain = await request('POST', '/login', {
        headers: { ...formHeaders, 'x-forwarded-for': '10.0.0.4' },
        body: `token=${adminToken}`
      });
      assert.equal(plain.status, 303);
      assert.ok(!/;\s*Secure/i.test(String(plain.headers['set-cookie'] || '')), 'cookie tanpa Secure saat HTTP biasa');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    // Body webhook dibatasi ukurannya sebelum dibaca seluruhnya.
    assert.equal(typeof gatewayMod.readBodyLimited, 'function', 'helper body terbatas tersedia');
    const bigReq = {
      async *[Symbol.asyncIterator]() {
        yield Buffer.alloc(2048);
        yield Buffer.alloc(2048);
      }
    };
    let tooLarge = null;
    try {
      await gatewayMod.readBodyLimited(bigReq, 1024);
    } catch (error) {
      tooLarge = error;
    }
    assert.equal(tooLarge?.code, 'BODY_TOO_LARGE', 'body melebihi batas ditolak');
    const smallReq = {
      async *[Symbol.asyncIterator]() {
        yield Buffer.from('halo');
      }
    };
    assert.equal(await gatewayMod.readBodyLimited(smallReq, 1024), 'halo', 'body kecil dikembalikan');
  } finally {
    await manager.closeAll();
  }
});

await test('review 30: DB korup disalin lalu startup dihentikan tanpa menimpa file', async () => {
  const { spawnSync } = await import('node:child_process');
  const os = await import('node:os');
  const pathMod = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const dir = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'db-corrupt-'));
  const dbFile = pathMod.join(dir, 'db.json');
  fs.writeFileSync(dbFile, '{"users": {"a":');
  const dbUrl = pathToFileURL(pathMod.resolve('src/db.js')).href;
  const script = `import(${JSON.stringify(dbUrl)}).then(() => process.exit(0)).catch((e) => { console.error('CODE=' + e.code); process.exit(7); })`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_FILE: dbFile, LOG_LEVEL: 'silent' },
    encoding: 'utf8'
  });
  assert.equal(result.status, 7, 'startup dihentikan saat DB rusak');
  assert.match(result.stderr, /DATABASE_CORRUPT/);
  assert.equal(fs.readFileSync(dbFile, 'utf8'), '{"users": {"a":', 'file asli tidak ditimpa');
  const copies = fs.readdirSync(dir).filter((name) => name.startsWith('db.json.corrupt-'));
  assert.equal(copies.length, 1, 'salinan file rusak dibuat');
  assert.equal(fs.readFileSync(pathMod.join(dir, copies[0]), 'utf8'), '{"users": {"a":');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test('review 31: lock proses menolak instance kedua dan membersihkan lock basi', async () => {
  const os = await import('node:os');
  const pathMod = await import('node:path');
  const dir = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'bot-lock-'));
  const lockPath = pathMod.join(dir, 'bot.lock');
  try {
    const lock = dbModule.acquireProcessLock({ lockPath, pid: process.pid });
    let blocked = null;
    try {
      dbModule.acquireProcessLock({ lockPath, pid: 1 });
    } catch (error) {
      blocked = error;
    }
    assert.equal(blocked?.code, 'BOT_ALREADY_RUNNING', 'proses lain yang hidup ditolak');
    lock.release();
    assert.equal(fs.existsSync(lockPath), false, 'lock dilepas');
    fs.writeFileSync(lockPath, '999999999');
    const fresh = dbModule.acquireProcessLock({ lockPath, pid: process.pid });
    assert.equal(fs.readFileSync(lockPath, 'utf8'), String(process.pid), 'lock basi diganti');
    fresh.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test('review 32: status pembayaran penting ditulis sinkron dan touchUser tidak menulis DB tiap pesan', async () => {
  const ref = 'TP-FLUSH-REVIEW32';
  db.addTopup({ refId: ref, jid: 'flush32@s.whatsapp.net', amount: 1000, price: 1000, status: 'pending' });
  db.updateTopup(ref, { status: 'paid', lastStatus: 'paid', terminal: true });
  const raw = JSON.parse(fs.readFileSync(backupLib.dbFilePath(), 'utf8'));
  assert.equal(raw.topups[ref].status, 'paid', 'status paid langsung tertulis tanpa menunggu debounce');

  const jid = 'touch-review32@s.whatsapp.net';
  db.touchUser(jid);
  dbModule.flushDatabase();
  await new Promise((resolve) => setTimeout(resolve, 5));
  const before = JSON.parse(fs.readFileSync(backupLib.dbFilePath(), 'utf8')).users[jid].lastSeenAt;
  db.touchUser(jid);
  const afterInMemory = db.getUser(jid).lastSeenAt;
  const afterFile = JSON.parse(fs.readFileSync(backupLib.dbFilePath(), 'utf8')).users[jid].lastSeenAt;
  assert.ok(afterInMemory >= before);
  assert.equal(afterFile, before, 'pesan berikutnya tidak menulis ulang DB hanya untuk lastSeen');
});

await test('review 33: nominal topup tidak valid ditolak, ref acak memakai crypto, carts membawa variant_id', async () => {
  const { makeRefId } = await import('../src/helpers.js');
  assert.match(makeRefId('WA'), /^WA-\d{8}-\d{6}-[0-9A-F]{6}$/);
  const client = new SekaliPayClient({ apiKey: 'test_key_smoke', baseUrl: config.sekalipay.baseUrl });
  let invalid = null;
  try {
    await client.topupBalance({ refId: 'TP-BAD-33', code: 'QRIS', amount: 'bukan-angka' });
  } catch (error) {
    invalid = error;
  }
  assert.equal(invalid?.code, 'INVALID_AMOUNT', 'nominal non-finite ditolak sebelum request');
  const start = mock.requests.length;
  await client.createOrder({ itemId: 1001, variantId: 1001, quantity: 1, refId: 'WA-REVIEW33-VAR' });
  const req = mock.requests.slice(start).find((entry) => entry.path === '/v1/trx');
  assert.equal(req.body.carts[0].item_id, 1001);
  assert.equal(req.body.carts[0].variant_id, 1001, 'cart mengirim variant_id');
});

await test('review 34: hasil validasi ID disimpan per item, bukan per JID', async () => {
  const validationPlugin = (await import('../src/plugins/validation.js')).default;
  const vctx = makeCtx('628900000034@s.whatsapp.net');
  const originalValidate = vctx.api.validateAccount;
  vctx.api.validateAccount = async () => ({ data: { display_name: 'Budi' } });
  try {
    sent.length = 0;
    await validationPlugin.onButton(vctx, { id: 'validate:3342' });
    assert.ok(getSession(`validate:${vctx.jid}`), 'sesi input validasi dibuat');
    await validationPlugin.onMessage(vctx, { text: '12345' });
    await validationPlugin.onMessage(vctx, { text: '6789' });
  } finally {
    vctx.api.validateAccount = originalValidate;
  }
  assert.ok(getSession(`validated:${vctx.jid}:3342`), 'hasil disimpan dengan kunci item');
  assert.equal(getSession(`validated:${vctx.jid}`), null, 'tidak memakai kunci lama per JID');
});

await test('review 35: owner bisa rekonsiliasi dana, catat kredit manual, dan refund manual', async () => {
  const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
  const ref = 'TP-REVIEW35';
  db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user35@s.whatsapp.net',
    status: 'paid_order_failed',
    paidCredit: 12000,
    orderPrice: 12000,
    mode: 'customer_topup'
  });
  sent.length = 0;
  await plugins.ownerTools.onMessage(ownerCtx, { text: '!rekonsiliasi', message: ownerCtx.message });
  assert.match(lastBody(), /Rekonsiliasi dana/);
  assert.match(lastBody(), /TP-REVIEW35/);
  assert.match(lastBody(), /12\.000/);
  await plugins.ownerTools.onMessage(ownerCtx, { text: '!kredit 628900000030 5000 ganti rugi', message: ownerCtx.message });
  assert.match(lastBody(), /Kredit manual dicatat/);
  await plugins.ownerTools.onMessage(ownerCtx, { text: '!refund TP-REVIEW35 sudah ditransfer', message: ownerCtx.message });
  assert.match(lastBody(), /Refund manual dicatat/);
  assert.equal(db.getPendingPurchase(ref).status, 'refunded_manual');
  const mutations = db.listCreditMutations();
  assert.ok(mutations.some((item) => item.type === 'credit' && item.amount === 5000));
  assert.ok(mutations.some((item) => item.type === 'refund' && item.refId === ref));
});

await test('review 36: approval manual merekam nominal, metode, dan bukti untuk audit', async () => {
  const manualService = await import('../src/services/manualOrderService.js');
  const prev = config.payment.manual.deductAfterApproval;
  config.payment.manual.deductAfterApproval = false;
  try {
    const ref = 'MO-REVIEW36';
    db.addManualOrder({
      refId: ref,
      jid: 'user36@s.whatsapp.net',
      status: 'waiting_approval',
      approvalStatus: 'pending',
      itemName: 'Produk',
      total: 15000,
      quantity: 1,
      orderSnapshot: {},
      proofCaption: 'transfer 15rb'
    });
    const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
    sent.length = 0;
    await manualService.approveManualOrder(ownerCtx, ref);
    const record = db.getManualOrder(ref);
    assert.equal(record.status, 'approved');
    assert.equal(record.paidAmount, 15000);
    assert.equal(record.paymentMethod, 'manual');
    assert.equal(record.proofCaption, 'transfer 15rb');
  } finally {
    config.payment.manual.deductAfterApproval = prev;
  }
});

await test('review 37: selisih nominal gateway dengan tagihan dicatat dan diberi tahu owner', async () => {
  const { handlePaid } = await import('../src/services/paymentService.js');
  const ref = 'TP-MISMATCH-REVIEW37';
  const record = db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user37@s.whatsapp.net',
    status: 'pending',
    need: 20000,
    orderPrice: 20000,
    mode: 'customer_topup',
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 20000 }, quantity: 1 }
  });
  sent.length = 0;
  await handlePaid(record, { price: 11000, amount: 11500 }, { api, sock, logger });
  const updated = db.getPendingPurchase(ref);
  assert.equal(updated?.priceMismatch, -9000, 'selisih dicatat di record');
  assert.ok(sent.some((entry) => /Nominal gateway/.test(payloadText(entry))), 'owner diberi tahu selisih nominal');
});

await test('review 38: cek harga final aman untuk open denom (pakai provider_qty, tidak dobel qty)', async () => {
  const { selectChannelForOrder } = await import('../src/services/paymentService.js');
  const catalog = normalizeCatalog(catalogPayload);
  const row = catalog.find((item) => String(item.id) === '3342');
  assert.ok(row?.providerMeta?.openDenom, 'row open denom dikenali');
  const detailCalls = [];
  const topupCalls = [];
  const texts = [];
  const fakeApi = {
    async channels() {
      return {
        data: [
          { service: 'QRIS_CUSTOM', name: 'QRIS Custom', type: 'qris', minimum: 10000, maximum: 5000000, fee_flat: 0, fee_percentage: 0.7, status: 'on' }
        ]
      };
    },
    async itemDetail(id, opts) {
      detailCalls.push({ id, opts });
      return { data: { id, price: 6000 } };
    },
    async topupBalance(body) {
      topupCalls.push(body);
      return {
        data: {
          ref_id: body.refId,
          amount: body.amount + 100,
          price: body.amount,
          status: 'pending',
          payment_link: 'https://pay.test/review38',
          qr_link: null,
          expired_at: new Date(Date.now() + 600000).toISOString()
        }
      };
    }
  };
  const ctx = {
    jid: 'review38@s.whatsapp.net',
    api: fakeApi,
    logger,
    sock: null,
    async sendText(text) {
      texts.push(String(text));
    },
    async sendButtons(payload) {
      texts.push(String(payload.body || payload.title || ''));
    },
    async sendList(payload) {
      texts.push(String(payload.body || payload.title || ''));
    },
    async sendImage() {}
  };
  const order = {
    row,
    quantity: 1,
    fields: { provider_qty: 10000 },
    providerQty: 10000,
    price: 6000,
    orderPrice: 16000,
    topupCredit: 0,
    paymentFlow: 'customer_topup',
    autoStrategy: 'customer_topup'
  };
  const ok = await selectChannelForOrder(ctx, order, 'QRIS_CUSTOM');
  assert.equal(ok, true, 'tagihan tetap dibuat');
  assert.equal(detailCalls[0].id, 3342, 'cek detail memakai id item');
  assert.equal(detailCalls[0].opts.quantity, 1, 'minta harga satuan');
  assert.equal(detailCalls[0].opts.providerQty, 10000, 'provider_qty dikirim ke itemDetail');
  assert.ok(!texts.some((text) => /berubah/.test(text)), 'harga open denom tidak dianggap berubah');
  assert.equal(topupCalls[0].amount, 16000, 'nominal tagihan sesuai harga dasar + nominal provider');
});

await test('review 39: cek harga final memakai id varian dan mengalikan qty sekali saja', async () => {
  const { selectChannelForOrder } = await import('../src/services/paymentService.js');
  const catalog = normalizeCatalog(catalogPayload);
  const row = catalog.find((item) => String(item.id) === '2002');
  assert.ok(row, 'row varian ditemukan');
  const detailCalls = [];
  const topupCalls = [];
  const texts = [];
  const fakeApi = {
    async channels() {
      return {
        data: [
          { service: 'QRIS_CUSTOM', name: 'QRIS Custom', type: 'qris', minimum: 10000, maximum: 5000000, fee_flat: 0, fee_percentage: 0.7, status: 'on' }
        ]
      };
    },
    async itemDetail(id, opts) {
      detailCalls.push({ id, opts });
      return { data: { id, price: 21000 } };
    },
    async topupBalance(body) {
      topupCalls.push(body);
      return { data: { ref_id: body.refId, amount: body.amount, price: body.amount, status: 'pending' } };
    }
  };
  const ctx = {
    jid: 'review39@s.whatsapp.net',
    api: fakeApi,
    logger,
    sock: null,
    async sendText(text) {
      texts.push(String(text));
    },
    async sendButtons(payload) {
      texts.push(String(payload.body || payload.title || ''));
    },
    async sendList(payload) {
      texts.push(String(payload.body || payload.title || ''));
    },
    async sendImage() {}
  };
  const order = {
    row: { ...row, price: 19000 },
    quantity: 2,
    fields: {},
    price: 19000,
    orderPrice: 19000,
    topupCredit: 0,
    paymentFlow: 'customer_topup',
    autoStrategy: 'customer_topup'
  };
  const { setSession } = await import('../src/state.js');
  setSession(orderKey('review39@s.whatsapp.net'), order);
  const ok = await selectChannelForOrder(ctx, order, 'QRIS_CUSTOM');
  assert.equal(ok, false, 'minta user pilih ulang setelah harga berubah');
  assert.equal(detailCalls[0].id, 2002, 'cek detail memakai id varian, bukan id produk');
  assert.equal(detailCalls[0].opts.quantity, 1, 'minta harga satuan');
  assert.ok(texts.some((text) => /berubah/.test(text) && /42\.000/.test(text)), 'total baru 2 x 21.000 = 42.000');
  assert.equal(topupCalls.length, 0, 'tidak ada tagihan dibuat saat harga berubah');
  const session = getSession(orderKey('review39@s.whatsapp.net'));
  assert.equal(session?.orderPrice, 42000, 'harga baru disimpan di sesi');
  assert.equal(session?.row?.price, 21000, 'harga satuan baru disimpan di row sesi');
});

await test('review 40: host webhook default 0.0.0.0 agar deployment langsung tetap jalan', async () => {
  assert.equal(config.payment.webhook.host, '0.0.0.0');
});

await test('review 41: identitas sesi di grup memakai jid pengirim, bukan jid grup', async () => {
  const { userJidOf } = await import('../src/helpers.js');
  const { ownershipAllowed } = await import('../src/transactions-service.js');
  const groupCtx = { jid: GROUP_JID, userJid: '628900000041@s.whatsapp.net' };
  assert.equal(userJidOf(groupCtx), '628900000041@s.whatsapp.net', 'grup memakai jid pengirim');
  assert.equal(userJidOf({ jid: '628900000042@s.whatsapp.net' }), '628900000042@s.whatsapp.net', 'privat tetap jid chat');
  assert.equal(
    ownershipAllowed(groupCtx, { jid: '628900000042@s.whatsapp.net' }),
    false,
    'anggota lain tidak boleh melihat transaksi'
  );
  assert.equal(ownershipAllowed(groupCtx, { jid: '628900000041@s.whatsapp.net' }), true, 'pemilik tetap boleh');
});

await test('review 42: updateOrder dengan status penting langsung ditulis ke file DB', async () => {
  const ref = 'WA-FLUSH-REVIEW41';
  db.addOrder({
    refId: ref,
    jid: 'user41@s.whatsapp.net',
    itemId: 1001,
    itemName: 'Produk',
    price: 1000,
    quantity: 1,
    status: 'pending',
    lastStatus: 'pending',
    terminal: false
  });
  db.updateOrder(ref, { status: 'completed', lastStatus: 'completed', terminal: true });
  const raw = JSON.parse(fs.readFileSync(backupLib.dbFilePath(), 'utf8'));
  assert.equal(raw.orders[ref].status, 'completed', 'status order penting ditulis sinkron tanpa debounce');
});

await test('review 43: refreshDetail minta harga satuan sehingga total qty > 1 tidak dobel', async () => {
  const { refreshDetail, estimateTotal } = await import('../src/order.js');
  const detailCalls = [];
  const fakeClient = {
    async itemDetail(id, opts) {
      detailCalls.push({ id, opts });
      return { data: { id, price: 20000, stock: 5, purchase_check: { purchasable: true } } };
    }
  };
  const order = {
    row: { id: 2001, productName: 'ML', variantName: '86 Diamonds', orderProcess: 'auto' },
    quantity: 3,
    fields: { target: '123456' },
    price: 1000
  };
  await refreshDetail(fakeClient, order);
  assert.equal(detailCalls[0].opts.quantity, 3, 'jumlah sebenarnya dikirim supaya batas pesanan ikut diperiksa');
  assert.equal(order.price, 20000, 'harga satuan diperbarui');
  assert.equal(estimateTotal(order.row, order), 60000, 'total = 20.000 x 3, bukan 2x lipat');
});

await test('review 44: pending purchase berstatus paid tetap dilanjutkan poller', async () => {
  const ref = 'TP-REVIEW43';
  db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user43@s.whatsapp.net',
    status: 'paid',
    paidAt: Date.now(),
    price: 20000,
    amount: 20000,
    need: 20000,
    orderPrice: 20000,
    topupCredit: 0,
    mode: 'customer_topup',
    expiresAt: Date.now() + 600000,
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 20000, orderProcess: 'auto' }, quantity: 1, fields: {} }
  });
  sent.length = 0;
  await pollPendingPayments({ force: true, api, sock });
  assert.equal(db.getPendingPurchase(ref), null, 'pending purchase selesai dan dihapus');
  const orders = db.listUserOrders('user43@s.whatsapp.net');
  assert.equal(orders.length, 1, 'order dibuat dari status paid yang tertunda');
});

await test('review 45: gagal kirim WhatsApp setelah order jadi tidak menandai paid_order_failed', async () => {
  const { handlePaid } = await import('../src/services/paymentService.js');
  const ref = 'TP-REVIEW44';
  const orderRef = 'WA-REVIEW44';
  const record = db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user44@s.whatsapp.net',
    status: 'pending',
    orderRefId: orderRef,
    price: 20000,
    amount: 20000,
    need: 20000,
    orderPrice: 20000,
    topupCredit: 0,
    mode: 'customer_topup',
    expiresAt: Date.now() + 600000,
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 20000, orderProcess: 'auto' }, quantity: 1, fields: {} }
  });
  const fakeApi = {
    async transaction() {
      throw Object.assign(new Error('NOT_FOUND'), { status: 404, code: 'HTTP_404' });
    },
    async createOrder() {
      return { data: { ref_id: orderRef, status: 'completed', amount: 20000, items: [] } };
    }
  };
  const failingSock = {
    async sendMessage() {
      throw new Error('WA down');
    }
  };
  await handlePaid(record, { price: 20000, amount: 20000 }, { api: fakeApi, sock: failingSock, logger });
  assert.equal(db.getPendingPurchase(ref), null, 'pending purchase selesai dan dihapus, bukan paid_order_failed');
  const order = db.getOrder(orderRef);
  assert.ok(order, 'order tersimpan');
  assert.equal(order.status, 'completed');
});

await test('review 46: notifier yang gagal kirim tidak menimpa status sehingga update dikirim ulang', async () => {
  const ref = 'WA-NOTIF-REVIEW45';
  const jid = 'notif45@s.whatsapp.net';
  db.addOrder({
    refId: ref,
    jid,
    itemId: 1001,
    itemName: 'Produk',
    price: 20000,
    quantity: 1,
    status: 'pending',
    lastStatus: 'pending',
    terminal: false
  });
  const fakeApi = {
    async transaction(requested) {
      if (requested !== ref) {
        throw Object.assign(new Error('NOT_FOUND'), { status: 404, code: 'HTTP_404' });
      }
      return { data: { ref_id: ref, status: 'completed', amount: 20000 } };
    }
  };
  let fail = true;
  const delivered = [];
  const fakeSock = {
    async sendMessage(to, content) {
      if (fail) throw new Error('WA down');
      delivered.push({ to, text: content.text });
    }
  };
  const notifier = createNotifier({ api: fakeApi, logger, getSock: () => fakeSock });
  await notifier.poll();
  const afterFail = db.getOrder(ref);
  assert.equal(afterFail.notifyAttempts, 1, 'percobaan gagal dicatat');
  assert.equal(afterFail.lastStatus, 'pending', 'lastStatus tidak ditimpa saat kirim gagal');
  assert.equal(afterFail.terminal, false, 'order belum dianggap selesai diberitahukan');

  fail = false;
  await notifier.poll();
  const afterRetry = db.getOrder(ref);
  assert.equal(afterRetry.terminal, true, 'polling berikutnya mengirim update');
  assert.equal(typeof afterRetry.notifiedAt, 'number');
  assert.equal(afterRetry.notifyAttempts, 0);
  assert.ok(delivered.some((item) => item.to === jid && /Update Pesanan/.test(item.text)));
});

await test('review 48: refund manual kedua untuk ref yang sama tidak mencatat mutasi dobel', async () => {
  const ownerCtx = makeCtx('6281234567890@s.whatsapp.net');
  const ref = 'TP-REVIEW47';
  db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user47@s.whatsapp.net',
    status: 'paid_order_failed',
    paidCredit: 7000,
    orderPrice: 7000,
    mode: 'customer_topup'
  });
  await plugins.ownerTools.onMessage(ownerCtx, { text: `!refund ${ref} transfer balik`, message: ownerCtx.message });
  assert.match(lastBody(), /Refund manual dicatat/);
  sent.length = 0;
  await plugins.ownerTools.onMessage(ownerCtx, { text: `!refund ${ref} transfer balik lagi`, message: ownerCtx.message });
  assert.match(lastBody(), /sudah dicatat/i);
  const mutations = db.listCreditMutations().filter((item) => item.type === 'refund' && item.refId === ref);
  assert.equal(mutations.length, 1, 'mutasi refund hanya tercatat sekali');
});

await test('review 49: cancelManualOrder hanya membatalkan order milik jid yang cocok', async () => {
  const manualService = await import('../src/services/manualOrderService.js');
  const ref = 'MO-REVIEW48';
  db.addManualOrder({
    refId: ref,
    jid: 'owner48@s.whatsapp.net',
    status: 'waiting_payment',
    approvalStatus: 'pending',
    itemName: 'Produk',
    total: 10000,
    quantity: 1,
    orderSnapshot: {}
  });
  await manualService.cancelManualOrder('other48@s.whatsapp.net', ref);
  assert.equal(db.getManualOrder(ref).status, 'waiting_payment', 'jid lain tidak bisa membatalkan');
  await manualService.cancelManualOrder('owner48@s.whatsapp.net', ref);
  assert.equal(db.getManualOrder(ref).status, 'canceled', 'jid pemilik membatalkan order');
});

await test('review 50: semua fitur tampil di list menu berhalaman, bukan hanya tombol', async () => {
  const ids = buildMenuItems({ owner: true }).map((item) => item.id);
  for (const key of ['ai', 'download', 'sticker', 'tools', 'game', 'fun', 'donate', 'jadibot', 'channel', 'jpm']) {
    assert.ok(ids.includes(`menu:features:${key}:0`), `row fitur ${key} ada di list`);
  }
  assert.ok(ids.includes('menu:grouphelp') && ids.includes('menu:ownerhelp') && ids.includes('admin:open'));
  const pages = menuPageCount({ owner: true });
  assert.ok(pages >= 2, 'menu utama dipaginasi');
  const allRows = [];
  for (let p = 0; p < pages; p += 1) {
    const rows = buildMenuSections({ owner: true, page: p }).flatMap((section) => section.rows);
    assert.ok(rows.length <= 10, `halaman ${p} maksimal 10 baris`);
    allRows.push(...rows);
  }
  assert.ok(allRows.some((row) => row.id === 'menu:page:1'), 'ada navigasi halaman berikutnya');
  assert.ok(allRows.some((row) => row.id === 'menu:page:0'), 'ada navigasi kembali ke halaman sebelumnya');
  // Sublist fitur berisi perintah dan punya halaman lanjutan.
  const tools = buildFeatureListSections('tools', { owner: true, page: 0 });
  const toolRows = tools.sections.flatMap((section) => section.rows);
  assert.ok(toolRows.some((row) => row.id === 'menu:cmd:calc'));
  assert.ok(tools.totalPages >= 2 && toolRows.some((row) => row.id === 'menu:features:tools:1'));
  const toolRows2 = buildFeatureListSections('tools', { owner: true, page: 1 }).sections.flatMap((section) => section.rows);
  assert.ok(toolRows2.some((row) => row.id === 'menu:cmd:todo'), 'perintah todo ada di halaman 2 sublist tools');
  assert.match(commandGuide('calc'), /!calc 12\*3/);
  // Tombol menu membuka sublist fitur lewat list interaktif.
  sent.length = 0;
  await press(makeCtx('6281234567890@s.whatsapp.net'), 'menu:features:tools:0');
  const subRows = lastRows();
  assert.ok(subRows.some((row) => row.id === 'menu:cmd:calc'), 'sublist tools terkirim sebagai list');
});

await test('review 51: menu jadibot mengikuti semua baris menu bot utama', async () => {
  const instance = await import('../src/services/jadibot/instanceHandler.js');
  const first = instance.instanceMenuSections({ owner: true, page: 0 });
  assert.ok(first.totalPages >= 2, 'menu instance berhalaman');
  const allRows = [];
  for (let p = 0; p < first.totalPages; p += 1) {
    const page = instance.instanceMenuSections({ owner: true, page: p });
    const rows = page.sections.flatMap((section) => section.rows);
    assert.ok(rows.length <= 10, `halaman ${p} instance maksimal 10 baris`);
    allRows.push(...rows);
  }
  const rowIds = allRows.map((row) => row.id);
  assert.ok(rowIds.includes('inst:store') && rowIds.includes('inst:stok') && !rowIds.includes('inst:key'));
  for (const id of buildMenuItems({ owner: false }).map((item) => item.id)) {
    assert.ok(rowIds.includes(id), `baris bot utama ${id} ikut di menu instance`);
  }
  for (const id of ['menu:balance', 'admin:open', 'menu:features:jpm:0']) assert.ok(!rowIds.includes(id), `${id} hanya untuk owner bot utama`);
  const rec = { number: '628111111111', key: '628111111111', status: 'TRIAL', expiresAt: Date.now() + 86_400_000, prefix: '!' };
  const text = instance.instanceMenuText(rec, Date.now(), {
    owner: true,
    pushName: 'Tes',
    senderNumber: '628222222222',
    page: 0,
    totalPages: first.totalPages
  });
  assert.match(text, /B O T  I N F O/);
  assert.match(text, /B O T  I N S T A N C E/);
  assert.match(text, /Halaman : 1\//);
  assert.doesNotMatch(text, /jadibotkey/);
  // Baris menu bot utama yang didukung langsung menjalankan aksi instance.
  const replies = [];
  handleInstanceCommand({
    record: rec,
    isOwnerDevice: true,
    message: {
      key: { remoteJid: '628222222222@s.whatsapp.net', fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'menu:help' }, title: 'Bantuan' } }
    },
    reply: (payload) => replies.push(typeof payload === 'string' ? payload : payload.caption || payload.text || '')
  });
  assert.ok(/Bantuan/.test(replies.join('\n')), 'baris Bantuan bot utama membuka bantuan instance');
  replies.length = 0;
  handleInstanceCommand({
    record: rec,
    isOwnerDevice: true,
    message: {
      key: { remoteJid: '628222222222@s.whatsapp.net', fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'inst:cmd:calc' }, title: 'calc' } }
    },
    reply: (payload) => replies.push(typeof payload === 'string' ? payload : payload.text || '')
  });
  assert.match(replies.join('\n'), /!calc 12\*3/);
  assert.match(replies.join('\n'), /bot utama/i);
});

await test('review 52: alur lengkap pembayaran manual jadibot bisa dikonfirmasi lalu nomor ditautkan', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const buyer = '6287700000991@s.whatsapp.net';
    const botNumber = '6287700000992';
    const ctx = makeCtx(buyer);
    sent.length = 0;
    await jbPlugin.onButton(ctx, { id: 'jb:buy:mingguan:manual' });
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botNumber, message: ctx.message });
    const order = db.listJbOrders().find((item) => item.ownerJid === buyer && item.number === botNumber);
    assert.ok(order && order.method === 'manual', 'order manual dibuat');
    assert.match(lastBody(), /belum tertaut/, 'info nomor belum tertaut tampil');

    const proofCtx = makeCtx(buyer);
    proofCtx.message = {
      key: { remoteJid: buyer, id: 'proof-jb-51', fromMe: false },
      message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 2048, caption: '' } }
    };
    proofCtx.downloadMediaMessage = async () => Buffer.from('proof-51');
    sent.length = 0;
    await jbPlugin.onMessage(proofCtx, { text: '', message: proofCtx.message });
    assert.ok(db.getJbOrder(order.id).proofPath, 'bukti tersimpan');
    assert.ok(
      sent.some((entry) => JSON.stringify(entry.payload || {}).includes(`jb:confirm:${order.id}`)),
      'owner dapat tombol konfirmasi manual'
    );
    assert.ok(
      sent.some((entry) => JSON.stringify(entry.payload || {}).includes(`jb:reject:${order.id}`)),
      'owner dapat tombol tolak manual'
    );

    // Owner menekan tombol Konfirmasi.
    const ownerCtx = makeCtx(`${config.owner.numbers[0]}@s.whatsapp.net`);
    sent.length = 0;
    await jbPlugin.onButton(ownerCtx, { id: `jb:confirm:${order.id}` });
    assert.match(lastBody(), /dikonfirmasi dan diaktifkan/);
    assert.equal(db.getJbOrder(order.id).status, 'PAID');
    const active = db.getJbInstance(botNumber);
    assert.equal(active.status, 'ACTIVE');
    const activeExpiry = active.expiresAt;

    // Nomor aktif tetapi belum tertaut: pairing langsung jalan tanpa pilih paket lagi.
    sent.length = 0;
    await jbPlugin.onButton(ctx, { id: 'jb:pairing' });
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: botNumber, message: ctx.message });
    assert.match(lastBody(), /sudah aktif/);
    assert.match(lastBody(), /Menyiapkan kode pairing/);
    const sock = fake.created[fake.created.length - 1];
    assert.equal(sock.number, botNumber, 'socket pairing dibuat untuk nomor bot');
    jbMainSent.length = 0;
    sock.emit('qr', 'qr-51');
    await sleep(10);
    sock.emit('open');
    await sleep(20);
    assert.equal(db.getJbInstance(botNumber).status, 'ACTIVE');
    assert.equal(db.getJbInstance(botNumber).expiresAt, activeExpiry, 'masa aktif tidak berubah');
    assert.ok(jbMainSent.some((entry) => /Bot jadibot aktif/.test(entry.content.text || '')), 'nomor tertaut dan bot aktif');

    // Nomor yang sudah aktif dan tertaut tidak bisa ditautkan ulang lewat paket baru.
    sent.length = 0;
    await jbPlugin.onMessage(ctx, { text: `!jadibot pairing ${botNumber}`, message: ctx.message });
    const rows = lastRows();
    assert.ok(rows.some((row) => row.id === `jb:go:pairing:mingguan:${botNumber}`), 'picker paket tampil');
    sent.length = 0;
    await jbPlugin.onList(ctx, { id: `jb:go:pairing:mingguan:${botNumber}` });
    assert.match(lastBody(), /masih aktif/, 'nomor tertaut ditolak pairing ulang');

    // Perintah teks !jadibotconfirm tetap berlaku.
    const secondOrder = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: buyer, number: '6287700000993', planId: 'mingguan', method: 'manual', api })).order;
    db.updateJbOrder(secondOrder.id, { bukti: 'image', proofType: 'image', proofPath: 'data/smoke-jadibot/proof-test-51.jpg', proofAt: Date.now() });
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: `!jadibotconfirm ${secondOrder.id}`, message: ownerCtx.message });
    assert.match(lastBody(), /dikonfirmasi dan diaktifkan/);
    assert.equal(db.getJbOrder(secondOrder.id).status, 'PAID');
    assert.equal(db.getJbInstance('6287700000993').status, 'ACTIVE');
  } finally {
    await manager.closeAll();
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('review 53: !jadibotconfirm bisa tanpa ID (balas bukti), tanpa prefix, dan gagal aktivasi mengembalikan PENDING', async () => {
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  try {
    const buyer = '6287700000994@s.whatsapp.net';
    const order = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: buyer, number: '6287700000994', planId: 'mingguan', method: 'manual', api })).order;
    db.updateJbOrder(order.id, { bukti: 'image', proofType: 'image', proofPath: 'data/smoke-jadibot/proof-test-53.jpg', proofAt: Date.now() });
    const ownerCtx = makeCtx(`${config.owner.numbers[0]}@s.whatsapp.net`);
    ownerCtx.message = {
      key: { remoteJid: ownerCtx.jid, id: 'confirm-reply-53', fromMe: false },
      message: {
        extendedTextMessage: {
          text: '!jadibotconfirm',
          contextInfo: { quotedMessage: { conversation: `Order: *${order.id}*\nNomor bot: 6287700000994` } }
        }
      }
    };
    sent.length = 0;
    await jbPlugin.onMessage(ownerCtx, { text: '!jadibotconfirm', message: ownerCtx.message });
    assert.match(lastBody(), /dikonfirmasi dan diaktifkan/);
    assert.equal(db.getJbOrder(order.id).status, 'PAID');

    // Aktivasi gagal: order dikembalikan ke PENDING agar bisa dikonfirmasi ulang.
    const order2 = (await jbPayment.createJbOrder({ type: 'bot', ownerJid: buyer, number: '6287700000995', planId: 'mingguan', method: 'manual', api })).order;
    db.updateJbOrder(order2.id, { bukti: 'image', proofType: 'image', proofPath: 'data/smoke-jadibot/proof-test-53b.jpg', proofAt: Date.now() });
    const failed = await jbPayment.confirmManualOrder(order2.id, {
      manager: { activate: async () => ({ ok: false, error: 'Nomor bot ini milik akun lain.' }) },
      by: 'test'
    });
    assert.equal(failed.ok, false);
    assert.equal(db.getJbOrder(order2.id).status, 'PENDING');

    // Tanpa prefix di chat pribadi dengan ID eksplisit juga diterima.
    const ownerPlain = makeCtx(`${config.owner.numbers[0]}@s.whatsapp.net`);
    sent.length = 0;
    await jbPlugin.onMessage(ownerPlain, { text: `jadibotconfirm ${order2.id.toLowerCase()}`, message: ownerPlain.message });
    assert.match(lastBody(), /dikonfirmasi dan diaktifkan/);
    assert.equal(db.getJbOrder(order2.id).status, 'PAID');
  } finally {
    await manager.closeAll();
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

Object.assign(config.jadibot, JB_ORIGINAL);

await test('review 54: plugin bot utama berjalan di bot instance dengan identitas dan data terpisah', async () => {
  const number = '6287700001801';
  const ownerJid = '6287700001802@s.whatsapp.net';
  db.setJbInstance(number, {
    ownerJid,
    ownerNumber: '6287700001802',
    number,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    storeActive: false,
    prefix: '#',
    expiresAt: Date.now() + 30 * 86_400_000
  });
  const sent = [];
  const sock = {
    user: { id: `${number}@s.whatsapp.net` },
    async sendMessage(jid, payload) {
      sent.push({ jid, payload });
      return { key: { id: `m-${sent.length}` } };
    }
  };
  const bodyText = () =>
    sent
      .map(({ payload }) => (typeof payload === 'string' ? payload : payload.text || payload.caption || JSON.stringify(payload)))
      .join('\n');
  const send = (text, jid = '6287700001802@s.whatsapp.net') =>
    handleInstanceCommand({
      record: db.getJbInstance(number),
      message: { key: { remoteJid: jid, fromMe: false }, pushName: 'Tes', message: { conversation: text } },
      reply: async (payload) => sock.sendMessage(jid, typeof payload === 'string' ? { text: payload } : payload),
      sock,
      logger,
      now: Date.now()
    });

  // Prefix instance dipakai plugin (bukan prefix bot utama).
  sent.length = 0;
  await send('#calc 2+3');
  assert.match(bodyText(), /2\+3.*\*5\*/, 'kalkulator jalan di instance dengan prefix instance');

  // Fitur tetap jalan walau add-on Store nonaktif.
  sent.length = 0;
  await send('#qrcode halo');
  assert.ok(sent.some(({ payload }) => payload.image), 'qrcode menghasilkan gambar di instance');

  // Data stateful (todo) ber-scope instance: tidak muncul di setelan bot utama.
  sent.length = 0;
  await send('#todo add beli galon');
  assert.match(bodyText(), /Tugas ditambahkan/);
  assert.equal(db.getSetting(`tools.todo.${ownerJid}`), null, 'todo instance tidak bocor ke bot utama');
  sent.length = 0;
  await send('#todo list');
  assert.match(bodyText(), /beli galon/);

  // Baris menu inst:cmd menjalankan perintah di instance.
  sent.length = 0;
  await handleInstanceCommand({
    record: db.getJbInstance(number),
    message: {
      key: { remoteJid: ownerJid, fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'inst:cmd:calc' }, title: 'calc' } }
    },
    reply: async (payload) => sock.sendMessage(ownerJid, typeof payload === 'string' ? { text: payload } : payload),
    sock,
    logger
  });
  assert.match(bodyText(), /#calc/, 'tombol submenu menjalankan perintah instance');

  // Perintah khusus bot utama (toko global) tidak pretend jalan: diarahkan ke bot utama.
  sent.length = 0;
  await send('#katalog');
  assert.match(bodyText(), /bot utama/i);

  // Helper config/state di luar scope tetap memakai nilai bot utama.
  assert.equal(db.getSetting('channel.current'), null);
});

await test('jadibot 25: pemilik jadibot tidak bisa memakai perintah khusus bot utama', async () => {
  const { IZIN_PEMILIK_JADIBOT } = await import('../src/services/jadibot/izinPemilik.js');
  const { getMigrasiPlugin, getMigrasiPlugins, loadMigrasiPlugins } = await import('../src/migrasi/loader.js');
  const { accessDenied } = await import('../src/plugins/migrasi.js');
  await loadMigrasiPlugins();
  const number = '6287700002511';
  const renter = '6287700002512';
  db.setJbInstance(number, { ownerJid: `${renter}@s.whatsapp.net`, ownerNumber: renter, number, status: 'TRIAL', plan: 'trial', trialUsed: true, storeActive: false, prefix: '!', expiresAt: Date.now() + 86_400_000 });
  const sent = [];
  const calls = [];
  const sock = {
    user: { id: `${number}@s.whatsapp.net` },
    sendMessage: async (jid, payload) => { sent.push(payload); return { key: { id: 'x' } }; },
    updateProfileName: async (name) => { calls.push(name); }
  };
  const send = async (text, from = renter) => {
    sent.length = 0;
    const jid = `${from}@s.whatsapp.net`;
    await handleInstanceCommand({
      record: db.getJbInstance(number), message: { key: { remoteJid: jid, fromMe: false, id: 'm' }, pushName: 'Penyewa', message: { conversation: text } },
      reply: async (payload) => sock.sendMessage(jid, typeof payload === 'string' ? { text: payload } : payload), sendList: async (payload) => sock.sendMessage(jid, { text: JSON.stringify(payload) }), sock, logger, now: Date.now()
    });
    return sent.map((payload) => payload.text || payload.caption || JSON.stringify(payload)).join('\n');
  };
  try {
    for (const text of ['!getfile package.json', '!getfile .env', '!exec 2+2', '!addfile src/x.js isi', '!gantifile src/x.js', '!delfile README.md', '!autorestart on', '!resetdb', '!bcpc halo', '!get https://contoh.test']) {
      const body = await send(text);
      assert.match(body, /khusus bot utama/, text);
      assert.ok(!body.includes('"dependencies"'), text);
    }
    assert.match(await send('!getfile package.json', config.owner.numbers[0]), /khusus/, 'owner utama juga tidak bisa lewat nomor penyewa');
    assert.match(await send('!setname Toko Budi'), /./);
    assert.deepEqual(calls, ['Toko Budi'], 'tetap owner untuk botnya sendiri');
    assert.match(await send('!setname Orang Lain', '6281200009999'), /khusus owner/);

    // Perintah owner baru otomatis tertutup sampai ditambahkan dengan sengaja, dan yang diizinkan tidak menyentuh server.
    const owners = getMigrasiPlugins().filter((plugin) => plugin.config.isOwner);
    for (const { config: meta } of owners) assert.equal(accessDenied({ ...meta, isGroup: false, isPrivate: false, isBotAdmin: false }, { isOwner: true, isInstance: true }) === null, IZIN_PEMILIK_JADIBOT.has(meta.name.toLowerCase()), meta.name);
    const manifest = JSON.parse(fs.readFileSync('src/migrasi/plugin-manifest.json', 'utf8')).plugins;
    for (const name of IZIN_PEMILIK_JADIBOT) {
      assert.ok(getMigrasiPlugin(name), `${name} ada`);
      const code = fs.readFileSync(`src/migrasi/${manifest.find((entry) => entry.name === name).file}`, 'utf8');
      assert.ok(!/node:fs|["']fs["']|fs\/promises|child_process|process\.(?:env|exit)|eval\(/.test(code), `${name} tidak menyentuh server`);
    }

    // Data pemain jadibot terpisah dari bot utama.
    const before = fs.existsSync('data/migrasi-store-main.json') ? fs.readFileSync('data/migrasi-store-main.json', 'utf8') : '';
    await send(`!addkoin 100 6281200009999`);
    assert.equal(fs.existsSync('data/migrasi-store-main.json') ? fs.readFileSync('data/migrasi-store-main.json', 'utf8') : '', before);

    const menu = `${await send('!menuowner')}\n${await send('!menu')}`;
    for (const hidden of ['⌘ maintenance', '⌘ backup', '⌘ getfile', '⌘ kredit', 'admin:open']) assert.ok(!menu.includes(hidden), `${hidden} tidak ditawarkan`);
    assert.ok((await send('!menuowner')).includes('⌘ setname') || (await send('!menuowner')).includes('⌘ '), 'menu owner miliknya tetap ada');
  } finally {
    db.removeJbInstance(number);
    fs.rmSync(`data/migrasi-store-${number}.json`, { force: true });
  }
});

await test('review 55: !jadibot bisa dipakai di bot instance, perintah owner bot utama tetap terkunci', async () => {
  const number = '6287700001811';
  const ownerJid = '6287700001812@s.whatsapp.net';
  db.setJbInstance(number, {
    ownerJid,
    ownerNumber: '6287700001812',
    number,
    status: 'ACTIVE',
    plan: 'bulanan',
    trialUsed: true,
    storeActive: false,
    prefix: '#',
    expiresAt: Date.now() + 30 * 86_400_000
  });
  const sent = [];
  const sock = {
    user: { id: `${number}@s.whatsapp.net` },
    async sendMessage(jid, payload) {
      sent.push({ jid, payload });
      return { key: { id: `m-${sent.length}` } };
    }
  };
  const bodyText = () =>
    sent
      .map(({ payload }) => (typeof payload === 'string' ? payload : payload.text || payload.caption || JSON.stringify(payload)))
      .join('\n');
  const send = (text, jid = ownerJid) =>
    handleInstanceCommand({
      record: db.getJbInstance(number),
      message: { key: { remoteJid: jid, fromMe: false }, pushName: 'Tes', message: { conversation: text } },
      reply: async (payload) => sock.sendMessage(jid, typeof payload === 'string' ? { text: payload } : payload),
      sock,
      logger,
      now: Date.now()
    });

  // !jadibot tidak lagi ditolak: plugin jadibot mengirim menu jadi bot di chat instance.
  sent.length = 0;
  await send('#jadibot');
  const menuText = bodyText();
  assert.match(menuText, /JADI BOT/, 'menu jadi bot terkirim di instance');
  assert.ok(menuText.includes('jb:pairing') && menuText.includes('jb:qr'), 'pilihan pairing dan QR ada');

  // Interaksi jb: dari chat instance diteruskan ke plugin jadibot.
  sent.length = 0;
  await handleInstanceCommand({
    record: db.getJbInstance(number),
    message: {
      key: { remoteJid: ownerJid, fromMe: false },
      message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'jb:bantuan' }, title: 'Bantuan' } }
    },
    reply: async (payload) => sock.sendMessage(ownerJid, typeof payload === 'string' ? { text: payload } : payload),
    sock,
    logger
  });
  assert.match(bodyText(), /Bantuan Jadi Bot/, 'interaksi jb: berjalan di instance');

  // Perintah owner bot utama tidak boleh dijalankan pemilik instance.
  sent.length = 0;
  await send('#listjadibot');
  assert.match(bodyText(), /khusus owner bot/i, 'pemilik instance tidak bisa melihat semua instance');
  sent.length = 0;
  await send('#stopjadibotall');
  assert.match(bodyText(), /khusus owner bot/i, 'pemilik instance tidak bisa menghentikan semua instance');

  // Owner bot utama tetap boleh.
  const mainOwner = `${config.owner.numbers[0]}@s.whatsapp.net`;
  sent.length = 0;
  await send('#listjadibot', mainOwner);
  const ownerText = bodyText();
  assert.doesNotMatch(ownerText, /khusus owner bot/i, 'owner bot utama tidak ditolak');
  assert.match(ownerText, /Daftar Jadibot|Belum ada instance/);
});

await test('review 56: perintah hasil migrasi penuh jalan dengan prefix dan data bot ini', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const { FEATURE_GROUPS } = await import('../src/plugins/menu.js');
  const { getMigrasiPlugins, getMigrasiFailures } = await import('../src/migrasi/loader.js');
  await migrasiPlugin.init();

  const replies = [];
  const sock = {
    async sendMessage(jid, payload) {
      replies.push(payload.text || '');
      return { key: { id: `m-${replies.length}` } };
    }
  };
  const makeCtx = (sender = '6281111111111@s.whatsapp.net') => ({
    sock,
    jid: '6282222222222@s.whatsapp.net',
    sender,
    userJid: sender,
    message: { key: { remoteJid: '6282222222222@s.whatsapp.net', fromMe: false }, pushName: 'Tes', message: { conversation: '' } },
    mentionedJids: [],
    isGroup: false,
    reply: async (text) => replies.push(String(text)),
    react: async () => null
  });
  const send = async (text, ctx = makeCtx()) => migrasiPlugin.onMessage(ctx, { text });

  assert.equal(await send(`${config.bot.prefix}cekbaik`), true, 'perintah cekbaik dikenali');
  assert.match(replies.at(-1), /kebaikan/i, 'cekbaik membalas hasil cek');

  assert.equal(await send(`${config.bot.prefix}rate wajahku`), true, 'perintah rate dikenali');
  assert.match(replies.at(-1), /Rating dari aku/i, 'rate membalas penilaian');

  assert.equal(await send(`${config.bot.prefix}baik`), true, 'alias cekbaik dikenali');
  assert.equal(await send('bukan perintah'), false, 'teks biasa tidak ditangani');

  // Perintah bot lama (cekjodoh) tetap milik plugin lama, bukan hasil migrasi.
  const migrasiNames = new Set(getMigrasiPlugins().map((plugin) => plugin.config.name));
  assert.equal(migrasiNames.has('cekjodoh'), false, 'cekjodoh tidak didaftarkan ganda');
  assert.ok(migrasiNames.has('cekbaik') && migrasiNames.has('rate'), 'perintah batch 1 tetap termuat');
  assert.ok(migrasiNames.size > 430, `perintah migrasi penuh termuat (${migrasiNames.size})`);
  assert.equal(getMigrasiFailures().length, 0, 'tidak ada plugin migrasi yang gagal dimuat');

  const menuCommands = new Set(FEATURE_GROUPS.flatMap((group) => group.commands.map((entry) => entry.cmd)));
  assert.ok([...migrasiNames].every((name) => menuCommands.has(name)), 'semua perintah migrasi tampil di menu');
  assert.equal(FEATURE_GROUPS.some((group) => group.key === 'migrasi'), false, 'baris menu utama tidak bertambah');
});

await test('review 57: menu dengan semua perintah migrasi tetap di batas WhatsApp', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const { buildMenuText, categoryMenuText, buildMenuSections } = await import('../src/plugins/menu.js');
  await migrasiPlugin.init();
  const menuBody = buildMenuText({ owner: true, isGroup: false, pushName: 'Tes', senderNumber: '628111' });
  const groupBody = categoryMenuText('group', { prefix: '.' });
  assert.ok(menuBody.length <= 1024, `kartu menu tidak terpotong batas list (${menuBody.length})`);
  // Batas pesan teks WhatsApp 65.536 karakter.
  for (const [label, body] of [['menu utama', menuBody], ['menu grup', groupBody], ['menu owner', categoryMenuText('owner')]]) {
    assert.ok(Buffer.byteLength(body, 'utf8') <= 65536, `${label} maksimal 65.536 byte`);
  }
  sent.length = 0;
  await sendList(sock, '6282222222222@s.whatsapp.net', {
    title: config.menu.title,
    body: menuBody,
    footer: 'footer',
    buttonText: 'Buka Menu',
    sections: buildMenuSections({ owner: true, page: 0 })
  });
  const interactive = sent.at(-1).payload.interactive;
  assert.ok(interactive.body.length <= 1024, 'body list maksimal 1024 karakter');
  assert.ok(interactive.header.title.length <= 60, 'judul list maksimal 60 karakter');
  assert.ok(String(interactive.footer).length <= 60, 'footer list maksimal 60 karakter');
  const rows = interactive.nativeFlow.buttons[0].sections.flatMap((section) => section.rows);
  assert.ok(rows.length <= 10, 'baris list maksimal 10');
  assert.ok(rows.every((row) => row.title.length <= 24 && (row.description || '').length <= 72));
});

await test('review 58: perwakilan handler dari beberapa kategori migrasi berjalan lewat bridge', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  await migrasiPlugin.init();
  const replies = [];
  const sock = {
    async sendMessage(jid, payload) {
      replies.push(payload.text || payload.caption || '');
      return { key: { id: `m-${replies.length}` } };
    }
  };
  const makeCtx = () => ({
    sock,
    jid: '6283333333333@s.whatsapp.net',
    sender: '6281111111112@s.whatsapp.net',
    userJid: '6281111111112@s.whatsapp.net',
    message: { key: { remoteJid: '6283333333333@s.whatsapp.net', fromMe: false }, pushName: 'Tes', message: { conversation: '' } },
    mentionedJids: [],
    isGroup: false,
    reply: async (text) => replies.push(String(text)),
    react: async () => null,
    isOwner: false
  });
  const send = async (text) => {
    replies.length = 0;
    const handled = await migrasiPlugin.onMessage(makeCtx(), { text: `${config.bot.prefix}${text}` });
    return { handled, text: replies.join('\n') };
  };

  const kalkulator = await send('kalkulatormbg 2+3');
  assert.equal(kalkulator.handled, true);
  assert.match(kalkulator.text, /KALKULATOR MBG/i, 'tools: kalkulatormbg membalas hitungan');

  const apakah = await send('apakah aku bisa kaya');
  assert.equal(apakah.handled, true);
  assert.match(apakah.text, /apakah aku bisa kaya\?/i, 'fun: apakah memakai teks pengguna');

  const tebakkata = await send('tebakkata');
  assert.equal(tebakkata.handled, true);
  assert.match(tebakkata.text, /TEBAK KATA/i, 'game: tebakkata memakai data lokal');

  const cekganteng = await send('cekganteng');
  assert.equal(cekganteng.handled, true);
  assert.match(cekganteng.text, /kegantengan/i, 'cek: cekganteng membalas skor');

  const asahotak = await send('asahotak');
  assert.equal(asahotak.handled, true);
  assert.match(asahotak.text, /ASAH OTAK/i, 'game: asahotak memulai soal');

  const ceksuhu = await send('ceksuhu');
  assert.equal(ceksuhu.handled, true);
  assert.match(ceksuhu.text, /CEK SUHU/i, 'tools: ceksuhu tanpa argumen menampilkan bantuan');

  const level = await send('level');
  assert.equal(level.handled, true);
  assert.match(level.text, /LEVEL INFO/i, 'user: level menampilkan profil');

  const toprole = await send('toprole');
  assert.equal(toprole.handled, true);
  assert.match(toprole.text, /TOP ROLE LEADERBOARD/i, 'rpg: toprole menampilkan papan peringkat');

  const unknown = await send('tidakadasamasekali');
  assert.equal(unknown.handled, false, 'perintah tak dikenal tidak ditangani');
});

await test('review 59: database plugin migrasi terpisah per scope jadibot', async () => {
  const { runInScope } = await import('../src/services/scope.js');
  const { getDatabase } = await import('../src/migrasi/compat/lib/database.js');
  const jid = '628999900001';
  const main = getDatabase();
  main.setUser(jid, { name: 'Main' });
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const scopeA = { key: `testA${stamp}` };
  const scopeB = { key: `testB${stamp}` };
  try {
    assert.equal(runInScope(scopeA, () => getDatabase().getUser(jid)), null, 'scope A tidak membaca user bot utama');
    const instA = runInScope(scopeA, () => {
      const scoped = getDatabase();
      scoped.setUser(jid, { name: 'Instance A' });
      return scoped;
    });
    assert.notEqual(instA, main, 'instance berbeda per scope');
    assert.equal(main.getUser(jid).name, 'Main', 'data bot utama tidak berubah');
    assert.equal(runInScope(scopeA, () => getDatabase().getUser(jid).name), 'Instance A', 'scope A membaca datanya sendiri');
    assert.equal(runInScope(scopeB, () => getDatabase().getUser(jid)), null, 'scope B tidak membaca data scope A');
    assert.equal(runInScope(scopeB, () => getDatabase()) !== instA, true, 'scope B memakai instance sendiri');
  } finally {
    main.deleteUser(jid);
    fs.rmSync(`data/migrasi-store-${scopeA.key}.json`, { force: true });
    fs.rmSync(`data/migrasi-store-${scopeB.key}.json`, { force: true });
  }
});

await test('review 60: penyewa jadibot bukan admin grup otomatis', async () => {
  const { runInstanceMessage } = await import('../src/services/jadibot/instancePipeline.js');
  const number = '6287700001901';
  const ownerJid = '6287700001902@s.whatsapp.net';
  const adminJid = '6287700001903@s.whatsapp.net';
  const groupJid = '6287700001904@g.us';
  const botJid = `${number}@s.whatsapp.net`;
  const participants = [
    { id: ownerJid, jid: ownerJid, admin: null },
    { id: adminJid, jid: adminJid, admin: 'admin' },
    { id: botJid, jid: botJid, admin: 'admin' }
  ];
  const sock = {
    user: { id: botJid },
    async groupMetadata() {
      return { subject: 'Grup Uji', participants };
    },
    async sendMessage() {
      return { key: { id: 'm1' } };
    }
  };
  const record = { key: number, number, ownerJid, prefix: '!' };
  const seen = [];
  const plugin = {
    name: 'probe',
    async onMessage(ctx) {
      seen.push({ isOwner: ctx.isOwner, isAdmin: ctx.isAdmin });
      return true;
    }
  };
  const msg = (sender) => ({
    key: { remoteJid: groupJid, participant: sender, fromMe: false },
    pushName: 'Uji',
    message: { conversation: 'tes' }
  });

  await runInstanceMessage({ record, message: msg(ownerJid), socket: sock, logger, plugins: [plugin] });
  await runInstanceMessage({ record, message: msg(adminJid), socket: sock, logger, plugins: [plugin] });
  assert.equal(seen[0].isOwner, true, 'penyewa tetap owner bot instance');
  assert.equal(seen[0].isAdmin, false, 'penyewa bukan admin grup jika bukan admin');
  assert.equal(seen[1].isAdmin, true, 'admin grup asli tetap dikenali');
});

await test('review 61: tombol cek status pembayaran menolak transaksi pengguna lain', async () => {
  const { default: paymentPlugin } = await import('../src/plugins/payment.js');
  const ref = 'TP-OWNERSHIP-REVIEW61';
  const victim = '628777700001@s.whatsapp.net';
  const attacker = '628777700002@s.whatsapp.net';
  db.addTopup({ refId: ref, jid: victim, status: 'pending', amount: 50000, price: 50000 });
  db.addPendingPurchase({ topupRefId: ref, jid: victim, status: 'pending', amount: 50000, price: 50000, need: 50000, orderPrice: 50000 });
  let apiCalled = false;
  const replies = [];
  const ctx = {
    sock: { sendMessage: async () => ({ key: { id: 'x' } }) },
    jid: attacker,
    userJid: attacker,
    message: { key: { remoteJid: attacker } },
    api: {
      async transaction() {
        apiCalled = true;
        return { data: { ref_id: ref, status: 'paid', price: 50000, amount: 50000, buyer: 'rahasia' } };
      }
    },
    logger,
    isOwner: false,
    async sendText(text) {
      replies.push(String(text));
    },
    async sendButtons(payload) {
      replies.push(JSON.stringify(payload));
    }
  };
  try {
    await paymentPlugin.onButton(ctx, { id: `payment:check:${ref}` });
    assert.equal(apiCalled, false, 'gateway tidak dipanggil untuk transaksi milik orang lain');
    assert.match(replies.join('\n'), /tidak ditemukan/i, 'pengguna lain mendapat pesan tidak ditemukan');
  } finally {
    db.deletePendingPurchase(ref);
  }
});

await test('review 62: approve manual ganda bersamaan hanya membuat satu order', async () => {
  const u = makeCtx('3838383@s.whatsapp.net');
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  sent.length = 0;
  await press(u, 'buy:1001');
  await press(u, 'pay:manual');
  const refId = getSession(`order:${u.jid}`).manualOrderId;
  const proof = {
    key: { id: 'proof-dup', remoteJid: u.jid, fromMe: false },
    message: { imageMessage: { caption: 'bukti', mimetype: 'image/jpeg' } }
  };
  await sendText({ ...u, message: proof }, 'bukti');
  const start = mock.requests.length;
  sent.length = 0;
  await Promise.all([press(owner, `admin:approve:${refId}`), press(owner, `admin:approve:${refId}`)]);
  const creates = mock.requests
    .slice(start)
    .filter((r) => r.method === 'POST' && r.path === '/v1/trx' && r.body?.ref_id === refId);
  assert.equal(creates.length, 1, 'order gateway hanya dibuat sekali');
  assert.equal(db.getManualOrder(refId).status, 'approved');
});

await test('review 64: penyimpanan plugin migrasi ditulis atomik dengan izin 0600', async () => {
  const { runInScope } = await import('../src/services/scope.js');
  const { default: migrasiStore } = await import('../src/migrasi/adapters/store.js');
  const scope = { key: `testMode${Date.now()}${Math.floor(Math.random() * 1000)}` };
  const file = `data/migrasi-store-${scope.key}.json`;
  try {
    runInScope(scope, () => migrasiStore.set('sample', { saldo: 12345 }));
    const stat = fs.statSync(file);
    assert.equal(stat.mode & 0o777, 0o600, 'file data plugin migrasi hanya bisa dibaca pemilik');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(parsed.sample, { saldo: 12345 });
    assert.equal(fs.existsSync(`${file}.tmp`), false, 'file sementara sudah di-rename');
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmSync(`${file}.tmp`, { force: true });
  }
});

await test('review 65: handlePaid bersamaan untuk tagihan yang sama hanya membuat satu order', async () => {
  const { handlePaid } = await import('../src/services/paymentService.js');
  const ref = 'TP-RACE-REVIEW65';
  const record = db.addPendingPurchase({
    topupRefId: ref,
    jid: 'user65@s.whatsapp.net',
    status: 'paid',
    mode: 'customer_topup',
    need: 45000,
    orderPrice: 45000,
    price: 45000,
    amount: 45000,
    topupCredit: 0,
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 45000, stock: 0 }, quantity: 1, fields: {}, price: 45000, orderPrice: 45000 }
  });
  db.addTopup({ refId: ref, jid: 'user65@s.whatsapp.net', status: 'paid', amount: 45000, price: 45000, terminal: true });
  const start = mock.requests.length;
  sent.length = 0;
  await Promise.all([
    handlePaid(record, { price: 45000, amount: 45000, status: 'paid' }, { api, sock, logger }),
    handlePaid(record, { price: 45000, amount: 45000, status: 'paid' }, { api, sock, logger })
  ]);
  const creates = mock.requests.slice(start).filter((r) => r.method === 'POST' && r.path === '/v1/trx');
  assert.equal(creates.length, 1, 'order gateway hanya dibuat sekali walau dipanggil bersamaan');
});

await test('review 66: toko jadibot tidak bisa membaca file di luar folder medianya', async () => {
  const number = '6287700002001';
  const ownerJid = '6287700002002@s.whatsapp.net';
  const secretFile = 'data/smoke-secret-review66.txt';
  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync(secretFile, 'RAHASIA-BOT-UTAMA');
  db.setJbInstance(number, {
    ownerJid,
    ownerNumber: '6287700002002',
    number,
    status: 'ACTIVE',
    storeActive: true,
    storeExpiresAt: Date.now() + 86_400_000,
    expiresAt: Date.now() + 86_400_000,
    prefix: '!'
  });
  const added = jbStore.addProduct(number, { nama: 'Bocor', harga: 1000, stok: 1, gambar: secretFile });
  const replies = [];
  const sock = {
    user: { id: `${number}@s.whatsapp.net` },
    async sendMessage(jid, payload) {
      replies.push(payload);
      return { key: { id: 'x' } };
    }
  };
  try {
    await handleInstanceCommand({
      record: db.getJbInstance(number),
      message: { key: { remoteJid: ownerJid, fromMe: false }, pushName: 'Tes', message: { conversation: '!store' } },
      reply: async (payload) => sock.sendMessage(ownerJid, typeof payload === 'string' ? { text: payload } : payload),
      sock,
      logger
    });
    const leaked = replies.some((payload) => payload?.image && Buffer.from(payload.image).toString('utf8').includes('RAHASIA'));
    assert.equal(leaked, false, 'file rahasia tidak boleh dikirim sebagai gambar produk');
    const storedGambar = added.product?.gambar || jbStore.getProduct(number, added.product.id)?.gambar || '';
    assert.equal(String(storedGambar).includes('smoke-secret-review66'), false, 'path di luar folder media ditolak');
  } finally {
    fs.rmSync(secretFile, { force: true });
  }
});

await test('review 67: loader migrasi menghormati ownerOnly dari plugin sumber', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const { getMigrasiPlugin } = await import('../src/migrasi/loader.js');
  await migrasiPlugin.init();
  const plugin = getMigrasiPlugin('addkoin');
  assert.ok(plugin, 'plugin addkoin termuat');
  assert.equal(plugin.config.isOwner, true, 'plugin sumber dengan ownerOnly wajib dianggap owner-only');
});

await test('review 68: sesi kedaluwarsa pada scope jadibot dihapus dari memori', async () => {
  const { runInScope } = await import('../src/services/scope.js');
  const { setSession, getSession, sessionCount } = await import('../src/state.js');
  const scope = { key: 'review68scope' };
  const before = sessionCount();
  runInScope(scope, () => {
    setSession('review68', { value: 1 }, -1);
    assert.equal(getSession('review68'), null, 'sesi kedaluwarsa mengembalikan null');
  });
  assert.equal(sessionCount(), before, 'entri sesi kedaluwarsa scope tidak tertinggal di memori');
});

await test('review 69: plugin upscale menolak URL lokal dan tidak mengambilnya (SSRF)', async () => {
  const { default: upscalePlugin } = await import('../src/migrasi/plugins/image/upscale.js');
  const originalFetch = globalThis.fetch;
  let fetched = null;
  globalThis.fetch = async (url) => {
    fetched = String(url);
    throw new Error('fetch dipanggil untuk URL lokal');
  };
  const replies = [];
  const m = {
    chat: 'review69@s.whatsapp.net',
    prefix: '.',
    text: '.upscale http://127.0.0.1:3000/proof',
    quoted: null,
    reply: async (text) => replies.push(String(text)),
    react: async () => null
  };
  try {
    await upscalePlugin.handler(m, { sock: { sendMessage: async () => ({}) }, config: { command: { prefix: '.' } } });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(fetched, null, 'URL loopback tidak boleh di-fetch');
  assert.ok(replies.some((text) => /tidak diizinkan|URL/i.test(text)), 'user mendapat pesan penolakan URL');
});

function makeMigrasiCtx(overrides = {}) {
  const replies = [];
  const sent = [];
  const jid = overrides.jid || '6283333333344@s.whatsapp.net';
  const ctx = {
    sock: {
      user: { id: '6280000000001@s.whatsapp.net' },
      async sendMessage(to, payload) {
        sent.push({ to, payload });
        return { key: { id: `mig-${sent.length}`, remoteJid: to } };
      }
    },
    jid,
    sender: '6281111111144@s.whatsapp.net',
    userJid: '6281111111144@s.whatsapp.net',
    message: { key: { remoteJid: jid, fromMe: false }, pushName: 'Tes', message: { conversation: '' } },
    mentionedJids: [],
    isGroup: false,
    isOwner: false,
    reply: async (text) => replies.push(String(text)),
    react: async () => null,
    ...overrides
  };
  return { ctx, sent, output: () => [...replies, ...sent.map(({ payload }) => payload.text || payload.caption || '')].join('\n') };
}

await test('review 70: syarat admin dan grup pada plugin migrasi ditegakkan', async () => {
  const { default: migrasiPlugin, accessDenied } = await import('../src/plugins/migrasi.js');
  const { getMigrasiPlugins } = await import('../src/migrasi/loader.js');
  await migrasiPlugin.init();
  const adminOnly = getMigrasiPlugins().find((plugin) => plugin.config.isAdmin && plugin.config.isGroup && !plugin.config.isOwner);
  assert.ok(adminOnly, 'ada plugin khusus admin');
  const member = makeMigrasiCtx({ jid: '12036300070@g.us', isGroup: true, isAdmin: false, botIsAdmin: true, groupMetadata: { subject: 'Tes', participants: [] } });
  assert.equal(await migrasiPlugin.onMessage(member.ctx, { text: `${config.bot.prefix}${adminOnly.config.name}` }), true);
  assert.match(member.output(), /khusus admin grup/i, 'anggota biasa ditolak');
  assert.equal(accessDenied({ isAdmin: true, isGroup: true }, { isGroup: true, isAdmin: true }), null, 'admin boleh');
  assert.match(accessDenied({ isGroup: true }, { isGroup: false }), /untuk grup/);
  assert.match(accessDenied({ isOwner: true }, { isOwner: false }), /owner/);
});

await test('review 71: jawaban percakapan diteruskan ke plugin yang punya sesi sendiri', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const chat = makeMigrasiCtx();
  assert.equal(await migrasiPlugin.onMessage(chat.ctx, { text: 'batal' }), false, 'tanpa sesi, chat biasa tidak ditangani');
  assert.equal(await migrasiPlugin.onMessage(chat.ctx, { text: `${config.bot.prefix}daftar` }), true);
  assert.equal(await migrasiPlugin.onMessage(chat.ctx, { text: 'batal' }), true, 'jawaban daftar ditangani');
  assert.match(chat.output(), /Pendaftaran dibatalkan/i);
  assert.equal(await migrasiPlugin.onMessage(chat.ctx, { text: 'batal' }), false, 'sesi sudah berakhir');
});

await test('review 72: sub-perintah 1v1 terdaftar dan plugin API key sudah tidak ada', async () => {
  const { getMigrasiPlugin } = await import('../src/migrasi/loader.js');
  for (const name of ['gas', 'gamau', 'room', 'hasilmenang', 'hasilkalah', 'resolusi', 'lb1v1', 'statff', 'cek1v1', 'batal1v1']) {
    assert.ok(getMigrasiPlugin(name), `${name} terdaftar`);
  }
  for (const name of ['play', 'tiktok', 'ai']) assert.ok(getMigrasiPlugin(name), `${name} punya pengganti tanpa API key`);
  for (const name of ['eventnotif', 'fcnew', 'forceclose', 'ipleak']) assert.equal(getMigrasiPlugin(name), null, `${name} dihapus`);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.c?js$/.test(entry.name) && /AIza[\w-]{20,}|[?&](api_?key|key)=[\w-]{8,}|config\??\.APIkey|\bbot\.invalid\b/i.test(fs.readFileSync(full, 'utf8'))) offenders.push(full);
    }
  };
  walk('src/migrasi');
  assert.deepEqual(offenders, [], 'tidak ada API key tertanam atau server mati');
});

await test('review 73: helper socket migrasi mengirim media dan tombol yang didukung Baileys', async () => {
  const { wrapSock } = await import('../src/migrasi/adapters/socket.js');
  const { ctx, sent } = makeMigrasiCtx();
  const sock = wrapSock(ctx.sock);
  await sock.sendMedia(ctx.jid, Buffer.from('x'), 'judul', null, { type: 'image' });
  assert.ok(Buffer.isBuffer(sent[0].payload.image));
  assert.equal(sent[0].payload.caption, 'judul');
  await sock.sendMessage(ctx.jid, { text: 'pilih', interactiveButtons: [{ name: 'quick_reply', buttonParamsJson: '{}' }] });
  assert.equal(sent[1].payload.interactive.body, 'pilih');
  assert.equal(sent[1].payload.interactive.nativeFlow.buttons.length, 1);
  await assert.rejects(sock.sendMedia(ctx.jid, '/etc/passwd', '', null, { type: 'document' }), /tidak diizinkan/);
});

await test('review 74: imagepoll menolak path lokal dan pencari berkas tetap di folder proyek', async () => {
  const { handler } = await import('../src/migrasi/plugins/tools/imagepoll.js');
  const replies = [];
  await handler({ chat: 'x@s.whatsapp.net', reply: async (text) => replies.push(text) }, { sock: {}, text: 'A | B | /etc/passwd | .env', prefix: '!', command: 'imagepoll' });
  assert.match(replies.join('\n'), /URL publik/);
  const { smartResolve } = await import('../src/migrasi/compat/lib/filefinder.js');
  assert.equal(smartResolve('../../etc/passwd').status, 'invalid');
  assert.equal(smartResolve('tidak-ada-xyz.js').status, 'notfound');
  assert.equal(smartResolve('config.js').relPath, 'config.js');
});

await test('review 75: watermark tidak menjalankan isi teks lewat shell', async () => {
  const source = fs.readFileSync('src/migrasi/plugins/sticker/watermark.js', 'utf8');
  assert.match(source, /execFile/);
  assert.doesNotMatch(source, /\bexec\(|execAsync/);
});

await test('review 76: auto-restart tidak menyala sendiri saat plugin dimuat', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  await migrasiPlugin.init();
  assert.equal(Boolean(global._autoRestartState?.timerId), false);
});

await test('review 77: setiap kategori menu terpisah dan menu owner hanya untuk owner', async () => {
  const { FEATURE_GROUPS, findMenuGroup, buildFeatureListSections } = await import('../src/plugins/menu.js');
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const { getMigrasiPlugins } = await import('../src/migrasi/loader.js');
  await migrasiPlugin.init();
  const home = new Map();
  for (const group of FEATURE_GROUPS) {
    assert.ok(group.commands.length, `${group.key} tidak kosong`);
    assert.ok(group.title.length <= 24, `${group.key} judul muat di list`);
    for (const { cmd } of group.commands) {
      assert.ok(!home.has(cmd), `${cmd} ada di ${home.get(cmd)?.key} dan ${group.key}`);
      home.set(cmd, group);
    }
  }
  for (const { config: item } of getMigrasiPlugins()) {
    assert.equal(home.get(item.name).key === 'owner', Boolean(item.isOwner), `${item.name}: menu owner hanya perintah owner`);
  }
  const expected = { gpt5: 'ai', deepseek: 'ai', spotifydl: 'download', play5: 'download', stalkig: 'stalk', ttp: 'sticker', hidetag2: 'group', tebakgambar: 'game', mining: 'rpg' };
  for (const [cmd, key] of Object.entries(expected)) assert.equal(home.get(cmd).key, key, `${cmd} di menu ${key}`);

  assert.equal(findMenuGroup('ai').key, 'ai');
  assert.equal(findMenuGroup('menugrup').key, 'group');
  assert.equal(findMenuGroup('tidakada'), null);

  const open = async (text, isOwner = false) => {
    const out = [];
    const ctx = {
      isOwner,
      isGroup: false,
      sendText: async (value) => out.push(value),
      sendList: async (value) => out.push(value.body),
      sendMenu: async () => out.push('MENU UTAMA')
    };
    const handled = text.startsWith('menu:')
      ? await plugins.menu.onButton(ctx, { id: text })
      : await plugins.menu.onMessage(ctx, { text });
    return { handled, text: out.join('\n') };
  };
  for (const text of ['!menuai', '.menu ai', '!MenuAI']) {
    const result = await open(text);
    assert.equal(result.handled, true, `${text} dikenali`);
    assert.match(result.text, /!gpt5/);
    assert.doesNotMatch(result.text, /!play|!kick|!mode/);
  }
  const groupMenu = await open('!menugroup teks');
  for (const { cmd } of FEATURE_GROUPS.find((group) => group.key === 'group').commands) {
    assert.ok(groupMenu.text.includes(`!${cmd}`), `menu grup tidak terpotong: ${cmd}`);
  }
  for (const text of ['!menuowner', '!menujpm', 'menu:ownerhelp', 'menu:features:admin:0', 'menu:features:owner:1']) {
    assert.equal((await open(text)).text, '❌ Menu ini khusus owner.', `${text} ditolak untuk non-owner`);
  }
  assert.match((await open('!menuowner', true)).text, /!mode/);
  assert.equal(buildFeatureListSections('owner', { owner: false }).group, null);
  assert.equal((await open('!menutidakada')).handled, false);

  // Bot jadibot memakai kategori yang sama.
  const { handleInstanceCommand } = await import('../src/services/jadibot/instanceHandler.js');
  const instance = async (text) => {
    const out = [];
    await handleInstanceCommand({
      record: { number: '628111111111', key: '628111111111', ownerJid: '628999999999@s.whatsapp.net', status: 'TRIAL', expiresAt: Date.now() + 86_400_000, prefix: '!' },
      message: { key: { remoteJid: '628222222222@s.whatsapp.net', fromMe: false }, message: { conversation: text } },
      reply: async (value) => out.push(typeof value === 'string' ? value : value.caption),
      sendList: async (value) => out.push(value.body)
    });
    return out.join('\n');
  };
  for (const text of ['!menuai', '!menu ai']) assert.match(await instance(text), /!gpt5/, `${text} jalan di jadibot`);
  assert.match(await instance('!menuowner'), /khusus pemilik/);
  assert.match(await instance('!menugroup'), /!menugroup member/);
  for (const text of ['!menugroup member', '!menu grup member']) assert.match(await instance(text), /\*!kick\*/, text);
  assert.equal((await open('menuai apa')).handled, false);
});

await test('review 78: kudetakick dan fixstats memakai nomor owner dari config', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const { getDatabase } = await import('../src/migrasi/compat/lib/database.js');
  await migrasiPlugin.init();
  const ownerNumber = config.owner.numbers[0];
  const ownerJid = `${ownerNumber}@s.whatsapp.net`;
  const participants = [
    { id: '6280000000001@s.whatsapp.net', admin: 'admin' },
    { id: '6281111111144@s.whatsapp.net', admin: null }
  ];
  const run = async (command, overrides) => {
    const removed = [];
    const { ctx, output } = makeMigrasiCtx({ jid: '12036300078@g.us', isGroup: true, isAdmin: true, botIsAdmin: true, groupMetadata: { subject: 'Tes', participants }, ...overrides });
    ctx.sock.groupMetadata = async () => ({ id: ctx.jid, subject: 'Tes', participants });
    ctx.sock.groupParticipantsUpdate = async (jid, members, action) => removed.push([action, ...members]);
    await migrasiPlugin.onMessage(ctx, { text: `${config.bot.prefix}${command}` });
    return { removed, text: output() };
  };
  const stranger = '6281524385851@s.whatsapp.net';
  const denied = await run('kudetakick', { sender: stranger, userJid: stranger });
  assert.equal(denied.removed.length, 0, 'nomor bawaan sumber tidak lagi punya akses');
  assert.match(denied.text, /khusus owner/i);
  const owner = { sender: ownerJid, userJid: ownerJid, isOwner: true };
  assert.deepEqual((await run('kudetakick', owner)).removed, [['remove', '6281111111144@s.whatsapp.net']]);

  const database = getDatabase();
  database.setUser(ownerJid, { name: 'Owner', koin: 99_000_000 });
  const fixed = await run('fixstats', owner);
  assert.match(fixed.text, new RegExp(`Owner ${ownerNumber}`));
  assert.equal(database.getUser(ownerJid).exp, 9_000_000_000);
  assert.equal(database.getUser(ownerJid).koin, 99_000_000, 'koin owner tidak diturunkan');
});

await test('review 79: gambar dan pratinjau video jalan dengan sharp (VPS) maupun ffmpeg (Termux)', async () => {
  const { Toolkit } = await import('../src/lib/akszyn-builder.js');
  const { isFfmpegAvailable, runFfmpeg, withTempDir } = await import('../src/services/ffmpeg.js');
  const size = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
  const menuImage = fs.readFileSync('assets/menu.jpg');
  const hasSharp = await import('sharp').then(() => true, () => false);
  if (hasSharp || (await isFfmpegAvailable())) {
    for (const fit of ['cover', 'contain']) assert.deepEqual(size(await Toolkit.resize(menuImage, 120, 80, fit)), [120, 80], fit);
  } else {
    assert.equal(await Toolkit.resize(menuImage, 120, 80), menuImage);
  }
  if (await isFfmpegAvailable()) {
    const video = await withTempDir(async (dir) => {
      const file = path.join(dir, 'tes.mp4');
      await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=160x120:rate=5', '-pix_fmt', 'yuv420p', file]);
      return fs.readFileSync(file);
    });
    assert.deepEqual(size(await Toolkit.getMp4Preview(video, { silent: false })), [300, 300]);
  }
  assert.equal((await Toolkit.getMp4Preview(Buffer.alloc(0))).length, 0);
});

await test('review 80: youtubei mengunduh langsung, berpindah klien, dan membatasi ukuran', async () => {
  const { youtubeBuffer, youtubeSearch } = await import('../src/migrasi/scraper/youtubei.js');
  const { isFfmpegAvailable, runFfmpeg, withTempDir } = await import('../src/services/ffmpeg.js');
  await import('youtubei.js');
  const live = { video_id: 'aaaaaaaaaaa', title: 'Siaran', is_live: true };
  const song = { video_id: 'bbbbbbbbbbb', title: 'Lagu', duration: { text: '0:02', seconds: 2 }, author: { name: 'Artis' }, view_count: '1.234 x ditonton' };
  const search = async () => ({ videos: [live, song] });
  const found = await youtubeSearch('lagu', { client: { search } });
  assert.equal(found.videos[1].views, 1234);
  assert.equal(found.videos[0].timestamp, 'LIVE');
  if (!(await isFfmpegAvailable())) return;

  const media = await withTempDir(async (dir) => {
    const make = async (name, args) => {
      const file = path.join(dir, name);
      await runFfmpeg(['-y', ...args, file]);
      return fs.readFileSync(file);
    };
    return {
      audio: await make('a.m4a', ['-f', 'lavfi', '-i', 'sine=duration=2', '-c:a', 'aac']),
      video: await make('v.mp4', ['-f', 'lavfi', '-i', 'testsrc=duration=2:size=64x48:rate=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'])
    };
  });
  const asked = [];
  const client = {
    search,
    getBasicInfo: async (id, { client: name }) => {
      asked.push(`${id}:${name}`);
      const format = (kind, extra) => ({ url: `https://media.test/${name}/${kind}`, content_length: media[kind].length, has_audio: kind === 'audio', has_video: kind === 'video', ...extra });
      return {
        basic_info: { title: 'Lagu', author: 'Artis', duration: 2 },
        streaming_data: {
          formats: [],
          adaptive_formats: [
            format('audio', { mime_type: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 1 }),
            format('video', { mime_type: 'video/mp4; codecs="avc1"', height: 360 }),
            format('video', { mime_type: 'video/mp4; codecs="avc1"', height: 1080 })
          ]
        }
      };
    }
  };
  const fetchImpl = async (url) => {
    const [, name, kind] = url.pathname.split('/');
    if (name === 'ANDROID_VR') return new Response('ditolak', { status: 403 });
    const [start, end] = url.searchParams.get('range').split('-').map(Number);
    return new Response(media[kind].subarray(start, end + 1), { headers: { 'content-type': `${kind}/mp4` } });
  };
  const mp3 = await youtubeBuffer('judul lagu', 'mp3', { client, fetchImpl });
  assert.deepEqual(asked, ['bbbbbbbbbbb:ANDROID_VR', 'bbbbbbbbbbb:VISIONOS'], 'klien kedua dipakai setelah yang pertama ditolak');
  assert.ok(mp3.buffer.subarray(0, 3).toString() === 'ID3' || mp3.buffer[0] === 0xff, 'hasil berupa MP3');
  const mp4 = await youtubeBuffer('https://youtu.be/bbbbbbbbbbb', '480', { client, fetchImpl });
  assert.equal(mp4.quality, '360', 'resolusi tidak melebihi permintaan');
  assert.equal(mp4.buffer.subarray(4, 8).toString(), 'ftyp');
  await assert.rejects(youtubeBuffer('bbbbbbbbbbb', 'mp3', { client, fetchImpl, maxBytes: 10 }), /terlalu besar/);
  await assert.rejects(youtubeBuffer('https://contoh.com/a', 'mp3', { client, fetchImpl }), /bukan link YouTube/);
});

await test('review 81: kartu welcome bergambar dengan cadangan teks', async () => {
  const { cardText } = await import('../src/services/welcomeCard.js');
  const hasCanvas = await import('@napi-rs/canvas').then(() => true, () => false);
  assert.equal(cardText('𝗔𝗸𝘀𝘇𝘆𝗻 🔥 Store'), 'Akszyn Store');
  assert.equal(cardText('🔥🔥', 'grup ini'), 'grup ini');
  db.setGroup(GROUP_JID, {});
  const adminCtx = makeGroupCtx({ sender: GROUP_ADMIN, admin: true });
  const command = (text) => plugins.groupWelcome.onMessage(adminCtx, { text, message: adminCtx.message });
  const join = async (count, { failImage = false, action = 'add' } = {}) => {
    const out = [];
    const jids = Array.from({ length: count }, (_, i) => `62890000010${i}@s.whatsapp.net`);
    await plugins.groupWelcome.onGroupParticipants({
      sock: {
        async sendMessage(jid, payload) {
          if (failImage && payload.image) throw new Error('gagal unggah');
          out.push(payload);
        },
        profilePictureUrl: async () => null
      },
      logger,
      groupJid: GROUP_JID,
      action,
      participants: jids.map((id) => ({ id, jid: id })),
      groupMetadata: { subject: 'Grup 🔥', participants: jids }
    });
    return out;
  };
  await command('!welcome on');
  await command('!goodbye on');
  for (const action of ['add', 'remove']) {
    const [payload] = await join(1, { action });
    assert.match(payload.caption || payload.text, /@628900000100/);
    assert.equal(payload.mentions.length, 1);
    assert.equal(Boolean(payload.image), hasCanvas);
    if (hasCanvas) assert.equal(payload.image.subarray(0, 2).toString('hex'), 'ffd8', 'kartu berupa JPEG');
  }
  assert.ok((await join(1, { failImage: true }))[0].text, 'gambar gagal terkirim: teks tetap dikirim');
  const many = await join(5);
  assert.equal(many.length, 5);
  assert.ok(many.every((payload) => payload.text && !payload.image), 'banyak member sekaligus: teks saja');
  await command('!welcome gambar off');
  assert.ok((await join(1))[0].text, 'kartu bisa dimatikan');
  db.deleteGroup(GROUP_JID);
});

await test('review 82: struk bergambar sekali per order, aman dibagikan, dan hanya untuk pemilik', async () => {
  const { isOrderSuccess, receiptData, renderReceipt, sendReceipt } = await import('../src/services/receipt.js');
  const hasCanvas = await import('@napi-rs/canvas').then(() => true, () => false);
  const refId = 'WA-STRUK-82';
  const payload = {
    data: {
      ref_id: refId,
      status: 'completed',
      amount: 30000,
      items: [{ product_name: 'Netflix', variant_name: '1 Bulan', qty: 3, price: 10000, product_license: 'akun:rahasia', licenses: [{ product_license: 'akun2' }] }]
    }
  };
  const data = receiptData(payload);
  assert.doesNotMatch(JSON.stringify(data), /rahasia|akun/, 'data akun tidak masuk struk');
  assert.equal(data.items[0].price, 10000);
  const withAmount = (amount) => receiptData({ data: { ...payload.data, amount } }).items[0].price;
  assert.ok(Math.abs(withAmount(10000) - 10000 / 3) < 0.01, 'harga subtotal diubah ke satuan');
  assert.equal(withAmount(31500), null, 'harga item disembunyikan bila tidak cocok dengan total');

  assert.equal(isOrderSuccess(payload), true);
  for (const status of ['pending', 'paid', 'failed', 'refunded']) assert.equal(isOrderSuccess({ data: { status } }), false, status);
  assert.equal(isOrderSuccess({ data: { status: 'completed', h2h_results: [{ dispatch_status: 'failed' }] } }), false);

  const buyer = '628900000082@s.whatsapp.net';
  db.addOrder({ refId, jid: buyer, itemName: 'Netflix', price: 10000, quantity: 3, status: 'completed', terminal: true });
  const out = [];
  const fakeSock = { sendMessage: async (jid, message) => out.push({ jid, ...message }) };
  const auto = () => sendReceipt({ sock: fakeSock, jid: buyer, payload, refId, logger });
  await Promise.all([auto(), auto()]);
  await auto();
  assert.equal(out.length, hasCanvas ? 1 : 0, 'struk otomatis hanya sekali');
  if (hasCanvas) assert.equal(out[0].image.subarray(1, 4).toString(), 'PNG');

  db.updateOrder(refId, { receiptSentAt: null });
  const broken = { sendMessage: async () => { throw new Error('putus'); } };
  assert.equal(await sendReceipt({ sock: broken, jid: buyer, payload, refId, logger }), false, 'gagal kirim tidak melempar error');
  assert.equal(db.getOrder(refId).receiptSentAt, null, 'boleh dicoba lagi');

  const ask = async (sender, text) => {
    const replies = [];
    const before = out.length;
    const ctx = { sock: fakeSock, jid: sender, userJid: sender, logger, api: { transaction: async () => payload }, sendText: async (value) => replies.push(value) };
    const handled = text.startsWith('trx:') ? await plugins.transactions.onButton(ctx, { id: text }) : await plugins.transactions.onMessage(ctx, { text });
    assert.equal(handled, true);
    return { images: out.length - before, text: replies.join('\n') };
  };
  for (const text of ['!struk', `.struk ${refId}`, `trx:receipt:${refId}`]) {
    const result = await ask(buyer, text);
    assert.ok(hasCanvas ? result.images === 1 : /Struk Order/.test(result.text), text);
  }
  const other = await ask('628900000083@s.whatsapp.net', `!struk ${refId}`);
  assert.equal(other.images, 0);
  assert.match(other.text, /tidak ditemukan/, 'orang lain tidak bisa melihat struk');
  assert.match((await ask('628900000083@s.whatsapp.net', '!struk')).text, /Belum ada order selesai/);
  const many = await renderReceipt({ refId, date: Date.now(), total: 1, items: Array.from({ length: 30 }, () => ({ name: 'x', quantity: 1, price: 1 })) });
  assert.equal(Boolean(many), hasCanvas);
});

await test('review 83: error server tampil ringkas dan server mati bisa dicek', async () => {
  const { inspect } = await import('node:util');
  const { default: axios } = await import('../src/migrasi/compat/vendor/axios.js');
  const { getMigrasiPlugin } = await import('../src/migrasi/loader.js');
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response('{"status":false,"message":"Image service returned 404"}', { status: 500, headers: { 'set-cookie': 'rahasia=1', 'content-type': 'application/json' } });
    for (const responseType of ['arraybuffer', 'json']) {
      const error = await axios.get('https://gambar.test/ai?text=lamp', { responseType }).catch((e) => e);
      assert.equal(inspect(error), 'Server gambar.test gagal: HTTP 500 - Image service returned 404');
    }
    globalThis.fetch = async () => new Response('isi');
    const { data } = await axios.get('https://gambar.test/a.png', { responseType: 'arraybuffer' });
    assert.ok(Buffer.isBuffer(data), 'arraybuffer menjadi Buffer seperti axios asli');
  } finally {
    globalThis.fetch = originalFetch;
  }
  for (const name of ['text2img2', 't2i2', 'genimg']) assert.equal(getMigrasiPlugin(name).config.name, 'txt2img2', `${name} dialihkan`);

  const { checkHost, collectHosts } = await import('./cek-server.js');
  const hosts = collectHosts();
  assert.ok(hosts.get('black-forest-labs-flux-2-klein-4b.hf.space').has('txt2img2'), 'server di scraper ikut dicek');
  assert.equal(hosts.has('api-abztech.zone.id'), false);
  assert.equal((await checkHost('a.test', async () => new Response('', { status: 404 }))).state, 'hidup');
  assert.equal((await checkHost('a.test', async () => new Response('', { status: 522 }))).state, 'rusak');
  assert.equal((await checkHost('a.test', async () => { throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }); })).info, 'alamat tidak ada');
});

await test('review 84: menu grup berupa list per bagian', async () => {
  const { FEATURE_GROUPS, categoryMenuText } = await import('../src/plugins/menu.js');
  const { groupMenuSections } = await import('../src/services/groupMenu.js');
  const { commands } = FEATURE_GROUPS.find((group) => group.key === 'group');
  const shown = groupMenuSections(commands).flatMap((section) => section.items.map((item) => item.cmd));
  assert.deepEqual([...shown].sort(), commands.map((item) => item.cmd).sort(), 'setiap perintah tampil tepat sekali');
  assert.equal(groupMenuSections([{ cmd: 'barusekali', desc: 'x' }])[0].title, 'Lainnya');

  const open = async (text, { button = false } = {}) => {
    const relayed = [];
    const other = [];
    const ctx = {
      jid: GROUP_JID,
      isGroup: true,
      isOwner: false,
      logger,
      groupMetadata: { subject: 'Grup Tes' },
      message: { key: { remoteJid: GROUP_JID, id: 'q84', participant: GROUP_MEMBER }, message: { conversation: text } },
      sock: {
        user: { id: GROUP_BOT },
        relayMessage: async (jid, message) => {
          relayed.push(message);
        }
      },
      sendText: async (value) => other.push(value),
      sendList: async (value) => other.push(value.body),
      sendMenu: async () => other.push('menu')
    };
    assert.equal(button ? await plugins.menu.onButton(ctx, { id: text }) : await plugins.menu.onMessage(ctx, { text }), true);
    return { relayed, other };
  };
  for (const result of [await open('!menugroup'), await open('!menu grup'), await open('menu:grouphelp', { button: true })]) {
    assert.equal(result.relayed.length, 0, 'kartu HTML tidak dikirim otomatis');
    assert.equal(result.other.length, 1, 'hanya satu pesan');
    assert.match(result.other[0], /!menugroup member/);
    assert.ok(result.other[0].length <= 1024);
  }
  for (const result of [await open('!menugroup member'), await open('!menu grup member'), await open('menu:gc:member', { button: true })]) {
    assert.match(result.other.join(), /\*!kick\* @user\n┃ +Keluarkan member/);
    assert.doesNotMatch(result.other.join(), /!antilink/);
  }
  assert.match((await open('!menugroup teks')).other.join(), /!antilink/);
  for (const line of categoryMenuText('group').split('\n')) assert.ok(line.length <= 34, `baris muat di layar HP: ${line}`);
});

await test('review 85: tidak ada perintah aktif yang hanya mengirim kartu HTML', async () => {
  const { default: migrasiPlugin } = await import('../src/plugins/migrasi.js');
  const { getMigrasiPlugin } = await import('../src/migrasi/loader.js');
  await migrasiPlugin.init();
  const manifest = JSON.parse(fs.readFileSync('src/migrasi/plugin-manifest.json', 'utf8'));
  for (const entry of manifest.plugins) {
    const source = fs.readFileSync(path.join('src/migrasi', entry.file), 'utf8');
    if (/HtmlPrimitive/.test(source)) assert.equal(entry.html, true, `${entry.name} memakai kartu HTML tetapi belum ditandai`);
    if (entry.html) assert.equal(getMigrasiPlugin(entry.name), null, `${entry.name} tidak dimuat`);
  }
  const { FEATURE_GROUPS } = await import('../src/plugins/menu.js');
  const shown = FEATURE_GROUPS.flatMap((group) => group.commands.map((item) => item.cmd));
  for (const name of ['dino', 'tetris', 'catur', 'play2']) assert.ok(!shown.includes(name), `${name} tidak tampil di menu`);
  for (const [command, pattern] of [['ping', /Respons/], ['pingstatus', /Respons/], ['speed', /Respons/], ['yumprofile', /Level: \*1\*/]]) {
    // Pengirim berbeda agar tidak terkena jeda antarpemakaian.
    const sender = `62811222${command.length}${command.charCodeAt(0)}@s.whatsapp.net`;
    const chat = makeMigrasiCtx({ sender, userJid: sender });
    assert.equal(await migrasiPlugin.onMessage(chat.ctx, { text: `${config.bot.prefix}${command}` }), true);
    assert.match(chat.output(), pattern, command);
    assert.doesNotMatch(chat.output(), /undefined|NaN/, command);
  }
});

await test('review 86: ping memakai kartu canvas dengan cadangan teks', async () => {
  const { handler } = await import('../src/migrasi/plugins/info/pinglive.js');
  const { renderStatusCard } = await import('../src/services/statusCard.js');
  const hasCanvas = await import('@napi-rs/canvas').then(() => true, () => false);
  const run = async (fail) => {
    const images = [];
    const texts = [];
    const sendMessage = async (jid, payload) => {
      if (fail) throw new Error('putus');
      images.push(payload);
    };
    await handler({ chat: 'a@s.whatsapp.net', react: async () => null, reply: async (text) => texts.push(text) }, { sock: { sendMessage } });
    return { images, texts };
  };
  const normal = await run(false);
  assert.equal(normal.images.length + normal.texts.length, 1, 'hanya satu balasan');
  if (hasCanvas) assert.equal(normal.images[0].image.subarray(1, 4).toString(), 'PNG');
  assert.match((await run(true)).texts.join(), /STATUS BOT[\s\S]*Bot aktif/, 'gambar gagal: teks dikirim');
  // Data yang tidak terbaca di Android tidak boleh membuat kartu gagal.
  const card = await renderStatusCard({ botName: '🔥', speed: 1, botUptime: '-', serverUptime: '-', usage: [{ label: 'CPU', percent: null, detail: '' }], system: '' });
  assert.equal(Boolean(card), hasCanvas);
});

await test('review 87: semua menu memakai gambar dan bingkai menu utama', async () => {
  const { FEATURE_GROUPS, buildFeatureListSections, categoryList } = await import('../src/plugins/menu.js');
  const first = fs.readFileSync(config.menu.image);
  const second = fs.readFileSync(config.menu.image2);
  for (const group of FEATURE_GROUPS) {
    for (const page of [0, 1]) {
      const list = categoryList(buildFeatureListSections(group.key, { owner: true, page }));
      assert.ok(first.equals(list.image) || second.equals(list.image), `${group.key} bergambar`);
      assert.match(list.body, /^\*╭─〔 .+ 〕\*\n┃\n/, `${group.key} berbingkai`);
      assert.ok(list.body.length <= 1024, `${group.key} tidak terpotong (${list.body.length})`);
    }
  }
  assert.ok(second.equals(categoryList(buildFeatureListSections('game', {})).image), 'game memakai gambar kedua');
  assert.ok(first.equals(categoryList(buildFeatureListSections('ai', {})).image), 'AI memakai gambar pertama');

  const user = makeCtx('6281234567890@s.whatsapp.net');
  for (const id of ['menu:grouphelp', 'menu:gc:member', 'menu:help', 'menu:cmd:kick', 'menu:features:ai:0', 'menu:features:jadibot:0', 'menu:catalog', 'menu:topup', 'admin:open']) {
    sent.length = 0;
    await press(user, id);
    assert.equal(sent.length, 1, `${id} satu pesan`);
    const { payload } = sent[0];
    assert.ok(payload.image || payload.interactive?.header?.image, `${id} bergambar`);
    const body = payload.caption || payload.interactive.body;
    assert.match(body, /^\*╭─〔 /, `${id} berbingkai`);
    if (payload.interactive) assert.ok(!body.includes('©'), `${id} footer tidak dobel`);
  }
});

await test('review 88: aio memeriksa file dan pindah sumber bila link kosong', async () => {
  const { downloadAny, fetchMedia } = await import('../src/migrasi/scraper/aio.js');
  const { withoutLinkPreview } = await import('../src/helpers.js');
  const video = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64)]);
  const replies = {
    'https://a.test/kosong': () => new Response(null, { status: 204 }),
    'https://a.test/html': () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    'https://a.test/palsu': () => new Response(Buffer.from('bukan video sama sekali')),
    'https://b.test/video': () => new Response(video, { headers: { 'content-type': 'video/mp4' } })
  };
  const fetchImpl = async (url) => replies[url]();
  const bad = ['https://a.test/kosong', 'https://a.test/html', 'https://a.test/palsu'];
  for (const url of bad) await assert.rejects(fetchMedia(url, 'video', { fetchImpl }), /kosong|bukan/);
  await assert.rejects(fetchMedia('http://127.0.0.1/a', 'video', { fetchImpl }), /tidak valid/);
  const one = ['satu', async () => ({ title: '', items: [{ type: 'video', urls: bad }] })];
  const two = ['dua', async () => ({ title: 'Judul', items: [{ type: 'video', urls: ['https://a.test/kosong', 'https://b.test/video'] }] })];
  const result = await downloadAny('https://vt.tiktok.com/x', { fetchImpl, sources: [one, two] });
  assert.equal(result.source, 'dua');
  assert.ok(result.files[0].buffer.equals(video));
  await assert.rejects(downloadAny('https://vt.tiktok.com/x', { fetchImpl, sources: [one] }), /satu:/);
  const yt = await downloadAny('https://youtu.be/bbbbbbbbbbb', { fetchImpl, sources: [], youtube: async () => ({ title: 'YT', buffer: video }) });
  assert.equal(yt.source, 'youtube');

  assert.equal(withoutLinkPreview({ text: 'https://a.test' }).linkPreview, null);
  const image = { image: Buffer.alloc(1) };
  assert.equal(withoutLinkPreview(image), image);
  for (const file of ['src/index.js', 'src/services/jadibot/baileysFactory.js']) {
    assert.match(fs.readFileSync(file, 'utf8'), /baileysSend\(jid, withoutLinkPreview\(content\), options\)/, file);
  }
});

await test('review 89: menuv2 mengirim kartu dan satu list semua kategori', async () => {
  const { FEATURE_GROUPS, findMenuGroup, menuV2Sections } = await import('../src/plugins/menu.js');
  const { cityWeather } = await import('../src/services/menuV2Card.js');
  const hasCanvas = await import('@napi-rs/canvas').then(() => true, () => false);
  const run = async (text, jid) => {
    sent.length = 0;
    assert.equal(await plugins.menu.onMessage(makeCtx(jid), { text }), true, text);
    return sent.map(({ payload }) => payload);
  };
  const owner = await run('!menuv2', '6281234567890@s.whatsapp.net');
  assert.equal(owner.length, 2);
  assert.ok(owner[0].image);
  assert.match(owner[0].caption, hasCanvas ? /BUKA MENU/ : /╭─〔/);
  const rowsOf = (payload) => payload.interactive.nativeFlow.buttons[0].sections.flatMap((section) => section.rows);
  const rows = rowsOf(owner[1]);
  const buyer = rowsOf((await run('.menu v2', '628900000089@s.whatsapp.net'))[1]);
  assert.ok(rows.some((row) => row.id === 'menu:ownerhelp'));
  assert.ok(!buyer.some((row) => ['menu:ownerhelp', 'admin:open', 'menu:balance', 'menu:features:jpm:0'].includes(row.id)), 'menu owner tersembunyi');
  const numbered = rows.filter((row) => /^\d+\. /.test(row.title));
  assert.equal(numbered.length, FEATURE_GROUPS.length, 'semua kategori ada di list');
  numbered.forEach((row, index) => {
    assert.ok(row.title.startsWith(`${index + 1}. `), 'nomor berurutan');
    const key = findMenuGroup(`menu${index + 1}`).key;
    assert.ok(row.description.includes(`${FEATURE_GROUPS.find((group) => group.key === key).commands.length} cmd`));
  });
  assert.ok(menuV2Sections({ owner: true }).every((section) => section.title.length <= 24 && section.rows.every((row) => row.title.length <= 24)));
  assert.match((await run('!menu1', '628900000089@s.whatsapp.net'))[0].interactive.body, /MENU AI/);
  assert.match((await run(`!menu${FEATURE_GROUPS.length}`, '628900000089@s.whatsapp.net'))[0].text, /khusus owner/);

  const replies = [{ results: [{ name: 'Makassar', latitude: 1, longitude: 2 }] }, { current: { temperature_2m: 28.6, weather_code: 2 } }];
  let calls = 0;
  const fetchImpl = async () => new Response(JSON.stringify(replies[calls++]));
  assert.equal(await cityWeather('Tes Kota', { fetchImpl }), 'Makassar, Cerah berawan, 29°C');
  await cityWeather('Tes Kota', { fetchImpl });
  assert.equal(calls, 2, 'cuaca disimpan sementara');
  assert.equal(await cityWeather('Kota Error', { fetchImpl: async () => { throw new Error('putus'); } }), '');
  assert.equal(await cityWeather(''), '');

  const { handleInstanceCommand } = await import('../src/services/jadibot/instanceHandler.js');
  const out = [];
  await handleInstanceCommand({
    record: { number: '628111111111', key: '628111111111', ownerJid: '628999999999@s.whatsapp.net', status: 'TRIAL', expiresAt: Date.now() + 86_400_000, prefix: '!' },
    message: { key: { remoteJid: '628222222222@s.whatsapp.net', fromMe: false }, message: { conversation: '!menuv2' } },
    reply: async (value) => out.push(value),
    sendList: async (value) => out.push(value)
  });
  assert.ok(out[0].image && out[1].sections.length, 'menuv2 jalan di jadibot');
});

await test('review 90: teshtml khusus owner dan satu kegagalan tidak menghentikan tes lain', async () => {
  const run = async (jid, failAt = 0) => {
    const texts = [];
    const relayed = [];
    let calls = 0;
    const ctx = {
      ...makeCtx(jid),
      logger,
      sendText: async (value) => texts.push(value),
      sock: {
        user: { id: '6280000000001@s.whatsapp.net' },
        relayMessage: async (to, message) => {
          calls += 1;
          if (calls === failAt) throw new Error('ditolak');
          relayed.push(message);
        }
      }
    };
    assert.equal(await plugins.ownerTools.onMessage(ctx, { text: '!teshtml' }), true);
    return { texts: texts.join('\n'), cards: relayed.filter((message) => message.botForwardedMessage?.message?.richResponseMessage) };
  };
  const other = await run('628900000090@s.whatsapp.net');
  assert.equal(other.cards.length, 0);
  assert.match(other.texts, /khusus owner/);
  const owner = await run('6281234567890@s.whatsapp.net');
  assert.equal(owner.cards.length, 4, owner.texts);
  assert.doesNotMatch(owner.texts, /gagal dikirim/);
  const partial = await run('6281234567890@s.whatsapp.net', 2);
  assert.equal(partial.cards.length, 3);
  assert.match(partial.texts, /Tes 2 gagal dikirim: ditolak/);
});

await test('review 91: fitur V10 terdaftar di satu menu dan nama perintahnya tidak bentrok', async () => {
  const { FEATURE_GROUPS } = await import('../src/plugins/menu.js');
  const { COMMAND_CATALOG } = await import('../src/services/commandCatalog.js');
  const { getMigrasiPlugins } = await import('../src/migrasi/loader.js');
  const migrated = new Set(getMigrasiPlugins().flatMap(({ config: item }) => [item.name, ...[].concat(item.alias || [])]));
  const inMenu = FEATURE_GROUPS.flatMap((group) => group.commands.map((entry) => entry.cmd));
  for (const name of ['miniGames', 'audioEffects', 'textSticker', 'soundSticker', 'characterSticker', 'stickerPacks', 'profile', 'profileLookup', 'report', 'botAccess', 'groupExtra']) {
    assert.ok(plugins[name], `${name} dimuat`);
    for (const alias of Object.keys(plugins[name].aliases || {})) {
      assert.equal(migrated.has(alias), false, `${alias} bentrok dengan plugin migrasi`);
      assert.equal(inMenu.includes(alias), false, `${alias} sudah menjadi perintah lain`);
    }
    for (const cmd of plugins[name].commands) {
      assert.equal(migrated.has(cmd), false, `${cmd} bentrok dengan plugin migrasi`);
      const count = inMenu.filter((item) => item === cmd).length;
      assert.ok(count <= 1, `${cmd} ada di dua menu`);
      if (!['connect4', 'minesweeper', 'snake', 'mastermind', 'stickeraudio', 'audiosticker'].includes(cmd)) {
        assert.equal(count, 1, `${cmd} ada di menu`);
        assert.ok(COMMAND_CATALOG.some((item) => item.cmd === cmd), `${cmd} ada di katalog`);
      }
    }
  }
});

await test('review 92: game ringan jalan dari awal sampai selesai', async () => {
  const { move2048, connect4Winner, connect4BotMove, newConnect4, dropPiece, newMines, openMine, newSnake, stepSnake } = await import('../src/services/permainan/papan.js');
  const { wordleMarks, codeFeedback } = await import('../src/services/permainan/kata.js');
  const board = [[2, 2, 4, 0], [0, 0, 0, 0], [0, 0, 0, 0], [2, 0, 0, 0]];
  assert.deepEqual(move2048(board, 'a').board[0], [4, 4, 0, 0]);
  assert.deepEqual(move2048(board, 'd').board[0], [0, 0, 4, 4]);
  assert.equal(move2048(board, 'w').board[0][0], 4);
  assert.equal(move2048(board, 's').board[3][0], 4);
  const c4 = newConnect4();
  for (const col of [0, 1, 2]) dropPiece(c4, col, 1);
  assert.equal(connect4BotMove(c4, 2), 3, 'bot menahan tiga berderet');
  dropPiece(c4, 3, 1);
  assert.equal(connect4Winner(c4), 1);
  for (let i = 0; i < 30; i += 1) assert.notEqual(openMine(newMines({ size: 5, mines: 4 }), 2, 2), 'boom', 'kotak pertama aman');
  const snake = newSnake();
  let ended = '';
  for (let i = 0; i < 8 && !ended; i += 1) ended = stepSnake(snake, 'd');
  assert.match(ended, /dinding/);
  assert.equal(wordleMarks('sabar', 'rasas'), '🟨🟩🟨🟩⬛');
  assert.deepEqual(codeFeedback('1123', '1211'), { exact: 1, partial: 2 });

  const ctx = makeCtx('628900000092@s.whatsapp.net');
  const play = async (text) => {
    const start = sent.length;
    assert.equal(await plugins.miniGames.onMessage(ctx, { text }), true, text);
    return allTextSince(start);
  };
  for (const game of ['2048', 'c4', 'ranjau', 'ular', 'hangman', 'tebakkode', 'wordle', 'anagram', 'tebakemoji']) assert.ok((await play(`!${game}`)).length > 20, game);
  assert.match(await play('!c4 4'), /Bot memilih kolom/);
  assert.match(await play('!ranjau c3'), /■|aman terbuka/);
  assert.match(await play('!wordle rumah'), /Sisa percobaan: 5|Benar/);
  assert.match(await play('!tebakkode 1234'), /Sisa percobaan: 9|terpecahkan/);
  const answer = (await play('!anagram stop')).match(/\*(.+)\*/)[1];
  assert.ok(answer.length > 4);
  assert.equal(await plugins.miniGames.onMessage(ctx, { text: '!constructor' }), false);
  const start = sent.length;
  assert.equal(await plugins.miniGames.onButton(ctx, { id: 'mg:hangman stop' }), true);
  assert.match(allTextSince(start), /Game over/);
});

await test('review 93: pemain game mendapat koin dan referral hanya sekali', async () => {
  const { getDatabase } = await import('../src/migrasi/compat/lib/database.js');
  const store = getDatabase();
  const run = async (jid, text) => {
    const start = sent.length;
    await plugins.profile.onMessage({ ...makeCtx(jid), message: { key: {}, pushName: 'Tes' } }, { text });
    return allTextSince(start);
  };
  const [a, b] = ['628900000931@s.whatsapp.net', '628900000932@s.whatsapp.net'];
  store.deleteUser(a);
  store.deleteUser(b);
  const code = (await run(a, '!referral')).match(/Kodemu: \*(\w+)\*/)[1];
  assert.match(await run(a, `!referral ${code}`), /kode sendiri/);
  assert.match(await run(b, `!referral ${code}`), /Kode diterima/);
  assert.match(await run(b, `!referral ${code}`), /sudah pernah/);
  assert.equal(store.getUser(a).koin, 1000);
  assert.equal(store.getUser(b).koin, 1000);
  const codeB = (await run(b, '!referral')).match(/Kodemu: \*(\w+)\*/)[1];
  assert.match(await run(a, `!referral ${codeB}`), /sudah memakai kodemu/);
  assert.match(await run(a, '!podium koin'), /Podium Koin/);
  const start = sent.length;
  await run(a, '!profil');
  assert.match(lastBody(), /Koin: 1\.000/);
  assert.equal(sent.length, start + 1, 'profil satu pesan');
  store.deleteUser(a);
  store.deleteUser(b);
});

await test('review 94: penjaga grup tambahan menindak yang salah saja', async () => {
  const guard = await import('../src/services/penjagaGrup.js');
  assert.equal(guard.isGamblingPromo('Situs slot gacor hari ini maxwin'), true);
  for (const safe of ['slot parkir penuh', 'jangan main judi online ya', 'deposit tabungan 10k', 'masih ada slot kelas?']) assert.equal(guard.isGamblingPromo(safe), false, safe);
  db.setGroup(GROUP_JID, {});
  const calls = [];
  const fakeSock = { user: { id: GROUP_BOT }, sendMessage: async (to, payload) => calls.push(payload), groupParticipantsUpdate: async (jid, ids, action) => calls.push([action, ...ids]) };
  const run = async (options, text, message = { conversation: text }) => {
    const start = sent.length;
    const ctx = makeGroupCtx(options);
    ctx.sock = fakeSock;
    ctx.message = { key: { id: 'x' }, message };
    const handled = await plugins.groupExtra.onMessage(ctx, { text });
    return { handled, text: allTextSince(start) };
  };
  const admin = { sender: GROUP_ADMIN, admin: true };
  assert.match((await run({}, '!antijudol on')).text, /khusus admin/);
  assert.match((await run(admin, '!antijudol on')).text, /aktif/);
  assert.equal((await run({}, 'slot gacor maxwin')).handled, true);
  assert.ok(calls.some((item) => item.delete));
  assert.equal((await run({}, 'halo semua')).handled, false);
  assert.equal((await run(admin, 'slot gacor maxwin')).handled, false, 'admin dikecualikan');
  await run(admin, '!antitagsw on');
  assert.equal((await run({}, '', { groupStatusMentionMessage: {} })).handled, true);
  await run(admin, '!antispam on');
  const spam = [];
  for (let i = 0; i < 8; i += 1) spam.push((await run({}, `pesan ${i}`)).handled);
  assert.equal(spam.filter(Boolean).length, 1);

  await run(admin, '!autoreply add jam buka | Buka jam 8 pagi');
  assert.match((await run({}, 'kak jam buka berapa?')).text, /8 pagi/);
  assert.equal((await run({}, 'jam bukaan')).handled, false);

  assert.match((await run({}, '!votekick @x')).text, /belum aktif/);
  await run(admin, '!votekick on');
  const vote = async (sender) => {
    const ctx = makeGroupCtx({ sender });
    ctx.sock = fakeSock;
    ctx.participants.push({ id: '628900000050@s.whatsapp.net' });
    ctx.mentionedJids = ['628900000050@s.whatsapp.net'];
    await plugins.groupExtra.onMessage(ctx, { text: '!votekick @x' });
  };
  const removed = () => calls.filter((item) => item[0] === 'remove').length;
  calls.length = 0;
  for (const id of [1, 1, 2, 3, 4]) await vote(`62890000006${id}@s.whatsapp.net`);
  assert.equal(removed(), 0, 'suara ganda tidak dihitung');
  await vote('628900000065@s.whatsapp.net');
  assert.equal(removed(), 1);
  db.setGroup(GROUP_JID, {});
});

await test('review 95: antifake dan antikudeta tidak salah menindak', async () => {
  const { updateExtra } = await import('../src/services/penjagaGrup.js');
  db.setGroup(GROUP_JID, {});
  const A = '628900000071@s.whatsapp.net';
  const B = '628900000072@s.whatsapp.net';
  const CREATOR = '628900000073@s.whatsapp.net';
  const calls = [];
  const fakeSock = { user: { id: GROUP_BOT }, sendMessage: async () => {}, groupParticipantsUpdate: async (jid, ids, action) => calls.push(`${action}:${ids.join()}`) };
  const event = async (action, author, target) => {
    calls.length = 0;
    await plugins.groupExtra.onGroupParticipants({
      sock: fakeSock, logger, groupJid: GROUP_JID, action, author, participants: [{ id: target }],
      groupMetadata: { owner: CREATOR, participants: [GROUP_BOT, A, CREATOR].map((id) => ({ id, admin: 'admin' })).concat({ id: target }) }
    });
    return calls.join(' ');
  };
  const foreign = '15550001111@s.whatsapp.net';
  assert.equal(await event('add', foreign, foreign), '', 'nonaktif secara bawaan');
  updateExtra(GROUP_JID, { antifake: true, antikudeta: true });
  assert.equal(await event('add', foreign, foreign), `remove:${foreign}`);
  assert.equal(await event('add', A, foreign), '', 'ditambahkan admin aman');
  assert.equal(await event('add', B, B), '', '+62 aman');
  assert.equal(await event('add', '99999@lid', '99999@lid'), '', 'LID tanpa nomor tidak dikeluarkan');
  assert.equal(await event('demote', A, B), `demote:${A} promote:${B}`);
  assert.equal(await event('demote', CREATOR, B), '', 'pembuat grup bebas');
  assert.equal(await event('demote', GROUP_BOT, B), '', 'bot bebas');
  assert.equal(await event('remove', A, foreign), '', 'mengeluarkan member biasa boleh');
  db.setGroup(GROUP_JID, {});
});

await test('review 96: ban, perbaikan, dan batas grup menolak orang yang tepat', async () => {
  const { accessBlock, getAccess } = await import('../src/services/aksesBot.js');
  const owner = makeCtx('6281234567890@s.whatsapp.net');
  const run = async (text, ctx = owner) => {
    const start = sent.length;
    assert.equal(await plugins.botAccess.onMessage(ctx, { text }), true);
    return allTextSince(start);
  };
  const user = (extra = {}) => ({ jid: '628900000096@s.whatsapp.net', senderIds: ['628900000096@s.whatsapp.net'], ...extra });
  assert.match(await run('!ban 628900000096', makeCtx('628900000001@s.whatsapp.net')), /khusus owner/);
  assert.match(await run('!ban 6281234567890'), /Owner tidak bisa/);
  assert.equal(accessBlock(user()), null);
  await run('!ban 628900000096 spam');
  assert.equal(getAccess().banned['628900000096'].reason, 'spam');
  assert.deepEqual(accessBlock(user()), { notice: '', guardOnly: false });
  assert.deepEqual(accessBlock(user({ isGroup: true, isCommand: false })), { notice: '', guardOnly: true }, 'penjaga grup tetap jalan');
  assert.ok(accessBlock(user({ isGroup: true, isCommand: true })));
  assert.match(await run('!unban 628900000096'), /bisa memakai bot lagi/);
  assert.equal(accessBlock(user()), null);
  await run('!maintenance on Sebentar ya');
  assert.match(accessBlock(user()).notice, /Sebentar ya/);
  assert.equal(accessBlock(user()).notice, '', 'obrolan biasa tidak dijawab berulang');
  for (let i = 0; i < 2; i += 1) assert.match(accessBlock(user({ isCommand: true })).notice, /Sebentar ya/, 'tiap perintah dijawab');
  assert.equal(accessBlock(user({ isOwner: true })), null);
  await run('!maintenance off');
  await run('!onlygc on');
  assert.ok(accessBlock(user()));
  assert.equal(accessBlock(user({ isGroup: true, isCommand: true })), null);
  await run('!onlygc off');

  const left = [];
  const join = (author, members) => plugins.botAccess.onGroupJoin({ sock: { sendMessage: async () => {}, groupLeave: async (jid) => left.push(jid) }, logger, groupJid: GROUP_JID, author, groupMetadata: { participants: members.map((id) => ({ id })) } });
  await join(GROUP_MEMBER, [GROUP_MEMBER]);
  assert.equal(left.length, 0, 'nonaktif secara bawaan');
  await run('!anticulik on');
  await join('111@lid', ['111@lid', '6281234567890@s.whatsapp.net']);
  await join(GROUP_MEMBER, []);
  assert.equal(left.length, 0, 'owner ada di grup atau data kosong');
  await join(GROUP_MEMBER, [GROUP_MEMBER]);
  assert.equal(left.length, 1);
  await run('!anticulik off');
});

await test('review 97: JPM melewati blacklist dan JPM otomatis menunggu jadwal', async () => {
  const { runAutoJpm } = await import('../src/plugins/jpm.js');
  const out = [];
  const ids = ['1@g.us', '2@g.us'];
  const fakeSock = { groupFetchAllParticipating: async () => Object.fromEntries(ids.map((id) => [id, { id, subject: id }])), groupMetadata: async () => ({ participants: [{ id: GROUP_MEMBER }] }), sendMessage: async (to, payload) => out.push([to, payload]) };
  const ctx = { ...makeCtx('6281234567890@s.whatsapp.net'), sock: fakeSock };
  const run = async (text) => {
    const start = sent.length;
    assert.equal(await plugins.jpm.onMessage(ctx, { text }), true);
    return allTextSince(start);
  };
  db.setSetting('jpm.delayMs', 1);
  await run('!blacklistjpm add 1@g.us');
  await run('!jpmht Promo');
  assert.deepEqual(out.map(([to]) => to), ['2@g.us']);
  assert.deepEqual(out[0][1], { text: 'Promo', mentions: [GROUP_MEMBER] });
  assert.match(await run('!autojpm on 5 | Halo'), /minimal 60/);
  assert.match(await run('!autojpm on 60 | Halo'), /aktif/);
  out.length = 0;
  assert.equal(await runAutoJpm({ sock: fakeSock, logger }), null, 'belum waktunya');
  const later = Date.now() + 61 * 60_000;
  assert.equal(await runAutoJpm({ sock: null, logger }, later), null, 'bot belum tersambung');
  assert.equal((await runAutoJpm({ sock: fakeSock, logger }, later)).sent, 1);
  assert.equal(await runAutoJpm({ sock: fakeSock, logger }, later), null, 'tidak terkirim dua kali');
  await run('!autojpm off');
  await run('!blacklistjpm del 1@g.us');
  assert.match(await run('!setdelayjpm 1'), /Jeda JPM sekarang/);
  db.setSetting('jpm.delayMs', null);
});

await test('review 98: efek audio, stiker teks, dan laporan', async () => {
  const fx = await import('../src/plugins/audioEffects.js');
  const { renderBrat } = await import('../src/services/teksStiker.js');
  const { runFfmpeg, withTempDir, isFfmpegAvailable } = await import('../src/services/ffmpeg.js');
  assert.equal(fx.parseTime('1:30'), 90);
  assert.equal(fx.parseTime('abc'), null);
  const ctx = makeCtx('628900000098@s.whatsapp.net');
  let start = sent.length;
  await plugins.audioEffects.onMessage(ctx, { text: '!bass' });
  assert.match(allTextSince(start), /Balas audio/);
  if (await isFfmpegAvailable()) {
    const audio = await withTempDir(async (dir) => {
      await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'sine=f=440:d=2', path.join(dir, 'a.mp3')]);
      return fs.readFileSync(path.join(dir, 'a.mp3'));
    });
    const withAudio = { ...ctx, quoted: { key: {}, message: { audioMessage: { mimetype: 'audio/mpeg' } } }, downloadMedia: async () => audio };
    for (const text of ['!robot', '!pitch 1.3', '!potongaudio 0 1']) {
      start = sent.length;
      await plugins.audioEffects.onMessage(withAudio, { text });
      assert.ok(sent.slice(start).some((entry) => entry.payload.audio?.length > 1000), text);
    }
    if (await renderBrat('tes')) {
      for (const text of ['!brat halo dunia', '!bratvid satu dua tiga', '!attp warna warni']) {
        start = sent.length;
        await plugins.textSticker.onMessage(ctx, { text });
        assert.ok(stickerLib.isWebp(sent[start].payload.sticker), text);
      }
      start = sent.length;
      await plugins.textSticker.onMessage(ctx, { text: '!brat 🙂' });
      assert.match(allTextSince(start), /huruf atau angka/);
    }
  }
  start = sent.length;
  await plugins.report.onMessage(ctx, { text: '!lapor menu tidak muncul' });
  assert.equal(sent[start].to, '6281234567890@s.whatsapp.net');
  await plugins.report.onMessage(ctx, { text: '!lapor menu tidak muncul' });
  assert.match(lastBody(), /Tunggu/);
});

await test('review 99: pemilik jadibot bisa menghentikan dan menyalakan botnya sendiri', async () => {
  const { manager, fake } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager, api, logger, getSock: () => jbMainSock });
  const number = '628900000099';
  const { maxInstances } = config.jadibot;
  config.jadibot.maxInstances = 1000;
  const run = async (text, jid = `${number}@s.whatsapp.net`) => {
    const start = sent.length;
    assert.equal(await plugins.jadibot.onMessage(makeCtx(jid), { text }), true, text);
    return allTextSince(start);
  };
  try {
    assert.match(await run('!jadibotplan'), /Paket Jadibot/);
    assert.match(await run('!stopjadibot'), /tidak punya bot/);
    await pairAndOpen(manager, fake, number, { withFile: true });
    const { expiresAt } = db.getJbInstance(number);
    assert.match(await run(`!stopjadibot ${number}`, '628900000098@s.whatsapp.net'), /tidak punya bot/, 'bukan pemilik');
    assert.match(await run('!listjadibotaktif', '6281234567890@s.whatsapp.net'), new RegExp(number));
    assert.match(await run('!stopjadibot'), /dihentikan/);
    assert.equal(manager.sockets.has(number), false);
    await run('!startjadibot');
    assert.equal(manager.sockets.has(number), true);
    assert.equal(db.getJbInstance(number).expiresAt, expiresAt, 'masa aktif tidak berubah');
    await manager.stopInstance(number, { byOwner: true, silent: true });
    assert.match(await run('!startjadibot'), /tidak punya bot/, 'yang dihentikan owner tidak bisa dinyalakan sendiri');
    assert.match(await run(`!stopdandeletejadibot ${number}`, '6281234567890@s.whatsapp.net'), /hapus sesinya/);
    await run('YA', '6281234567890@s.whatsapp.net');
    assert.equal(manager.hasLinkedSession(number), false);
    await manager.startPairing({ userJid: '628900000097@s.whatsapp.net', number: '628900000097' });
    assert.match(await run('!bataljadibot', '628900000097@s.whatsapp.net'), /dibatalkan/);
    assert.equal(manager.sockets.has('628900000097'), false);
  } finally {
    config.jadibot.maxInstances = maxInstances;
    await manager.closeAll();
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
  }
});

await test('review 100: stiker audio dari foto lalu voice note, dan langsung dari video', async () => {
  const { runFfmpeg, withTempDir, isFfmpegAvailable } = await import('../src/services/ffmpeg.js');
  const { generateWAMessageContent } = await import('baileys');
  const make = (args, name) => withTempDir(async (dir) => {
    await runFfmpeg(['-y', ...args, path.join(dir, name)]);
    return fs.readFileSync(path.join(dir, name));
  });
  const base = makeCtx('628900000100@s.whatsapp.net');
  const run = async (text, { message = {}, quoted = null, file = null, jid = base.jid } = {}) => {
    const start = sent.length;
    const ctx = { ...base, sender: jid, message: { key: {}, message }, quoted: quoted && { key: {}, message: quoted }, downloadMedia: async (source) => file[source.type] };
    const handled = await plugins.soundSticker.onMessage(ctx, { text });
    return { handled, sent: sent.slice(start).map((entry) => entry.payload) };
  };
  assert.match((await run('!stikeraudio')).sent[0].text, /Dari video/);
  const audioMessage = { mimetype: 'audio/mpeg' };
  assert.equal((await run('', { message: { audioMessage } })).handled, false, 'audio biasa tidak diambil');
  if (!(await isFfmpegAvailable())) return;
  const files = {
    imageMessage: await make(['-f', 'lavfi', '-i', 'color=red:s=300x200', '-frames:v', '1'], 'a.png'),
    audioMessage: await make(['-f', 'lavfi', '-i', 'sine=f=440:d=40'], 'a.mp3'),
    videoMessage: await make(['-f', 'lavfi', '-i', 'testsrc=d=2:s=320x240', '-f', 'lavfi', '-i', 'sine=d=2', '-pix_fmt', 'yuv420p'], 'a.mp4')
  };
  const image = { imageMessage: { mimetype: 'image/png' } };
  assert.match((await run('!stikeraudio', { quoted: image, file: files })).sent[0].text, /kirim \*voice note/);
  assert.equal((await run('', { message: { audioMessage }, file: files, jid: 'lain@s.whatsapp.net' })).handled, false, 'audio orang lain diabaikan');
  const fromPhoto = await run('', { message: { audioMessage }, file: files });
  assert.equal((await run('', { message: { audioMessage }, file: files })).handled, false, 'sesi selesai');
  const fromVideo = await run('!stikeraudio', { quoted: { videoMessage: { mimetype: 'video/mp4' } }, file: files });
  const both = await run('!stikeraudio', { message: image, quoted: { audioMessage }, file: files });
  for (const result of [fromPhoto, fromVideo, both]) {
    assert.equal(result.sent.length, 1);
    assert.ok(stickerLib.isWebp(result.sent[0].sticker));
    // Baileys asli memeriksa format, ukuran, dan batas 30 detik.
    const content = await generateWAMessageContent(result.sent[0], { upload: async () => ({ mediaUrl: 'https://x.test', directPath: '/x' }), jid: base.jid });
    const sticker = content.audioStickerMessage?.message?.stickerMessage || content.stickerMessage;
    assert.ok(sticker.audioMessage.seconds > 0 && sticker.audioMessage.seconds <= 30);
  }
});

await test('review 101: maintenance seluruh bot, satu fitur, dan satu menu', async () => {
  const { maintenanceNotice } = await import('../src/services/maintenanceFitur.js');
  const { accessBlock } = await import('../src/services/aksesBot.js');
  const run = async (text) => {
    const start = sent.length;
    await plugins.botAccess.onMessage(makeCtx('6281234567890@s.whatsapp.net'), { text });
    return allTextSince(start);
  };
  const check = (text, extra = {}) => maintenanceNotice({ text, isCommand: text.startsWith('!'), command: text.slice(1).split(' ')[0].toLowerCase(), ...extra });
  const tap = (id) => maintenanceNotice({}, { id });

  assert.match(await run('!maintenance on'), /waktu selesainya belum bisa ditentukan/);
  assert.match(accessBlock({ jid: 'x1', isCommand: true }).notice, /sedang maintenance/);
  const image = { message: { imageMessage: {} } };
  for (const extra of [{ text: 'menu' }, { text: 'Help' }, { text: '!ping', isCommand: true }, { text: 'sticker', message: image }]) {
    assert.match(accessBlock({ jid: 'g1', isGroup: true, ...extra }).notice, /sedang maintenance/, `grup: ${extra.text}`);
  }
  assert.deepEqual(accessBlock({ jid: 'g1', isGroup: true, text: 'nanti sore jadi?' }), { notice: '', guardOnly: true });
  assert.match(await run('!maintence off'), /bisa dipakai lagi/);
  assert.equal(accessBlock({ jid: 'x1', isCommand: true }), null);

  assert.match(await run('!maintenance sticker on'), /Fitur sticker\* masuk maintenance/);
  assert.equal(accessBlock({ jid: 'x1', isCommand: true }), null, 'bot tetap jalan');
  for (const text of ['!sticker', '! sticker', '!stiker', '!STICKER a|b', 'sticker']) assert.match(check(text), /Fitur sticker\* sedang maintenance/, text);
  assert.match(tap('menu:cmd:sticker'), /maintenance/);
  assert.match(check('sticker', { isGroup: true, message: image }), /Fitur sticker/, 'caption di grup');
  assert.match(check('!sticker', { isGroup: true }), /Fitur sticker/);
  assert.equal(check('!brat halo'), '');
  assert.equal(check('!menusticker'), '');
  assert.equal(check('!sticker', { isOwner: true }), '', 'owner tetap bisa');
  assert.equal(check('sticker', { isGroup: true }), '', 'obrolan grup tidak dijawab');
  await run('!maintenance off sticker');
  assert.equal(check('!sticker'), '');

  await run('!maintenance menu sticker on');
  for (const text of ['!sticker', '!brat halo', '!smeme a', '!menusticker', '!menu stiker', '!menusticker teks']) assert.match(check(text), /Menu Sticker/, text);
  assert.match(tap('menu:features:sticker:0'), /maintenance/);
  for (const text of ['!menu', '!ping', '!menuai', '!play lagu', 'halo']) assert.equal(check(text), '', text);
  assert.match(await run('!maintenance'), /• Menu sticker/);
  await run('!maintenance menu sticker off');

  await run('!maintenance menu game on');
  assert.match(tap('mg:hangman stop'), /Menu Game/);
  await run('!maintenance menu game off');
  await run('!maintenance topup on');
  assert.match(tap('topup:open'), /Fitur topup/);
  await run('!maintenance topup off');
  await run('!maintenance menu grup on');
  assert.match(tap('menu:gc:member'), /Menu Grup/);
  await run('!maintenance menu grup off');

  assert.match(await run('!maintenance tidakada on'), /tidak ditemukan/);
  assert.equal(accessBlock({ jid: 'x1', isCommand: true }), null);
  assert.equal(check('!sticker') + tap('mg:hangman'), '');
});

await test('review 102: tanda perintah hanya . ! # $ / di semua jalur', async () => {
  const { PREFIX, PREFIXES } = await import('../src/services/prefix.js');
  const { isKnownCommand } = await import('../src/services/maintenanceFitur.js');
  for (const p of PREFIXES) {
    assert.ok(PREFIX.test(p));
    assert.equal(groupStore.parseGroupCommand(`${p}runtime`)?.cmd, 'runtime');
    assert.equal(groupStore.hasGroupCommandPrefix(`${p}runtime`), true);
    assert.equal(isKnownCommand(`${p}menu`), true);
    assert.ok(await sendText(makeCtx('628900000102@s.whatsapp.net'), `${p}menugame`), `menu ${p}`);
  }
  for (const p of ['*', '?', '&', '-']) {
    assert.equal(groupStore.parseGroupCommand(`${p}runtime`), null);
    assert.equal(groupStore.hasGroupCommandPrefix(`${p}runtime`), false);
    assert.equal(await sendText(makeCtx('628900000102@s.whatsapp.net'), `${p}menugame`), null, `bukan perintah: ${p}`);
  }
  for (const chat of ['...', '!!', '*penting*', '?']) assert.equal(groupStore.hasGroupCommandPrefix(chat), false, chat);
  assert.equal(isKnownCommand('#ABC123'), false, 'ID pemain bukan perintah');
});

await test('review 103: selesai maintenance mengabari chat yang menunggu beserta perbaikan dan fitur baru', async () => {
  const { accessBlock, getAccess, updateAccess } = await import('../src/services/aksesBot.js');
  const { maintenanceNotice } = await import('../src/services/maintenanceFitur.js');
  const { FEATURE_GROUPS } = await import('../src/plugins/menu.js');
  updateAccess({ menunggu: {}, catatan: [], versi: null });
  db.setSetting('jpm.delayMs', 1);
  const out = [];
  const fakeSock = { sendMessage: async (to, { text }) => { if (to === 'putus@g.us') throw new Error('putus'); out.push([to, text]); }, groupFetchAllParticipating: async () => ({ a: { id: '9@g.us' } }) };
  const run = async (text, extra = {}) => {
    out.length = 0;
    const start = sent.length;
    const ctx = { ...makeCtx('6281234567890@s.whatsapp.net'), sock: fakeSock, ...extra };
    await plugins.botAccess.onMessage(ctx, { text });
    await ctx.announcement;
    return allTextSince(start);
  };
  await run('!maintenance on');
  for (const jid of ['putus@g.us', '1@g.us', '1@g.us']) accessBlock({ jid, isGroup: true, isCommand: true, text: '!menu' });
  accessBlock({ jid: '2@g.us', isGroup: true, text: 'obrolan biasa' });
  accessBlock({ jid: '3@s.whatsapp.net', isCommand: true, text: '!menu' });
  assert.match(await run('!maintenance catat sticker macet, menu grup'), /• sticker macet\n• menu grup/);
  // Simulasi update: satu perintah belum ada di versi lama.
  const { versi } = getAccess();
  assert.ok(versi.perintah.includes('brat'));
  updateAccess({ versi: { ...versi, perintah: versi.perintah.filter((cmd) => cmd !== 'brat') } });
  const own = await run('!maintenance off');
  assert.match(own, /Terima kasih atas kesabaran kalian 🥺/);
  assert.match(own, /dikirim juga ke 3 chat/);
  assert.deepEqual(out.map(([to]) => to), ['1@g.us', '3@s.whatsapp.net'], 'satu kali per chat, lanjut walau ada yang gagal');
  const [, text] = out[0];
  assert.match(text, /Yang diperbaiki\*\n• sticker macet\n• menu grup\n• /);
  assert.match(text, /Fitur baru\*\n• \*!brat\*: Stiker teks brat\n\n/);
  assert.doesNotMatch(text, /dikirim juga/);
  const ownerCommands = FEATURE_GROUPS.filter((group) => group.ownerOnly).flatMap((group) => group.commands);
  assert.ok(ownerCommands.every(({ cmd }) => !getAccess().versi.perintah.includes(cmd)), 'fitur owner tidak diumumkan');

  assert.match(await run('!maintenance off'), /tidak sedang aktif/);
  assert.equal(out.length, 0);
  await run('!maintenance on');
  const again = await run('!maintenance off semua');
  assert.deepEqual(out.map(([to]) => to), ['9@g.us']);
  assert.doesNotMatch(again, /Fitur baru|Yang diperbaiki/, 'tidak diumumkan dua kali');

  await run('!maintenance sticker on');
  maintenanceNotice({ jid: '5@g.us', isGroup: true, isCommand: true, text: '!sticker' });
  assert.match(await run('!maintenance sticker off', { jid: '6@g.us', isGroup: true }), /Fitur sticker sudah selesai diperbaiki/);
  assert.deepEqual(out.map(([to]) => to), ['5@g.us']);
  assert.match(await run('!maintenance sticker off'), /sudah bisa dipakai lagi/);
  assert.equal(out.length, 0, 'fitur yang tidak ditutup tidak diumumkan');

  await run('!maintenance on');
  await run('!maintenance menu game on');
  assert.match(await run('!maintenance menu game off'), /akan diumumkan/);
  assert.match(await run('!maintenance off'), /• 🎮 Menu Game/);
  db.setSetting('jpm.delayMs', null);
});

await test('review 104: nama pack stiker ditulis di EXIF yang dibaca WhatsApp', async () => {
  const simple = Buffer.concat([Buffer.from('RIFF'), Buffer.from([22, 0, 0, 0]), Buffer.from('WEBPVP8L'), Buffer.from([10, 0, 0, 0]), Buffer.from([0x2f, 0xff, 0xc1, 0x3f, 0x10, 0, 0, 0, 0, 0])]);
  const read = (webp) => {
    const at = webp.lastIndexOf('EXIF');
    const exif = webp.subarray(at + 8, at + 8 + webp.readUInt32LE(at + 4));
    assert.equal(exif.readUInt16LE(10), 0x5741);
    return JSON.parse(exif.subarray(exif.readUInt32LE(18), exif.readUInt32LE(18) + exif.readUInt32LE(14)).toString('utf8'));
  };
  const once = stickerLib.addStickerExif(simple, { packname: 'Pack Ä', author: 'Aku' });
  assert.equal(once.toString('ascii', 12, 16), 'VP8X', 'WebP sederhana mendapat header VP8X');
  assert.equal(once[20] & 0x18, 0x18, 'tanda EXIF dan transparan');
  assert.deepEqual([once.readUIntLE(24, 3) + 1, once.readUIntLE(27, 3) + 1], [512, 256]);
  assert.equal(once.readUInt32LE(4), once.length - 8);
  assert.equal(read(once)['sticker-pack-name'], 'Pack Ä');
  const twice = stickerLib.addStickerExif(once, { packname: 'Baru', author: 'Kamu', avatar: true });
  assert.equal(read(twice)['sticker-pack-publisher'], 'Kamu');
  assert.equal(read(twice)['is-avatar-sticker'], 1);
  assert.equal(twice.toString('latin1').split('EXIF').length, 2, 'EXIF lama diganti');
});

await test('review 105: stiker karakter, qc, tempel stiker, dan sticker pack', async () => {
  const { isFfmpegAvailable } = await import('../src/services/ffmpeg.js');
  const { loadCanvas } = await import('../src/services/canvas.js');
  const { TEMPLATES } = await import('../src/services/templateStiker.js');
  const { generateWAMessageContent } = await import('baileys');
  const canvasLib = await loadCanvas();
  const jid = '628900000105@s.whatsapp.net';
  const run = async (plugin, text, extra = {}) => {
    const start = sent.length;
    const handled = await plugins[plugin].onMessage({ ...makeCtx(jid), message: { key: {}, message: {}, pushName: 'Tes' }, ...extra }, { text });
    return { handled, out: sent.slice(start).map((entry) => entry.payload) };
  };
  assert.match((await run('characterSticker', '!qc')).out[0].text, /Warna: putih/);
  assert.match((await run('characterSticker', '!bratgojo')).out[0].text, /!bratgojovid/);
  assert.match((await run('stickerPacks', '!tostickerpack')).out[0].text, /Buat Sticker Pack/);
  assert.match((await run('stickerPacks', '!stly')).out[0].text, /kata kunci/);
  assert.equal((await run('characterSticker', '!bratxxvid halo')).handled, false);
  const sticker = Buffer.concat([Buffer.from('RIFF'), Buffer.from([22, 0, 0, 0]), Buffer.from('WEBPVP8L'), Buffer.from([10, 0, 0, 0]), Buffer.from([0x2f, 0xff, 0xc1, 0x3f, 0x10, 0, 0, 0, 0, 0])]);
  const stickerMessage = { stickerMessage: { mimetype: 'image/webp' } };
  const quoted = { key: { id: 'PESAN', participant: jid }, sender: jid, message: stickerMessage };
  await run('characterSticker', '!tempelstiker simpan', { quoted, downloadMedia: async () => sticker });
  const attached = await run('characterSticker', '!stickerreply', { quoted: { ...quoted, message: { conversation: 'halo' } } });
  assert.equal(attached.out[0].stickerReaction.key.id, 'PESAN');
  if (!canvasLib || !(await isFfmpegAvailable())) return;

  const canvas = canvasLib.createCanvas(200, 200);
  const png = await canvas.encode('png');
  canvas.getContext('2d').fillRect(0, 0, 100, 100);
  const other = await canvas.encode('png');
  let served = 0;
  const realFetch = globalThis.fetch;
  const downloads = [];
  const cache = path.resolve('data/template-stiker');
  const keep = fs.existsSync(cache);
  const urls = Object.values(TEMPLATES).map((item) => item.url);
  globalThis.fetch = async (url, options) => {
    if (urls.includes(String(url))) {
      downloads.push(url);
      return new Response(png, { headers: { 'content-type': 'image/png' } });
    }
    if (String(url).startsWith('https://api.sticker.ly/v4/stickerPack/smartSearch')) return Response.json({ result: { stickerPacks: [{ name: 'Kucing', shareUrl: 'https://sticker.ly/s/ABC' }, { name: 'Anjing', shareUrl: 'https://sticker.ly/s/DEF' }] } });
    if (String(url).startsWith('https://api.sticker.ly/v4/stickerPack/DEF')) return Response.json({ result: { resourceUrlPrefix: 'https://gambar.test/', stickers: [{ fileName: '1.png' }, { fileName: 'rusak.png' }] } });
    if (String(url) === 'https://gambar.test/1.png') return new Response(png, { headers: { 'content-type': 'image/png' } });
    if (String(url) === 'https://gambar.test/rusak.png') return new Response('', { status: 404 });
    return realFetch(url, options);
  };
  try {
    if (!keep) {
      for (const text of ['!bratgojo halo dunia', '!bratgojovid halo dunia']) assert.ok(stickerLib.isWebp((await run('characterSticker', text)).out[0].sticker), text);
      assert.equal(downloads.length, 1, 'gambar karakter diunduh sekali');
    }
    assert.ok(stickerLib.isWebp((await run('characterSticker', '!qc pink halo')).out[0].sticker));

    const image = { key: {}, pushName: 'Tes', message: { imageMessage: { mimetype: 'image/png' } } };
    for (let i = 0; i < 3; i += 1) assert.equal((await run('stickerPacks', '', { message: image })).handled, false, 'foto biasa tidak ditelan');
    const made = await run('stickerPacks', '!tostickerpack Liburan', { downloadMedia: async () => ((served += 1) === 2 ? other : png) });
    const pack = made.out[0].stickerPack;
    assert.equal(pack.name, 'Liburan');
    assert.equal(pack.stickers.length, 2, 'gambar kembar dibuang');
    const content = await generateWAMessageContent({ stickerPack: pack }, { upload: async () => ({ mediaUrl: 'https://x.test', directPath: '/x' }), jid });
    assert.ok(content.stickerPackMessage.stickers.length >= 1, 'diterima Baileys');
    assert.match((await run('stickerPacks', '!tostickerpack')).out[0].text, /Buat Sticker Pack/, 'foto hanya dipakai sekali');

    await run('stickerPacks', '!stly hewan');
    assert.deepEqual(lastRows().map((row) => row.title), ['Kucing', 'Anjing']);
    const start = sent.length;
    assert.equal(await plugins.stickerPacks.onButton(makeCtx(jid), { id: 'cp:1' }), true);
    assert.equal(sent[start].payload.stickerPack.stickers.length, 1, 'gambar rusak dilewati');
    await plugins.stickerPacks.onButton(makeCtx(jid), { id: 'cp:1' });
    assert.match(lastBody(), /kedaluwarsa/);
  } finally {
    globalThis.fetch = realFetch;
    if (!keep) fs.rmSync(cache, { recursive: true, force: true });
  }
});

await test('review 106: penjalan panel memperbarui dengan aman dan egg sah', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const { botEnv, createUpdater } = await import('./panel.js');
  assert.deepEqual(botEnv({ A: '', B: '1', SERVER_PORT: '2500' }), { B: '1', SERVER_PORT: '2500', PAYMENT_WEBHOOK_PORT: '2500', JADIBOT_WEB_PORT: '2500' });

  const egg = JSON.parse(fs.readFileSync('pterodactyl/egg-akszyn-md.json', 'utf8'));
  assert.equal(egg.meta.version, 'PTDL_v2');
  assert.ok(fs.existsSync(egg.startup.replace('node ', '')), 'berkas startup ada');
  assert.match(fs.readFileSync('src/index.js', 'utf8'), new RegExp(JSON.parse(egg.config.startup).done), 'tanda bot siap masih dipakai');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-'));
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const [source, server] = [path.join(dir, 'asal'), path.join(dir, 'server')];
  const commit = (file, text) => {
    fs.writeFileSync(path.join(source, file), text);
    git(source, 'add', '-A');
    git(source, 'commit', '-qm', text);
  };
  const realLog = console.log;
  console.log = () => {};
  try {
    fs.mkdirSync(source);
    git(source, 'init', '-q', '-b', 'main');
    commit('bot.js', 'v1');
    commit('config.js', 'asli');
    commit('package.json', '{}');
    git(dir, 'clone', '-q', source, server);
    fs.writeFileSync(path.join(server, '.env'), 'RAHASIA=1');
    let installs = 0;
    let broken = false;
    const updater = createUpdater({ root: server, install: async () => { installs += 1; }, check: async () => { if (broken) throw new Error('rusak'); } });
    const read = (file) => fs.readFileSync(path.join(server, file), 'utf8');
    assert.equal(await updater.findUpdate(), null, 'sudah terbaru');

    commit('bot.js', 'v2');
    assert.equal(await updater.applyUpdate(await updater.findUpdate()), true);
    assert.equal(read('bot.js'), 'v2');
    assert.equal(installs, 0, 'npm tidak dijalankan bila paket sama');

    broken = true;
    commit('package.json', '{"versi":3}');
    assert.equal(await updater.applyUpdate(await updater.findUpdate()), false);
    assert.equal(read('package.json'), '{}', 'kembali ke versi lama');
    assert.equal(installs, 2, 'paket lama dipasang lagi');
    assert.equal(await updater.findUpdate(), null, 'versi rusak tidak dicoba terus');

    broken = false;
    fs.writeFileSync(path.join(server, 'config.js'), 'ubahan owner');
    commit('bot.js', 'v4');
    assert.equal(await updater.applyUpdate(await updater.findUpdate()), true, 'ubahan di file lain tidak menghalangi');
    assert.equal(read('config.js'), 'ubahan owner');
    commit('config.js', 'baru');
    assert.equal(await updater.applyUpdate(await updater.findUpdate()), false);
    assert.equal(read('config.js'), 'ubahan owner', 'ubahan owner tidak ditimpa');
    assert.equal(read('.env'), 'RAHASIA=1');
  } finally {
    console.log = realLog;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const { createWebHandler, sharesWebhookPort } = await import('../src/services/jadibot/webPublik.js');
const { brandFor, cleanBotName, setBotName } = await import('../src/services/jadibot/merekBot.js');

async function openJbWeb({ fetcher, logos = { url: () => '', read: () => null, isOwn: () => false }, ...options } = {}) {
  const http = await import('node:http');
  const { manager, fake } = newJbManager(options);
  const server = http.createServer(createWebHandler({ manager, getSock: () => jbMainSock, now: options.now, fetcher, logos }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = (ip = '10.0.0.1') => {
    let cookie = '';
    const call = async (route, body, headers = {}) => {
      const res = await networkFetch(`${base}${route}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'x-forwarded-for': ip, cookie, ...(body === undefined ? {} : { 'x-jadibot-web': '1' }), ...headers },
        body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body)
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const raw = Buffer.from(await res.arrayBuffer());
      let json = null;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        // Bukan JSON.
      }
      return { status: res.status, headers: res.headers, raw, json };
    };
    call.login = async (number) => {
      // Kode WhatsApp hanya untuk akun yang sudah ada, jadi akunnya disiapkan dulu.
      const saved = db.getSetting('web.akun') || {};
      if (!Object.values(saved).some((item) => item.nomor === number)) db.setSetting('web.akun', { ...saved, [`uji${number}`]: { id: `uji${number}`, nomor: number, dibuat: Date.now() } });
      jbMainSent.length = 0;
      assert.equal((await call('/api/otp', { nomor: number })).status, 200);
      const sent = jbMainSent.find((item) => item.jid === `${number}@s.whatsapp.net`);
      const kode = sent.content.text.match(/\*(\d{6})\*/)[1];
      const res = await call('/api/masuk', { nomor: number, kode });
      assert.equal(res.status, 200);
      return res;
    };
    return call;
  };
  return { base, manager, fake, client, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}
function freeJbSlots() {
  for (const record of db.listJbInstances()) if (['ACTIVE', 'TRIAL'].includes(record.status)) db.setJbInstance(record.key, { status: 'STOPPED_OWNER', expiresAt: 0 });
}

await test('web jadibot 1: OTP wajib, dibatasi, dan akun lain tidak bisa diakses', async () => {
  freeJbSlots();
  let clock = Date.now();
  const web = await openJbWeb({ now: () => clock });
  try {
    const call = web.client();
    const page = await call('/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal((await call('/api/bot')).status, 401);
    assert.equal((await call('/api/mulai', { nomor: '6287700001001', paket: 'trial' })).status, 401);
    assert.equal((await call('/api/otp', { nomor: '123' })).status, 400);

    jbMainSent.length = 0;
    assert.equal((await call('/api/otp', { nomor: '087700001001' })).status, 200);
    const real = jbMainSent[0].content.text.match(/\*(\d{6})\*/)[1];
    const wrong = real === '000000' ? '000001' : '000000';
    assert.equal((await call('/api/otp', { nomor: '6287700001001' })).status, 429, 'jeda satu menit');
    for (let i = 0; i < 5; i += 1) assert.equal((await call('/api/masuk', { nomor: '6287700001001', kode: wrong })).status, 401);
    assert.equal((await call('/api/masuk', { nomor: '6287700001001', kode: real })).status, 401, 'kode hangus setelah 5 kali salah');
    clock += 61_000;
    const login = await call.login('6287700001001');
    assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    assert.equal((await call('/api/bot', {}, { 'x-jadibot-web': '' })).status, 403, 'situs lain ditolak');

    db.setJbInstance('6287700001099', { number: '6287700001099', ownerJid: '6287700001098@s.whatsapp.net', status: 'PENDING' });
    assert.equal((await call('/api/nama', { nomor: '6287700001099', nama: 'Dicuri' })).status, 404);
    assert.equal((await call('/api/mulai', { nomor: '6287700001099', paket: 'trial' })).status, 403);
    assert.equal((await call('/api/qr?nomor=6287700001099')).status, 404);
    assert.equal(db.getJbInstance('6287700001099').botName, undefined);

    const other = web.client('10.0.0.2');
    let limited = 0;
    for (let i = 0; i < 10; i += 1) if ((await other('/api/otp', { nomor: `62877000020${10 + i}` }, { 'x-forwarded-for': `1.2.3.${i}, 10.0.0.2` })).status === 429) limited += 1;
    assert.equal(limited, 2, 'batas per alamat tidak bisa dilewati dengan header palsu');
    await call('/api/keluar', {});
    assert.equal((await call('/api/bot')).status, 401);
  } finally {
    await web.close();
  }
});

await test('web jadibot 2: trial dari web, watermark asli, lalu paket memakai nama sendiri', async () => {
  freeJbSlots();
  const web = await openJbWeb();
  const number = '6287700001011';
  try {
    const call = web.client('10.0.0.11');
    await call.login(number);
    jbMainSent.length = 0;
    let res = await call('/api/mulai', { nomor: number, paket: 'trial', cara: 'kode', nama: 'Toko <b>Budi*' });
    assert.equal(res.status, 200);
    const sock = web.fake.created.at(-1);
    sock.emit('qr', 'x');
    await sleep(10);
    res = await call('/api/bot');
    assert.equal(res.json.bot[0].tautan.kode, 'ABCD-1234');
    assert.equal(res.json.bot[0].nama, 'Toko <b>Budi');
    assert.equal(jbMainSent.length, 0, 'kode tidak dikirim dobel ke chat');
    sock.emit('open');
    await sleep(20);
    res = await call('/api/bot');
    assert.equal(res.json.bot[0].status, 'aktif');
    assert.equal(res.json.bot[0].trial, true);

    const menuOf = async () => {
      sock.sent.length = 0;
      sock.emit('message', { key: { remoteJid: '628999@s.whatsapp.net', id: `M${Math.random()}` }, message: { conversation: '!menu' } });
      await sleep(150);
      return JSON.stringify(sock.sent);
    };
    const original = config.bot.footer.replace('{name}', config.bot.name);
    let menu = await menuOf();
    assert.ok(menu.includes('Nama : Toko <b>Budi'), 'menu memakai nama bot sendiri');
    assert.ok(menu.includes(original), 'trial memakai watermark bot utama');
    assert.ok(!menu.includes('© Toko'));

    // Berhenti lalu menyala lagi tidak menghapus watermark trial.
    assert.equal((await call('/api/hentikan', { nomor: number })).json.bot[0].status, 'berhenti');
    await call('/api/nyalakan', { nomor: number });
    assert.equal(db.getJbInstance(number).status, 'ACTIVE');
    assert.equal(brandFor(db.getJbInstance(number)).footer, original);

    // Beli paket: tagihan, bukti, konfirmasi owner.
    res = await call('/api/pesan', { nomor: number, paket: 'mingguan' });
    const orderId = res.json.bot[0].order.id;
    res = await call('/api/pesan', { nomor: number, paket: 'mingguan' });
    assert.equal(res.json.bot[0].order.id, orderId, 'tidak membuat tagihan dobel');
    assert.equal((await call(`/api/bukti?nomor=${number}`, Buffer.from('<script>bukan gambar</script>'))).status, 400);
    const png = (await import('../src/services/qrImage.js')).renderQrPng('bukti', { width: 64 });
    res = await call(`/api/bukti?nomor=${number}`, png);
    assert.equal(res.json.bot[0].order.bukti, true);
    assert.equal(db.getJbOrder(orderId).proofMime, 'image/png');
    assert.equal((await call('/api/pesan', { nomor: number, paket: 'bulanan' })).status, 400, 'bukti masih diperiksa');
    assert.equal((await jbPayment.confirmManualOrder(orderId, { manager: web.manager })).ok, true);
    const brand = brandFor(db.getJbInstance(number));
    assert.deepEqual([brand.footer, brand.watermark, brand.watermarkAuthor], ['© Toko <b>Budi', 'Toko <b>Budi', 'Toko <b>Budi']);
    await call('/api/nama', { nomor: number, nama: 'Nama Baru' });
    assert.equal(brandFor(db.getJbInstance(number)).footer, '© Nama Baru');
    assert.equal((await call('/api/nama', { nomor: number, nama: '\u202e' })).status, 400);
  } finally {
    await web.manager.closeAll();
    await web.close();
  }
});

await test('web jadibot 5: QRIS otomatis dari web mengaktifkan paket', async () => {
  freeJbSlots();
  const web = await openJbWeb();
  jbRuntime.setJadibotRuntime({ manager: web.manager, api, logger });
  const realKey = config.sekalipay.apiKey;
  config.sekalipay.apiKey = 'kunci-owner';
  const number = '6287700001041';
  const mocked = globalThis.fetch;
  const png = (await import('../src/services/qrImage.js')).renderQrPng('qris', { width: 64 });
  globalThis.fetch = (url, options) => (String(url).startsWith('https://pay.test/qr/') ? Promise.resolve(new Response(png)) : mocked(url, options));
  try {
    const call = web.client('10.0.0.41');
    await call.login(number);
    db.setJbInstance(number, { number, ownerJid: `${number}@s.whatsapp.net`, status: 'EXPIRED', plan: 'trial', expiresAt: 1 });
    const res = await call('/api/pesan', { nomor: number, paket: 'mingguan', metode: 'auto' });
    const first = res.json.bot[0].order;
    assert.equal(first.otomatis, true, JSON.stringify(res.json));
    assert.deepEqual((await call(`/api/qris?nomor=${number}`)).raw, png);
    assert.equal((await call(`/api/bukti?nomor=${number}`, png)).status, 400);
    // Pindah ke transfer manual tidak membatalkan QRIS yang mungkin sudah dibayar.
    assert.equal((await call('/api/pesan', { nomor: number, paket: 'bulanan', metode: 'manual' })).json.bot[0].order.otomatis, false);
    mock.topups.get(db.getJbOrder(first.id).payment_ref).data.status = 'paid';
    await jbPayment.pollPendingJbOrders({ api, manager: web.manager });
    const bot = (await call('/api/bot')).json.bot[0];
    assert.equal(bot.status, 'belum-tertaut');
    assert.equal(bot.trial, false);
  } finally {
    globalThis.fetch = mocked;
    config.sekalipay.apiKey = realKey;
    jbRuntime.setJadibotRuntime(jbOriginalRuntime);
    await web.close();
  }
});

await test('web jadibot 3: QR, sambung ulang setelah scan, dan batal', async () => {
  freeJbSlots();
  const web = await openJbWeb();
  const number = '6287700001021';
  try {
    const call = web.client('10.0.0.21');
    await call.login(number);
    await call('/api/mulai', { nomor: number, paket: 'trial', cara: 'qr' });
    web.fake.created.at(-1).emit('qr', 'isi-qr');
    await sleep(10);
    const qr = await call(`/api/qr?nomor=${number}`);
    assert.equal(qr.headers.get('content-type'), 'image/png');
    assert.equal((await call('/api/batal', { nomor: number })).json.bot[0].status, 'belum');
    assert.equal(web.manager.sockets.size, 0);

    await call('/api/mulai', { nomor: number, paket: 'trial', cara: 'qr' });
    const first = web.fake.created.at(-1);
    first.emit('qr', 'isi-qr-2');
    first.emit('close', { statusCode: 515 });
    await sleep(400);
    assert.notEqual(web.fake.created.at(-1), first, 'WhatsApp minta sambung ulang setelah QR di-scan');
    web.fake.created.at(-1).emit('open');
    await sleep(20);
    assert.equal((await call('/api/bot')).json.bot[0].status, 'aktif');
    // Batal tidak boleh menghapus sesi bot aktif yang sedang menyambung ulang.
    web.manager.sockets.get(number).ready = false;
    await call('/api/batal', { nomor: number });
    assert.equal(web.manager.sockets.size >= 1, true);
  } finally {
    await web.manager.closeAll();
    await web.close();
  }
});

await test('web jadibot 6: alamat web dicatat hanya saat owner masuk lewat HTTPS', async () => {
  const http = await import('node:http');
  const web = await openJbWeb();
  const owner = config.owner.numbers[0];
  const before = db.getSetting('jadibot.webUrl');
  const { webUrl } = await import('../src/services/jadibot/webPublik.js');
  const login = async (number, headers) => {
    jbMainSent.length = 0;
    const call = web.client(number);
    await call('/api/otp', { nomor: number });
    const kode = jbMainSent[0].content.text.match(/\*(\d{6})\*/)[1];
    const body = JSON.stringify({ nomor: number, kode });
    return new Promise((resolve) => {
      http.request(`${web.base}/api/masuk`, { method: 'POST', headers: { 'x-jadibot-web': '1', ...headers } }, (res) => res.resume().on('end', () => resolve(res.statusCode))).end(body);
    });
  };
  try {
    db.setSetting('jadibot.webUrl', null);
    await web.client('10.0.1.61').login('6287700001061');
    assert.equal(await login('6287700001061', { host: 'palsu.test', 'x-forwarded-proto': 'https' }), 200);
    assert.equal(webUrl(), '');
    assert.equal(await login(owner, { host: 'bot.toko.test', 'x-forwarded-proto': 'https' }), 200);
    assert.equal(webUrl(), 'https://bot.toko.test');
  } finally {
    db.setSetting('jadibot.webUrl', before);
    await web.close();
  }
});

await test('web jadibot 7: pengaturan grup, voucher, dan halaman owner', async () => {
  freeJbSlots();
  const { exposeSocket } = await import('../src/services/jadibot/baileysFactory.js');
  const { runInScope } = await import('../src/services/scope.js');
  const { getGroupSettings } = await import('../src/services/groupStore.js');
  const { getExtra } = await import('../src/services/penjagaGrup.js');
  const web = await openJbWeb();
  const number = '6287700001071';
  const grup = '120363000000000071@g.us';
  const saved = { voucher: db.getSetting('jadibot.voucher'), news: db.getSetting('jadibot.pengumuman'), prices: db.getSetting('jadibot.prices') };
  try {
    const call = web.client('10.0.0.71');
    await call.login(number);
    await call('/api/mulai', { nomor: number, paket: 'trial' });
    const fakeSock = web.fake.created.at(-1);
    const calls = [];
    const raw = {
      user: { id: `${number}:3@s.whatsapp.net` },
      async groupFetchAllParticipating() { return { [grup]: { subject: 'Grup <i>Uji', participants: [{ id: `${number}@s.whatsapp.net`, admin: 'admin' }] } }; },
      async groupSettingUpdate(...args) { calls.push(args); return this.user.id; }
    };
    const exposed = exposeSocket(raw, fakeSock);
    assert.equal(await exposed.groupSettingUpdate(grup, 'announcement'), raw.user.id, 'fungsi grup Baileys diteruskan');
    assert.equal(exposed.sendMessage, fakeSock.sendMessage);
    web.manager.sockets.get(number).socket = exposed;
    assert.equal((await call(`/api/grup?nomor=${number}`)).status, 400, 'bot belum menyala');
    fakeSock.emit('open');
    await sleep(20);

    const list = await call(`/api/grup?nomor=${number}`);
    assert.deepEqual(list.json, [{ id: grup, nama: 'Grup <i>Uji', anggota: 1, admin: true }]);
    const key = { nomor: number, grup };
    for (const fitur of ['antilink', 'welcome', 'antispam']) assert.equal((await call('/api/grup-fitur', { ...key, fitur, nyala: true })).json.aktif[fitur], true);
    assert.equal((await call('/api/grup-fitur', { ...key, fitur: 'warns', nyala: true })).status, 400);
    assert.equal((await call('/api/grup-fitur', { nomor: number, grup: 'lain@g.us', fitur: 'antilink', nyala: true })).status, 404);
    await call('/api/grup-simpan', { ...key, bagian: 'kata', isi: { kata: 'Jelek, jelek\nbau' } });
    await call('/api/grup-simpan', { ...key, bagian: 'balasan', isi: { kata: 'Halo!', jawaban: 'Hai' } });
    const jadwal = await call('/api/grup-simpan', { ...key, bagian: 'jadwal', isi: { aktif: true, buka: '06:00', tutup: '22:00' } });
    assert.deepEqual(jadwal.json.jadwal, { aktif: true, buka: '06:00', tutup: '22:00' });
    assert.equal((await call('/api/grup-simpan', { ...key, bagian: 'jadwal', isi: { aktif: true, buka: '25:00' } })).status, 400);
    runInScope({ key: number }, () => {
      assert.deepEqual(getGroupSettings(grup).toxicWords, ['jelek', 'bau']);
      assert.deepEqual(getExtra(grup).autoreply, { halo: 'Hai' });
    });
    assert.equal(getGroupSettings(grup).antilink, false, 'setelan bot utama di grup yang sama tidak berubah');

    // Pemakaian dihitung per bot.
    fakeSock.emit('message', { key: { remoteJid: '628999@s.whatsapp.net', id: 'S1' }, message: { conversation: '.menu' } });
    await sleep(100);
    assert.deepEqual((await call('/api/bot')).json.bot[0].pakai.teratas, [{ nama: 'menu', jumlah: 1 }]);

    // Halaman owner tertutup untuk pengguna biasa.
    assert.equal((await call('/api/admin')).status, 403);
    assert.equal((await call('/api/admin/voucher', { kode: 'BOCOR1', hari: 30, kuota: 9, berlaku: 30 })).status, 403);
    const owner = web.client('10.0.0.72');
    await owner.login(config.owner.numbers[0]);
    assert.ok((await owner('/api/admin')).json.bot.some((item) => item.nomor === number));
    await owner('/api/admin/voucher', { kode: 'uji7hari', hari: 7, kuota: 1, berlaku: 30 });
    assert.equal((await owner('/api/admin/voucher', { kode: 'x', hari: 7, kuota: 1, berlaku: 30 })).status, 400);
    await owner('/api/admin/pengumuman', { teks: 'Halo semua' });

    const before = db.getJbInstance(number).expiresAt;
    const used = await call('/api/voucher', { kode: 'UJI7HARI', nomor: number });
    assert.equal(used.json.bot[0].paket, 'Voucher');
    assert.equal(used.json.kabar.find((item) => item.jenis === 'pengumuman').isi, 'Halo semua');
    assert.equal(db.getJbInstance(number).expiresAt - before, 7 * 86_400_000);
    assert.equal((await call('/api/voucher', { kode: 'UJI7HARI', nomor: number })).status, 400);
    assert.equal((await owner('/api/voucher', { kode: 'UJI7HARI', nomor: '6287700001073' })).status, 400, 'kuota habis');
    assert.equal(db.getJbInstance('6287700001073'), null);
    assert.equal((await owner('/api/admin/hentikan', { nomor: number })).json.bot.find((item) => item.nomor === number).aktif, false);
    assert.equal((await call('/api/nyalakan', { nomor: number })).status, 400, 'bot yang dihentikan owner tidak bisa dinyalakan pengguna');
  } finally {
    for (const [name, value] of [['jadibot.voucher', saved.voucher], ['jadibot.pengumuman', saved.news], ['jadibot.prices', saved.prices]]) db.setSetting(name, value);
    await web.manager.closeAll();
    await web.close();
  }
});

await test('web jadibot 8: berkas halaman lengkap dan nama bot tidak bisa menyisipkan HTML', async () => {
  const web = await openJbWeb();
  const realName = config.bot.name;
  try {
    const call = web.client('10.0.0.81');
    config.bot.name = '</script><b>$&';
    config.jadibot.web.brand = '<i>$&';
    const front = (await call('/')).raw.toString();
    assert.ok(!front.includes('<b>$&') && !front.includes('<i>') && !front.includes('{{') && front.includes('&#60;b&#62;$&#38;'), 'nama di halaman depan diamankan');
    assert.ok(front.includes('href="/app#/masuk"') && front.includes('Cepat log in!') && front.includes('Rp'), 'login dan harga asli');
    await call.login('6287700000081');
    const known = (await call('/')).raw.toString();
    assert.ok(known.includes('href="/app#/beranda"') && known.includes('Dashboard') && !known.includes('Ayo daftar dulu'), 'yang sudah masuk langsung ke dashboard');
    const html = (await call('/app')).raw.toString();
    assert.ok(!html.includes('</script><b>') && !html.includes('<i>') && !html.includes('{{'));
    assert.equal(JSON.parse(html.match(/id="info">(.*?)<\/script>/s)[1]).nama, '</script><b>$&');
    for (const [file, type] of [['/gaya.css', 'text/css'], ['/app.js', 'text/javascript'], ['/landing.js', 'text/javascript'], ['/tema.js', 'text/javascript'], ['/depan.css', 'text/css'], ['/depan.js', 'text/javascript'], ['/arah.js', 'text/javascript'], ['/gerak.css', 'text/css'], ['/halaman/utama.js', 'text/javascript'], ['/halaman/bot.js', 'text/javascript'], ['/alat.js', 'text/javascript'], ['/gerak.js', 'text/javascript'], ['/kanit.woff2', 'font/woff2'], ['/gambar', 'image/jpeg']]) {
      const res = await call(file);
      assert.equal(res.status, 200, file);
      assert.ok(res.headers.get('content-type').startsWith(type), file);
    }
    for (const path of ['/../.env', '/halaman/../../../config.js', '/index.html', '/depan.html']) assert.equal((await call(path)).status, 404, path);
  } finally {
    config.bot.name = realName;
    config.jadibot.web.brand = 'AkszynStore';
    await web.close();
  }
});

await test('panel web 1: kata sandi, username, token API, dan sesi yang bertahan', async () => {
  freeJbSlots();
  const web = await openJbWeb();
  const number = '6287700002001';
  try {
    const call = web.client('10.0.1.1');
    await call.login(number);
    assert.equal((await call('/api/akun/username', { username: '1x' })).status, 400);
    assert.equal((await call('/api/akun/username', { username: 'Budi.Uji' })).json.akun.username, 'Budi.Uji');
    assert.equal((await call('/api/akun/sandi', { baru: 'pendek' })).status, 400);
    assert.equal((await call('/api/akun/sandi', { baru: 'rahasia-kuat-1' })).json.akun.sandi, true);
    assert.equal((await call('/api/akun/sandi', { lama: 'salah', baru: 'rahasia-kuat-2' })).status, 400);
    const stored = JSON.stringify(db.getSetting('web.akun'));
    assert.ok(!stored.includes('rahasia-kuat-1'), 'kata sandi tidak disimpan apa adanya');

    const other = web.client('10.0.1.2');
    await other.login('6287700002002');
    assert.equal((await other('/api/akun/username', { username: 'budi.uji' })).status, 400, 'username tidak boleh kembar');
    const guest = web.client('10.0.1.3');
    assert.equal((await guest('/api/masuk-sandi', { siapa: 'budi.uji', sandi: 'salah-sekali' })).status, 401);
    assert.equal((await guest('/api/masuk-sandi', { siapa: '087700002001', sandi: 'rahasia-kuat-1' })).status, 200);
    let limited = false;
    for (let i = 0; i < 9; i += 1) limited = (await guest('/api/masuk-sandi', { siapa: 'budi.uji', sandi: `tebak-${i}` })).status === 429;
    assert.equal(limited, true, 'tebakan kata sandi dibatasi');

    // Sesi disimpan, jadi server baru (bot dinyalakan ulang) tetap mengenalinya.
    const { createAccounts } = await import('../src/services/jadibot/webAkun.js');
    const fresh = createAccounts({ now: () => Date.now() });
    const sid = fresh.open(fresh.forNumber(number));
    assert.equal(createAccounts({ now: () => Date.now() }).session(sid).nomor, number);
    assert.equal(createAccounts({ now: () => Date.now() + 8 * 86_400_000 }).session(sid), null, 'sesi kedaluwarsa');

    const { token } = (await call('/api/akun/token', {})).json;
    assert.match(token, /^aks_[a-f0-9]{48}$/);
    assert.equal((await guest('/api/v1/bot', undefined, { authorization: `Bearer ${token}` })).json.ok, true);
    assert.equal((await guest('/api/v1/bot', undefined, { authorization: 'Bearer aks_salah' })).status, 401);
    assert.equal((await guest('/api/v1/kirim', { bot: number, tujuan: '628123456789', teks: 'x' }, { authorization: `Bearer ${token}` })).status, 404, 'bukan bot miliknya');
    await call('/api/keluar-semua', {});
    assert.equal((await guest('/api/bot')).status, 401, 'semua perangkat keluar');
  } finally {
    await web.close();
  }
});

await test('panel web 2: login Google, menautkan nomor, dan penolakan jawaban palsu', async () => {
  const http = await import('node:http');
  const saved = { ...config.jadibot.web };
  Object.assign(config.jadibot.web, { googleId: 'klien-uji', googleSecret: 'rahasia', url: 'https://bot.toko.test' });
  let claims = {};
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push({ url, body: new URLSearchParams(options.body) });
    return new Response(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` }), { status: 200 });
  };
  const web = await openJbWeb({ fetcher });
  const visit = (path, cookie = '') => new Promise((resolve) => {
    http.get(`${web.base}${path}`, { headers: { cookie } }, (res) => res.resume().on('end', () => resolve({ status: res.statusCode, location: res.headers.location || '', cookies: (res.headers['set-cookie'] || []).map((item) => item.split(';')[0]) })));
  });
  const google = async ({ sub, email, cookie = '', change = {}, path = '/auth/google', dropCookie = false }) => {
    const start = await visit(path, cookie);
    const target = new URL(start.location);
    claims = { sub, email, email_verified: true, aud: 'klien-uji', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600, nonce: target.searchParams.get('nonce'), ...change };
    return visit(`/auth/google/balik?code=abc&state=${target.searchParams.get('state')}`, dropCookie ? cookie : [cookie, ...start.cookies].filter(Boolean).join('; '));
  };
  const session = (res) => res.cookies.find((item) => item.startsWith('jb_web='));
  const number = '6287700002011';
  try {
    const first = await visit('/auth/google');
    const target = new URL(first.location);
    assert.equal(target.origin, 'https://accounts.google.com');
    assert.equal(target.searchParams.get('redirect_uri'), 'https://bot.toko.test/auth/google/balik');
    assert.equal(target.searchParams.get('code_challenge_method'), 'S256');

    for (const bad of [{ change: { aud: 'lain' } }, { change: { nonce: 'lain' } }, { change: { email_verified: false } }, { change: { exp: 1 } }, { change: { iss: 'https://jahat.test' } }, { dropCookie: true }]) {
      const res = await google({ sub: 'g-1', email: 'budi@contoh.test', ...bad });
      assert.equal(res.location, '/app#/masuk/gagal', JSON.stringify(bad));
      assert.equal(session(res), undefined);
    }
    const signed = await google({ sub: 'g-1', email: 'budi@contoh.test' });
    assert.equal(signed.location, '/app#/beranda');
    assert.equal(requests.at(-1).url, 'https://oauth2.googleapis.com/token');
    assert.ok(requests.at(-1).body.get('code_verifier'));

    // Akun baru belum punya nomor: tidak bisa membuat bot sampai OTP benar.
    const call = web.client('10.0.1.11');
    const headers = { cookie: session(signed) };
    const state = await call('/api/bot', undefined, headers);
    assert.deepEqual([state.json.nomor, state.json.akun.email], ['', 'budi@contoh.test']);
    assert.equal((await call('/api/mulai', { nomor: number, paket: 'trial' }, headers)).status, 403);
    const old = web.client('10.0.1.12');
    await old.login(number);
    await old('/api/akun/username', { username: 'pemiliklama' });
    jbMainSent.length = 0;
    await call('/api/otp', { nomor: number }, headers);
    await sleep(5);
    if (!jbMainSent.length) assert.fail('kode OTP tidak dikirim');
    const kode = jbMainSent[0].content.text.match(/\*(\d{6})\*/)[1];
    assert.equal((await call('/api/hubungkan-nomor', { nomor: number, kode: kode === '000000' ? '000001' : '000000' }, headers)).status, 401);
    const linked = await call('/api/hubungkan-nomor', { nomor: number, kode }, headers);
    assert.deepEqual([linked.json.akun.username, linked.json.akun.email, linked.json.nomor], ['pemiliklama', 'budi@contoh.test', number], 'digabung ke akun lama milik nomor itu');
    const again = await google({ sub: 'g-1', email: 'budi@contoh.test' });
    assert.equal((await web.client('10.0.1.13')('/api/bot', undefined, { cookie: session(again) })).json.nomor, number);

    // Google yang sama tidak bisa dipasang ke akun lain.
    const third = web.client('10.0.1.14');
    const login = await third.login('6287700002012');
    const mine = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await google({ sub: 'g-1', email: 'budi@contoh.test', cookie: mine, path: '/auth/google?hubungkan=1' })).location, '/app#/masuk/dipakai');
    assert.equal((await google({ sub: 'g-2', email: 'ani@contoh.test', cookie: mine, path: '/auth/google?hubungkan=1' })).location, '/app#/beranda');
    assert.equal((await third('/api/akun/lepas-google', {})).json.akun.google, false);
  } finally {
    Object.assign(config.jadibot.web, saved);
    await web.close();
  }
});

await test('panel web 3: aturan bot, cadangan, siaran, sewa, reaksi, dan kendali', async () => {
  freeJbSlots();
  const { exposeSocket } = await import('../src/services/jadibot/baileysFactory.js');
  const { runBotCare } = await import('../src/services/jadibot/jagaBot.js');
  const { readRules, saveRules } = await import('../src/services/jadibot/aturanBot.js');
  const png = (await import('../src/services/qrImage.js')).renderQrPng('gambar', { width: 64 });
  const pins = ['https://i.pinimg.com/a.png', 'https://jahat.test/b.png'];
  const fetched = [];
  const web = await openJbWeb({ fetcher: async (url) => { fetched.push(String(url)); return String(url).includes('siputzx') ? new Response(JSON.stringify({ data: pins.map((image_url) => ({ image_url })) })) : new Response(png); } });
  const number = '6287700002021';
  const grup = '120363000000002021@g.us';
  const realDelay = config.jadibot.web.jedaSiaran;
  const realQuota = config.jadibot.kuotaHarian;
  config.jadibot.web.jedaSiaran = 0;
  try {
    const call = web.client('10.0.1.21');
    await call.login(number);
    await call('/api/mulai', { nomor: number, paket: 'trial', nama: 'Bot Uji' });
    const sock = web.fake.created.at(-1);
    const calls = [];
    const log = (name, result) => async (...args) => { calls.push([name, ...args]); return result; };
    const raw = {
      user: { id: `${number}:1@s.whatsapp.net` }, groupFetchAllParticipating: async () => ({ [grup]: { subject: 'Uji', participants: [] } }), groupLeave: log('keluar'), rejectCall: log('tolak'), readMessages: log('baca'),
      updateProfileStatus: log('bio'), logout: log('logout'), newsletterMetadata: log('saluran', { id: '1@newsletter' }), newsletterReactMessage: log('reaksi'), groupAcceptInvite: log('masuk', grup)
    };
    web.manager.sockets.get(number).socket = exposeSocket(raw, sock);
    assert.equal((await call('/api/atur/siaran', { nomor: number, teks: 'x', grup: [grup] })).status, 400, 'bot belum menyala');
    sock.emit('open');
    await sleep(20);
    const ask = async (text, jid = '628555000111@s.whatsapp.net', fromMe = false) => {
      sock.sent.length = 0;
      sock.emit('message', { key: { remoteJid: jid, fromMe, id: `P${Math.random()}` }, message: { conversation: text } });
      await sleep(60);
      return JSON.stringify(sock.sent);
    };

    // Perintah mati, mode, larangan, dan kuota hanya berlaku untuk orang lain.
    let atur = (await call(`/api/atur?nomor=${number}`)).json;
    assert.ok(atur.perintah.length > 50);
    atur = (await call('/api/atur/perintah', { nomor: number, mati: ['sticker', 'menu', 'tidakada'] })).json;
    assert.deepEqual(atur.perintah.filter((item) => !item.aktif).map((item) => item.cmd), ['sticker'], 'menu tidak bisa dimatikan');
    assert.match(await ask('.stiker'), /sedang dimatikan/, 'nama lain perintah ikut mati');
    assert.doesNotMatch(await ask('.stiker', `${number}@s.whatsapp.net`), /sedang dimatikan/);
    await call('/api/atur/perintah', { nomor: number, mati: [] });
    await call('/api/atur/pesan', { nomor: number, pribadi: 'Khusus chat {botname}', grup: 'Masuk grup dulu ya {user}, kata {botname} {aneh}' });
    await call('/api/atur/aturan', { nomor: number, ...atur.aturan, mode: 'grup', prefix: '.', antiCall: true, autoRead: true, autoBio: true });
    assert.match(await ask('!menu', '628555000112@s.whatsapp.net'), /Masuk grup dulu ya Kak, kata Bot Uji \{aneh\}/);
    assert.ok(calls.some(([name]) => name === 'baca'), 'auto read');
    sock.emit('call', { id: 'c1', from: '628@s.whatsapp.net', status: 'offer' });
    assert.ok(calls.some(([name]) => name === 'tolak'), 'anti call');
    assert.equal((await call('/api/atur/aturan', { nomor: number, ...atur.aturan, mode: 'bebas', prefix: '.' })).status, 400);
    await call('/api/atur/aturan', { nomor: number, ...atur.aturan, mode: 'semua', prefix: '.' });
    await call('/api/atur/larang', { nomor: number, target: '628555000113' });
    assert.equal(await ask('.menu', '628555000113@s.whatsapp.net'), '[]', 'nomor terlarang tidak dibalas');
    config.jadibot.kuotaHarian = 1;
    assert.match(await ask('.menu', '628555000114@s.whatsapp.net'), /Kuota harian/);
    config.jadibot.kuotaHarian = realQuota;

    // Identitas: watermark sendiri baru dipakai setelah trial selesai.
    await call('/api/atur/identitas', { nomor: number, nama: 'Bot Uji', footer: 'Toko Uji', pack: 'Pack Uji', pembuat: '' });
    assert.equal(brandFor(db.getJbInstance(number)).watermark, config.bot.name);
    assert.deepEqual([brandFor({ ...db.getJbInstance(number), status: 'ACTIVE', plan: 'mingguan' })].map((item) => [item.footer, item.watermark, item.watermarkAuthor]), [['Toko Uji', 'Pack Uji', 'Bot Uji']]);

    // Gambar menu sendiri, termasuk dari Pinterest.
    assert.equal((await call(`/api/gambar-bot?nomor=${number}`, Buffer.from('bukan gambar'))).status, 400);
    assert.ok((await call(`/api/gambar-bot?nomor=${number}`, png)).json.gambar > 0);
    assert.match((await call(`/api/gambar-bot?nomor=${number}`)).headers.get('content-type'), /^image\//);
    assert.deepEqual((await call('/api/pinterest?cari=kucing')).json, [pins[0]]);
    fetched.length = 0;
    for (const url of ['https://jahat.test/x.png', 'https://i.pinimg.com.jahat.test/x.png', 'http://127.0.0.1/']) assert.equal((await call('/api/atur/pinterest', { nomor: number, url })).status, 400);
    assert.equal(fetched.length, 0, 'alamat lain tidak pernah dibuka server');

    // Cadangan: bolak-balik, lalu berkas rusak tidak mengubah apa pun.
    await call('/api/grup-simpan', { nomor: number, grup, bagian: 'kata', isi: { kata: 'jelek' } });
    await call('/api/grup-fitur', { nomor: number, grup, fitur: 'antilink', nyala: true });
    const backup = (await call(`/api/cadangan?nomor=${number}`)).json;
    assert.ok(!JSON.stringify(backup).includes('creds'));
    await call('/api/atur/reset', { nomor: number });
    assert.deepEqual(readRules(number).larang, []);
    await call('/api/grup-fitur', { nomor: number, grup, fitur: 'antilink', nyala: false });
    assert.equal((await call('/api/atur/pulihkan', { nomor: number, data: backup })).status, 200);
    assert.deepEqual(readRules(number).larang, ['628555000113']);
    assert.equal((await call(`/api/grup/detail?nomor=${number}&grup=${grup}`)).json.aktif.antilink, true);
    const broken = structuredClone(backup);
    broken.larang = [];
    broken.identitas.nama = 'Nama Lain';
    broken.grup[grup].jeda = -5;
    assert.match((await call('/api/atur/pulihkan', { nomor: number, data: broken })).json.error, /tidak ada yang berubah/);
    assert.equal(db.getJbInstance(number).botName, 'Bot Uji');
    assert.equal((await call('/api/atur/pulihkan', { nomor: number, data: { jenis: 'lain' } })).status, 400);

    // Siaran, reaksi, dan sewa.
    await call('/api/media', png);
    sock.sent.length = 0;
    assert.equal((await call('/api/atur/siaran', { nomor: number, teks: 'Halo', media: true, grup: [grup, 'lain@g.us'] })).status, 200);
    await sleep(30);
    assert.deepEqual([sock.sent.length, sock.sent[0].jid, sock.sent[0].options.groupStatus], [1, grup, true]);
    assert.equal((await call(`/api/atur?nomor=${number}`)).json.siaran[0].ok, 1);
    for (let i = 0; i < 4; i += 1) { await call('/api/atur/siaran', { nomor: number, teks: 'lagi', grup: [grup] }); await sleep(20); }
    assert.equal((await call('/api/atur/siaran', { nomor: number, teks: 'keenam', grup: [grup] })).status, 429);
    await call('/api/atur/reaksi', { nomor: number, link: 'https://whatsapp.com/channel/0029VaAbc/77', emoji: '❤️' });
    assert.deepEqual(calls.at(-1), ['reaksi', '1@newsletter', '77', '❤️']);
    assert.equal((await call('/api/atur/reaksi', { nomor: number, link: 'https://whatsapp.com/channel/0029VaAbc/77', emoji: 'teks' })).status, 400);
    await call('/api/atur/sewa', { nomor: number, link: 'https://chat.whatsapp.com/AbCdEfGhIjKl', hari: 3 });
    await runBotCare(web.manager);
    assert.ok(readRules(number).sewa[grup], 'belum habis');
    saveRules(number, { sewa: { [grup]: { nama: 'Uji', sampai: Date.now() - 1 } } });
    await runBotCare(web.manager);
    assert.ok(calls.some(([name, jid]) => name === 'keluar' && jid === grup));
    assert.deepEqual(readRules(number).sewa, {});

    // Kendali: restart memakai sesi yang sama, logout menghapusnya tanpa menghapus paket.
    web.manager.store.ensureSessionDir(number);
    fs.writeFileSync(`${web.manager.store.sessionDir(number)}/creds.json`, '{}');
    const created = web.fake.created.length;
    assert.equal((await call('/api/restart', { nomor: number })).status, 200);
    assert.equal(web.fake.created.length, created + 1);
    web.fake.created.at(-1).emit('open');
    await sleep(20);
    const listed = (await call('/api/daftar-bot')).json.find((item) => item.nama === 'Bot Uji');
    assert.equal(listed.nomor, '6287****2021', 'nomor disamarkan');
    assert.ok((await call(`/api/log?nomor=${number}`)).json.some((item) => /dinyalakan ulang/.test(item.pesan)));
    assert.equal((await call('/api/hapus-bot', { nomor: number })).status, 400, 'masa aktif masih berjalan');
    assert.equal((await call('/api/putuskan', { nomor: number })).json.bot[0].status, 'belum-tertaut');
    db.setJbInstance(number, { expiresAt: 1, status: 'EXPIRED' });
    assert.deepEqual((await call('/api/hapus-bot', { nomor: number })).json.bot, []);
    const other = web.client('10.0.1.22');
    await other.login('6287700002022');
    for (const path of ['atur', 'log', 'cadangan', 'gambar-bot', 'grup']) assert.equal((await other(`/api/${path}?nomor=${number}`)).status, 404, path);
  } finally {
    config.jadibot.web.jedaSiaran = realDelay;
    config.jadibot.kuotaHarian = realQuota;
    await web.manager.closeAll();
    await web.close();
  }
});

await test('panel web 4: waktu sholat dan pengingatnya', async () => {
  const { waktuSholat, jamKota, DAFTAR_KOTA } = await import('../src/services/waktuSholat.js');
  const { runBotCare } = await import('../src/services/jadibot/jagaBot.js');
  const { saveRules } = await import('../src/services/jadibot/aturanBot.js');
  const menit = (jam) => Number(jam.slice(0, 2)) * 60 + Number(jam.slice(3));
  // Pembanding: jadwal Jakarta 2 Januari dan 21 Juni, toleransi 3 menit.
  for (const [at, jadwal] of [[Date.UTC(2027, 0, 2, 3), ['04:18', '11:58', '15:24', '18:12', '19:27']], [Date.UTC(2027, 5, 21, 3), ['04:39', '11:57', '15:18', '17:50', '19:05']]]) {
    waktuSholat('Jakarta', at).forEach((item, index) => assert.ok(Math.abs(menit(jamKota('Jakarta', item.at)) - menit(jadwal[index])) <= 3, `${item.nama} ${jamKota('Jakarta', item.at)}`));
  }
  for (const kota of DAFTAR_KOTA) assert.equal(waktuSholat(kota).every((item, index, list) => Number.isFinite(item.at) && (!index || item.at > list[index - 1].at)), true, kota);
  const number = '6287700002031';
  db.setJbInstance(number, { number, ownerJid: `${number}@s.whatsapp.net`, status: 'ACTIVE', plan: 'mingguan', expiresAt: Date.now() + 9e9 });
  saveRules(number, { sholat: { aktif: true, kota: 'Jayapura', grup: ['1@g.us'] } });
  const sentTo = [];
  const manager = { sockets: new Map([[number, { key: number, ready: true, socket: { sendMessage: async (jid, { text }) => { sentTo.push([jid, text]); } } }]]) };
  const dzuhur = waktuSholat('Jayapura')[1].at;
  for (const offset of [-6 * 60_000, -5 * 60_000, -5 * 60_000 + 30_000, 1000, 31_000, 10 * 60_000]) await runBotCare(manager, dzuhur + offset);
  assert.equal(sentTo.length, 2, JSON.stringify(sentTo));
  assert.match(sentTo[0][1], /5 menit lagi waktu \*Dzuhur\* untuk \*Jayapura\*/);
  assert.match(sentTo[1][1], /Sudah masuk waktu \*Dzuhur\*/);
  db.setJbInstance(number, { expiresAt: 0, status: 'EXPIRED' });
});

await test('panel web 5: admin terbatas, peran, dan blokir akun', async () => {
  const web = await openJbWeb();
  const number = '6287700002041';
  try {
    const [owner, admin] = [web.client('10.0.1.41'), web.client('10.0.1.42')];
    await owner.login(config.owner.numbers[0]);
    await admin.login(number);
    assert.equal((await admin('/api/admin')).status, 403);
    const { id } = (await owner('/api/admin')).json.akun.find((item) => item.nomor === number);
    await owner('/api/admin/peran', { id, admin: true });
    const view = (await admin('/api/admin')).json;
    assert.equal(view.owner, false);
    assert.ok(view.akun.every((item) => !item.nomor || item.nomor.includes('*')) && view.akun.every((item) => !item.email), 'admin melihat nomor samaran');
    for (const name of ['harga', 'voucher', 'peran', 'hentikan']) assert.equal((await admin(`/api/admin/${name}`, { id, admin: true, nomor: number })).status, 403, name);
    const ownerId = (await owner('/api/admin')).json.akun.find((item) => item.peran === 'owner').id;
    assert.equal((await admin('/api/admin/blokir', { id: ownerId, blokir: true })).status, 400);
    await owner('/api/admin/peran', { id, admin: false });
    await owner('/api/admin/blokir', { id, blokir: true });
    assert.equal((await admin('/api/bot')).status, 401, 'sesi akun yang diblokir langsung berakhir');
    assert.equal((await web.client('10.0.1.43')('/api/otp', { nomor: number })).status, 403);
    await owner('/api/admin/blokir', { id, blokir: false });
    await admin.login(number).catch(() => null);
    assert.equal((await owner('/api/admin')).json.harian.length, 7);
  } finally {
    await web.close();
  }
});

await test('panel web 6: Anti Audio HF menindak audio melengking saja', async () => {
  const { execFileSync } = await import('node:child_process');
  const { isPiercing, loudestHigh, measureAudio } = await import('../src/services/audioTajam.js');
  const { clearSoundHistory, findSound, soundHistory } = await import('../src/services/penjagaAudio.js');
  const { updateExtra } = await import('../src/services/penjagaGrup.js');
  const rate = 32_000;
  const tone = (parts, seconds = 2) => Int16Array.from({ length: rate * seconds }, (_, i) => 32_767 * parts.reduce((sum, [hz, gain]) => sum + gain * Math.sin((2 * Math.PI * hz * i) / rate), 0));
  const check = (parts) => isPiercing(loudestHigh(tone(parts)));
  assert.equal(check([[13_000, 0.6]]), true);
  assert.equal(check([[300, 0.6], [2500, 0.2]]), false, 'suara biasa');
  assert.equal(check([[200, 0.8], [9000, 0.18]]), false, 'musik keras dengan simbal');
  assert.equal(check([[13_000, 0.02]]), false, 'melengking tetapi pelan');
  const mixed = tone([[300, 0.3]], 6);
  mixed.set(tone([[12_000, 0.7]], 1), rate * 4);
  const found = loudestHigh(mixed);
  assert.equal(isPiercing(found) && found.detik >= 4 && found.detik < 5, true, 'lengkingan di tengah audio tetap ditemukan');
  assert.equal(isPiercing(loudestHigh(new Int16Array(10))), false);
  assert.ok(findSound({ audioStickerMessage: { message: { stickerMessage: { audioMessage: { url: 'x' } } } } }));
  assert.equal(findSound({ stickerMessage: {} }), null);

  let sharp;
  try {
    sharp = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=13000:d=2', '-af', 'volume=12dB', '-c:a', 'libopus', '-f', 'ogg', 'pipe:1'], { maxBuffer: 1e7 });
  } catch {
    return; // Tanpa FFmpeg, bagian berikut tidak bisa diuji.
  }
  assert.equal(isPiercing(await measureAudio(sharp)), true);
  db.setGroup(GROUP_JID, {});
  // Grup ini dipakai tes lain; Anti spam yang masih menyala bisa mencegat pesan lebih dulu.
  updateExtra(GROUP_JID, { antispam: false, antitagsw: false, antijudol: false });
  const savedHistory = soundHistory();
  clearSoundHistory();
  const calls = [];
  const send = async (options, text, message, buffer) => {
    const start = sent.length;
    const ctx = makeGroupCtx(options);
    ctx.sock = { user: { id: GROUP_BOT }, sendMessage: async (to, payload) => calls.push(payload), groupParticipantsUpdate: async () => {} };
    ctx.message = { key: { id: 'hf' }, message: message || { conversation: text } };
    ctx.downloadMedia = async () => buffer;
    await plugins.groupExtra.onMessage(ctx, { text });
    return allTextSince(start);
  };
  const admin = { sender: GROUP_ADMIN, admin: true };
  const voice = { audioMessage: { mimetype: 'audio/ogg' } };
  const settle = async (count) => { for (let i = 0; i < 100 && soundHistory().length < count; i += 1) await sleep(30); await sleep(20); };
  await send({}, '', voice, sharp);
  await sleep(50);
  assert.equal(soundHistory().length, 0, 'mati sebelum dinyalakan');
  assert.match(await send(admin, '!antiaudiohf on'), /aktif/);
  assert.match(await send(admin, '!antiaudiohf batas 5'), /antara -40 dan -6/);
  assert.match(await send(admin, '!antiaudiohf batas -20'), /-20 dB/);
  await send({}, '', voice, sharp);
  await settle(1);
  assert.ok(calls.some((item) => item.delete), 'audio dihapus');
  assert.equal(soundHistory()[0].keputusan, 'dihapus');
  await send({}, '', voice, Buffer.from('bukan audio'));
  await settle(2);
  assert.equal(soundHistory()[0].keputusan, 'gagal', 'berkas rusak dicatat, tidak ditindak');
  calls.length = 0;
  await send(admin, '', voice, sharp);
  await sleep(50);
  assert.equal(calls.length, 0, 'admin tidak diperiksa');
  assert.match(await send(admin, '!antiaudiohf riwayat'), /dihapus/);
  updateExtra(GROUP_JID, { antiaudiohf: false });
  db.setSetting('audiohf.riwayat', savedHistory);
  db.setGroup(GROUP_JID, {});
});

await test('panel web 7: Top Global, tema per grup, dan halaman webnya', async () => {
  const { TEMA, renderChampions } = await import('../src/services/kartuJuara.js');
  const { globalRanking } = await import('../src/plugins/profile.js');
  const { getDatabase } = await import('../src/migrasi/compat/lib/database.js');
  const { runInScope } = await import('../src/services/scope.js');
  const { recordActivity } = await import('../src/services/groupSecurity.js');
  const number = '6287700002061';
  const store = (fn) => runInScope({ key: number }, fn);
  store(() => {
    for (const [id, name, exp, koin] of [['6281200000001', 'Budi', 95_000, 5], ['6281200000002', 'Ani', 125_000, 900], ['6281200000003', '', 15_000, 0]]) getDatabase().setUser(`${id}@s.whatsapp.net`, { name, exp, koin });
    for (const jid of ['11@g.us', '22@g.us']) for (let i = 0; i < 3; i += 1) recordActivity(jid, '6281200000001');
    recordActivity('22@g.us', '6281200000009');
    assert.deepEqual(globalRanking('level').map((item) => [item.nama, item.nilai]), [['Ani', 'Level 13'], ['Budi', 'Level 10'], ['6281****003', 'Level 2']]);
    assert.deepEqual(globalRanking('chat').map((item) => [item.nama, item.nilai]), [['Budi', '6 pesan'], ['6281****009', '1 pesan']], 'pesan dijumlahkan dari semua grup');
    assert.equal(globalRanking('koin').length, 2);
  });
  assert.equal(globalRanking('level').some((item) => item.nama === 'Ani' && item.nilai === 'Level 13'), false, 'data jadibot tidak bercampur dengan bot utama');

  const card = await renderChampions({ tema: 'tidak-ada', judul: 'Uji', ket: '', pemain: [{ nama: '🔥'.repeat(40), nilai: 'x'.repeat(80) }] });
  if (card) {
    assert.deepEqual([card[0], card[1]], [0xff, 0xd8]);
    const sizes = new Set();
    for (const tema of Object.keys(TEMA)) sizes.add((await renderChampions({ tema, judul: 'Uji', ket: tema, pemain: [{ nama: 'A', nilai: '1' }] })).length);
    assert.equal(sizes.size, Object.keys(TEMA).length, 'setiap tema berbeda');
  }
  db.setGroup(GROUP_JID, {});
  const run = async (options, text) => {
    const start = sent.length;
    await plugins.profile.onMessage(makeGroupCtx(options), { text });
    return allTextSince(start);
  };
  assert.match(await run({}, '!temajuara api'), /khusus admin/);
  assert.match(await run({ sender: GROUP_ADMIN, admin: true }, '!temajuara api'), /Api/);
  assert.match(await run({}, '!temajuara'), /Tema grup ini: \*api\*/);

  const web = await openJbWeb();
  try {
    const call = web.client('10.0.1.61');
    const image = await call('/tema-juara?tema=api');
    assert.equal(image.status, card ? 200 : 404);
    assert.equal((await call('/tema-juara?tema=__proto__')).status, 404);
    await call.login(number);
    db.setJbInstance(number, { number, ownerJid: `${number}@s.whatsapp.net`, status: 'PENDING' });
    store(() => db.setSetting('audiohf.riwayat', [{ at: 1, grup: '11@g.us', db: -12, keputusan: 'dihapus' }]));
    assert.equal((await call(`/api/audio-hf?nomor=${number}`)).json[0].db, -12);
    assert.equal((await call('/api/audio-hf?nomor=6287700002062')).status, 404);
  } finally {
    await web.close();
    db.setGroup(GROUP_JID, {});
  }
});

await test('panel web 8: login Google tanpa Client Secret memeriksa tanda tangan Google', async () => {
  const http = await import('node:http');
  const saved = { ...config.jadibot.web };
  Object.assign(config.jadibot.web, { googleId: 'klien-uji', googleSecret: '', url: 'https://bot.toko.test' });
  const pair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const [asli, palsu] = [pair(), pair()];
  const jwk = { ...asli.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
  const fetched = [];
  const web = await openJbWeb({ fetcher: async (url) => { fetched.push(url); return new Response(JSON.stringify({ keys: [jwk] })); } });
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const sign = (claims, { key = asli.privateKey, header = { alg: 'RS256', kid: 'k1' } } = {}) => {
    const body = `${b64(header)}.${b64(claims)}`;
    return `${body}.${header.alg === 'none' ? '' : crypto.sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
  };
  const request = (method, path, { cookie = '', form = null } = {}) => new Promise((resolve) => {
    const req = http.request(`${web.base}${path}`, { method, headers: { cookie, origin: 'https://accounts.google.com', 'content-type': 'application/x-www-form-urlencoded' } }, (res) => res.resume().on('end', () => resolve({ status: res.statusCode, location: res.headers.location || '', raw: res.headers['set-cookie'] || [] })));
    req.end(form ? new URLSearchParams(form).toString() : undefined);
  });
  const attempt = async ({ change = {}, options = {}, tamper = null, dropCookie = false } = {}) => {
    const start = await request('GET', '/auth/google');
    const target = new URL(start.location);
    let token = sign({ sub: 'g-langsung', email: 'cici@contoh.test', email_verified: true, aud: 'klien-uji', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600, nonce: target.searchParams.get('nonce'), ...change }, options);
    if (tamper) token = tamper(token);
    const res = await request('POST', '/auth/google/balik', { cookie: dropCookie ? '' : start.raw[0].split(';')[0], form: { state: target.searchParams.get('state'), id_token: token } });
    return { ...res, target, startCookie: start.raw[0], signedIn: res.raw.some((item) => item.startsWith('jb_web=')) };
  };
  try {
    const ok = await attempt();
    assert.deepEqual(['response_type', 'response_mode'].map((key) => ok.target.searchParams.get(key)), ['id_token', 'form_post']);
    assert.match(ok.startCookie, /SameSite=None; Secure/, 'cookie harus ikut terkirim saat Google mengirim formulir');
    assert.deepEqual([ok.status, ok.location, ok.signedIn], [303, '/app#/beranda', true]);
    const forged = [
      { options: { key: palsu.privateKey } },
      { options: { header: { alg: 'none', kid: 'k1' } } },
      { options: { header: { alg: 'RS256', kid: 'lain' } } },
      { tamper: (token) => { const parts = token.split('.'); return [parts[0], b64({ ...JSON.parse(Buffer.from(parts[1], 'base64url')), sub: 'korban' }), parts[2]].join('.'); } },
      { tamper: () => 'bukan.token' },
      { change: { aud: 'aplikasi-lain' } }, { change: { nonce: 'lama' } }, { change: { exp: 1 } }, { change: { email_verified: false } }, { dropCookie: true }
    ];
    for (const item of forged) {
      const res = await attempt(item);
      assert.deepEqual([res.location, res.signedIn], ['/app#/masuk/gagal', false], JSON.stringify(item));
    }
    assert.ok(fetched.every((url) => url === 'https://www.googleapis.com/oauth2/v3/certs') && fetched.length <= 2, 'kunci Google disimpan, tidak diambil terus');
  } finally {
    Object.assign(config.jadibot.web, saved);
    await web.close();
  }
});

await test('panel web 9: Client Secret yang salah tidak menggagalkan login Google', async () => {
  const http = await import('node:http');
  const saved = { ...config.jadibot.web };
  Object.assign(config.jadibot.web, { googleId: 'klien-uji', googleSecret: 'milik-client-lain', url: 'https://bot.toko.test' });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  let exchanges = 0;
  const web = await openJbWeb({ fetcher: async (url) => {
    if (url.endsWith('/certs')) return new Response(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] }));
    exchanges += 1;
    return new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401 });
  } });
  const request = (method, path, { cookie = '', form = null } = {}) => new Promise((resolve) => {
    const req = http.request(`${web.base}${path}`, { method, headers: { cookie } }, (res) => res.resume().on('end', () => resolve({ location: res.headers.location, cookies: (res.headers['set-cookie'] || []).map((item) => item.split(';')[0]) })));
    req.end(form ? new URLSearchParams(form).toString() : undefined);
  });
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  try {
    const call = web.client('10.0.1.91');
    const mine = (await call.login('6287700002091')).headers.get('set-cookie').split(';')[0];
    // Dimulai dari "Hubungkan Google" di Profil; tujuan itu harus tetap diingat saat diulang.
    const start = await request('GET', '/auth/google?hubungkan=1', { cookie: mine });
    const first = new URL(start.location);
    assert.equal(first.searchParams.get('response_type'), 'code');
    const again = await request('GET', `/auth/google/balik?code=abc&state=${first.searchParams.get('state')}`, { cookie: start.cookies[0] });
    const second = new URL(again.location);
    assert.deepEqual([second.origin, second.searchParams.get('response_type'), second.searchParams.get('prompt')], ['https://accounts.google.com', 'id_token', null]);
    const body = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ sub: 'g-9', email: 'didi@contoh.test', email_verified: true, aud: 'klien-uji', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600, nonce: second.searchParams.get('nonce') })}`;
    const done = await request('POST', '/auth/google/balik', { cookie: again.cookies[0], form: { state: second.searchParams.get('state'), id_token: `${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}` } });
    assert.equal(done.location, '/app#/beranda');
    assert.equal((await call('/api/bot')).json.akun.email, 'didi@contoh.test', 'terhubung ke akun yang memulai');
    assert.equal(new URL((await request('GET', '/auth/google')).location).searchParams.get('response_type'), 'id_token', 'Secret yang ditolak tidak dicoba lagi');
    assert.equal(exchanges, 1);
  } finally {
    Object.assign(config.jadibot.web, saved);
    await web.close();
  }
});

await test('panel web 10: penyimpanan MySQL menjaga data dan tidak menimpa milik bot lain', async () => {
  const { createMysqlStore, fromRows, parseMysqlUrl, toRows } = await import('../src/services/mysqlStore.js');
  assert.deepEqual(parseMysqlUrl('jdbc:mysql://u1_a:p%40%2Fx@10.0.0.2:3307/s1_bot'), { host: '10.0.0.2', port: 3307, user: 'u1_a', password: 'p@/x', database: 's1_bot' });
  for (const bad of ['http://a/b', 'mysql://host', 'bukan alamat']) assert.throws(() => parseMysqlUrl(bad), undefined, bad);
  const empty = () => ({ users: {}, settings: {}, orders: {} });
  const sample = { _meta: { id: 'A', revisi: 1 }, users: { '1@s': { nama: "Bot 🔥 'x\"" } }, settings: { 'web.akun': { a1: { nomor: '62' } }, lain: [1, 2] }, orders: {} };
  const { _meta, ...content } = sample;
  assert.deepEqual(fromRows(toRows(sample), empty()), content, 'bolak-balik tanpa berubah');

  const table = new Map();
  const state = { down: false, lock: 1 };
  const connect = async () => {
    if (state.down) throw Object.assign(new Error('mati'), { code: 'ECONNREFUSED' });
    return {
      async query(input, [values] = []) {
        const sql = input.sql || input;
        if (state.down) throw new Error('putus');
        if (sql.includes('GET_LOCK')) return [[{ dapat: state.lock }]];
        if (sql.startsWith('SELECT')) return [[...table].map(([key, json]) => [...key.split('|'), json])];
        if (sql.startsWith('INSERT')) for (const [group, key, json] of values) table.set(`${group}|${key}`, json);
        if (sql.startsWith('DELETE')) for (const [group, key] of values) table.delete(`${group}|${key}`);
        return [{}];
      },
      beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, end: async () => {}
    };
  };
  const messages = [];
  const make = () => createMysqlStore({ url: 'mysql://u:p@h/db', filesDir: 'data/tidak-ada', connect, log: (text) => messages.push(text) });
  const session = async (local, options = {}) => {
    const store = make();
    const restored = await store.start(local, { fresh: false, empty: empty(), ...options });
    const data = restored || local;
    store.watch(() => data);
    await options.edit?.(data);
    await store.close();
    return { restored, store };
  };
  await session(sample, { edit: (data) => { data._meta.revisi = 2; } });
  assert.ok(table.has('akun|a1') && table.has('users|1@s'));
  await session({ ...sample, _meta: { id: 'A', revisi: 3 }, users: {} });
  assert.equal(table.has('users|1@s'), false, 'yang dihapus ikut hilang');

  const lost = await session({ _meta: { id: 'B', revisi: 0 }, ...empty() }, { fresh: true });
  assert.deepEqual([lost.restored._meta.id, lost.restored.settings['web.akun'].a1.nomor], ['A', '62'], 'berkas lokal hilang: dipulihkan');
  const older = await session({ ...sample, _meta: { id: 'A', revisi: 1 } });
  assert.deepEqual(older.restored.users, {}, 'MySQL lebih baru daripada berkas lama');
  const before = JSON.stringify([...table]);
  const other = await session({ _meta: { id: 'C', revisi: 99 }, ...empty(), users: { z: {} } });
  assert.match(other.store.status.masalah, /milik bot lain/);
  assert.equal(JSON.stringify([...table]), before, 'data bot lain tidak disentuh');

  // MySQL mati saat start, lalu hidup: perubahan tetap terkirim, data asing tetap aman.
  state.down = true;
  await session({ ...sample, _meta: { id: 'A', revisi: 9 } }, { edit: () => { state.down = false; } });
  assert.ok(table.has('users|1@s'));
  const saved = JSON.stringify([...table]);
  state.down = true;
  await session({ _meta: { id: 'D', revisi: 50 }, ...empty() }, { fresh: true, edit: () => { state.down = false; } });
  assert.equal(JSON.stringify([...table]), saved, 'pemasangan baru tidak menimpa data lama');
  state.lock = 0;
  assert.match((await session({ ...sample })).store.status.masalah, /dipakai bot lain/);
  assert.ok(messages.every((text) => !text.includes(':p@')), 'kata sandi tidak pernah dicatat');
});

await test('panel web 11: daftar pembeli menjumlahkan paket dan toko', async () => {
  const web = await openJbWeb();
  const number = '6287700002101';
  try {
    db.addJbOrder({ id: 'JB-BELI-1', type: 'bot', ownerJid: `${number}@s.whatsapp.net`, number, paket: 'mingguan', harga: 15_000, method: 'auto', status: 'PAID', paidAt: 5 });
    db.addJbOrder({ id: 'JB-BELI-2', type: 'bot', ownerJid: `${number}@s.whatsapp.net`, number, paket: 'mingguan', harga: 99_000, method: 'auto', status: 'EXPIRED' });
    db.addOrder({ refId: 'TK-1', jid: `${number}@s.whatsapp.net`, itemName: 'Pulsa', price: 5000, quantity: 2, status: 'completed', createdAt: 9 });
    db.addOrder({ refId: 'TK-2', jid: `${number}@s.whatsapp.net`, itemName: 'Batal', price: 7000, quantity: 1, status: 'failed' });
    const buyer = web.client('10.0.1.101');
    await buyer.login(number);
    await buyer('/api/akun/username', { username: 'pembeli1' });
    assert.equal((await buyer('/api/admin')).status, 403);
    const owner = web.client('10.0.1.102');
    await owner.login(config.owner.numbers[0]);
    const view = (await owner('/api/admin')).json;
    const row = view.pembeli.find((item) => item.nomor === number);
    assert.deepEqual([row.nama, row.jumlah, row.total], ['pembeli1', 2, 25_000], 'hanya yang lunas dihitung');
    assert.deepEqual(row.riwayat.map((item) => item.harga), [10_000, 15_000]);
    assert.equal(view.database.jenis, 'Berkas lokal');
    const { id } = view.akun.find((item) => item.nomor === number);
    await owner('/api/admin/peran', { id, admin: true });
    assert.ok((await buyer('/api/admin')).json.pembeli.every((item) => !/^\d{9,}$/.test(item.nomor) && !item.email), 'admin melihat nomor samaran');
    await owner('/api/admin/peran', { id, admin: false });
  } finally {
    await web.close();
  }
});

await test('cadangan data: arsip bisa dibuka, tanpa rahasia, dan terkirim harian ke owner saja', async () => {
  const { execFileSync } = await import('node:child_process');
  const { autoBackup, buildDataArchive, runAutoBackup, sendBackup, setAutoBackup } = await import('../src/services/cadanganWa.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadangan-'));
  const source = path.join(dir, 'data');
  const long = `${'n'.repeat(95)}.json`;
  fs.mkdirSync(path.join(source, 'jadibot-media/628'), { recursive: true });
  for (const [name, text] of [['migrasi-store-main.json', '{"exp":5}'], ['jadibot-media/628/menu.jpg', 'x'.repeat(1500)], [`jadibot-media/628/${long}`, 'panjang'], ['jadibot.key', 'KUNCI'], ['bot.lock', '1'], ['db.json.tmp', 'x'], ['db.json.corrupt-123', 'x'], ['db.json', 'database lain']]) fs.writeFileSync(path.join(source, name), text);
  db.touchUser('628555000111@s.whatsapp.net');
  const { buffer, files } = buildDataArchive({ dir: source });
  fs.writeFileSync(path.join(dir, 'a.tar.gz'), buffer);
  fs.mkdirSync(path.join(dir, 'hasil'));
  execFileSync('tar', ['-xzf', path.join(dir, 'a.tar.gz'), '-C', path.join(dir, 'hasil')]);
  const names = fs.readdirSync(path.join(dir, 'hasil'), { recursive: true }).filter((name) => /\.\w+$/.test(name)).sort();
  assert.deepEqual(names, ['data/db.json', `data/jadibot-media/628/${long}`, 'data/jadibot-media/628/menu.jpg', 'data/migrasi-store-main.json'].sort());
  assert.equal(files, 4);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'hasil/data/db.json'), 'utf8')).users['628555000111@s.whatsapp.net'], 'database yang sedang dipakai yang ikut');
  assert.equal(fs.readFileSync(path.join(dir, 'hasil/data/jadibot-media/628/menu.jpg'), 'utf8').length, 1500);

  const sent = [];
  const sock = { sendMessage: async (jid, content) => { sent.push({ jid, content }); } };
  const archive = () => ({ buffer, files });
  const at = Date.now() + 1e9;
  const send = (target, options) => sendBackup(target, { ...options, archive });
  setAutoBackup(false);
  assert.equal(await runAutoBackup(sock, { now: at, send }), false, 'mati sampai owner menyalakan');
  setAutoBackup(true);
  await assert.rejects(runAutoBackup({ sendMessage: async () => { throw new Error('putus'); } }, { now: at, send }));
  assert.equal(await runAutoBackup(sock, { now: at + 60_000, send }), false, 'gagal: dicoba lagi sejam kemudian');
  assert.equal(await runAutoBackup(sock, { now: at + 3_700_000, send }), true);
  assert.equal(await runAutoBackup(sock, { now: at + 9_000_000, send }), false, 'sehari sekali');
  assert.deepEqual(sent.map((item) => item.jid), [`${config.owner.numbers[0]}@s.whatsapp.net`]);
  assert.match(sent[0].content.fileName, /^cadangan-akszyn-.*\.tar\.gz$/);
  assert.equal(autoBackup().terakhir, at + 3_700_000);
  setAutoBackup(false);
});

await test('panel web 12: lonceng hanya berisi fitur baru, maintenance, dan pengumuman', async () => {
  const { FITUR_BARU } = await import('../src/pembaruan.js');
  const { getAccess, updateAccess } = await import('../src/services/aksesBot.js');
  const saved = { access: db.getSetting('bot.akses'), news: db.getSetting('jadibot.pengumuman') };
  const DAY = 86_400_000;
  const clock = { at: Date.parse('2027-01-10T05:00:00Z') };
  const web = await openJbWeb({ now: () => clock.at });
  try {
    db.setSetting('jadibot.pengumuman', null);
    updateAccess({ maintenance: '', fitur: [], menu: [] });
    const user = web.client('10.0.1.121');
    await user.login('6287700002121');
    const read = async () => (await user('/api/bot')).json.kabar;
    const fresh = await read();
    assert.deepEqual(fresh.map((item) => item.jenis), FITUR_BARU.map(() => 'fitur'));
    assert.equal(new Set(FITUR_BARU.map((item) => item.id)).size, FITUR_BARU.length);
    assert.ok(FITUR_BARU.every((item) => item.judul && item.isi && !Number.isNaN(Date.parse(item.tanggal))));
    assert.equal((await user('/api/pembaruan')).status, 404, 'catatan perbaikan dari GitHub tidak dibuka lagi');

    updateAccess({ maintenance: 'Ganti server sebentar', fitur: ['sticker'], menu: ['grup'] });
    const closed = (await read()).filter((item) => item.jenis === 'maintenance');
    assert.deepEqual(closed.map((item) => item.isi), ['Ganti server sebentar', 'Menu grup, Fitur sticker. Yang lain tetap bisa dipakai.']);
    updateAccess({ maintenance: 'Pesan lain' });
    assert.notEqual((await read())[0].id, closed[0].id, 'maintenance berikutnya dihitung kabar baru');
    updateAccess({ maintenance: '', fitur: [], menu: [] });
    assert.ok((await read()).every((item) => item.jenis === 'fitur'), 'hilang setelah maintenance selesai');
    assert.equal(getAccess().maintenance, '');
    clock.at += 40 * DAY;
    await user.login('6287700002121');
    assert.deepEqual(await read(), [], 'fitur lama tidak ditampilkan terus');
  } finally {
    db.setSetting('bot.akses', saved.access);
    db.setSetting('jadibot.pengumuman', saved.news);
    await web.close();
  }
});

await test('panel web 13: daftar dengan nama, username, nomor, email, dan lupa kata sandi', async () => {
  const web = await openJbWeb();
  const number = '6287700002131';
  const form = { nama: '  Budi   Santoso ', username: 'budi.baru', nomor: '087700002131', email: 'Budi@Contoh.test', sandi: 'rahasia-baru-1' };
  const lastCode = () => jbMainSent.at(-1).content.text.match(/\*(\d{6})\*/)[1];
  const owned = () => Object.values(db.getSetting('web.akun')).filter((item) => item.nomor === number);
  try {
    const call = web.client('10.0.1.131');
    jbMainSent.length = 0;
    for (const change of [{ nama: 'B' }, { username: '1x' }, { nomor: '12' }, { email: 'bukan-email' }, { email: 'a@b' }, { email: '<b>@x.test' }, { sandi: 'pendek' }, { sandi: 'budi.baru', username: 'budi.baru' }]) {
      assert.equal((await call('/api/daftar', { ...form, ...change })).status, 400, JSON.stringify(change));
    }
    assert.equal(jbMainSent.length, 0, 'kode tidak dikirim bila isian salah');
    assert.equal((await call('/api/daftar', form)).json.nomor, number);
    assert.equal(owned().length, 0, 'akun belum dibuat sebelum nomornya terbukti');
    assert.equal((await call('/api/daftar/selesai', { ...form, kode: '000000' === lastCode() ? '111111' : '000000' })).status, 401);
    assert.equal((await call('/api/daftar/selesai', { ...form, email: 'salah', kode: lastCode() })).status, 400);
    const done = await call('/api/daftar/selesai', { ...form, kode: lastCode() });
    assert.equal(done.status, 200, 'kode tidak hangus karena isian salah');
    assert.deepEqual([done.json.akun.nama, done.json.akun.username, done.json.akun.email, done.json.akun.sandi, done.json.sudahAda], ['Budi Santoso', 'budi.baru', 'budi@contoh.test', true, false]);
    assert.ok(!JSON.stringify(owned()).includes('rahasia-baru-1'));

    for (const siapa of ['budi.baru', 'BUDI@contoh.test', '087700002131']) assert.equal((await web.client('10.0.1.132')('/api/masuk-sandi', { siapa, sandi: 'rahasia-baru-1' })).status, 200, siapa);
    assert.equal((await web.client('10.0.1.132')('/api/masuk-sandi', { siapa: 'budi@contoh.test', sandi: 'salah-sekali' })).status, 401);

    // Email tidak dibuktikan, jadi orang lain yang memakai email sama tidak bisa masuk ke akun ini atau menghalanginya.
    const other = web.client('10.0.1.133');
    const copy = { ...form, nomor: '087700002132', username: 'penyalin', sandi: 'sandi-penyalin' };
    assert.equal((await other('/api/daftar', { ...copy, username: 'BUDI.baru' })).status, 400, 'username tidak boleh kembar');
    await other('/api/daftar', copy);
    await other('/api/daftar/selesai', { ...copy, kode: lastCode() });
    const byEmail = async (sandi) => (await web.client('10.0.1.134')('/api/masuk-sandi', { siapa: 'budi@contoh.test', sandi })).json.akun.username;
    assert.deepEqual([await byEmail('rahasia-baru-1'), await byEmail('sandi-penyalin')], ['budi.baru', 'penyalin']);

    // Mendaftar lagi dengan nomor yang sama tidak menimpa data lama.
    const web2 = await openJbWeb();
    try {
      const again = web2.client('10.0.1.135');
      const change = { ...form, nama: 'Orang Lain', username: 'lain.lagi', sandi: 'sandi-pengganti' };
      await again('/api/daftar', change);
      const result = await again('/api/daftar/selesai', { ...change, kode: lastCode() });
      assert.deepEqual([result.json.sudahAda, result.json.akun.nama, result.json.akun.username], [true, 'Budi Santoso', 'budi.baru']);
      assert.equal(owned().length, 1);
      assert.equal((await again('/api/masuk-sandi', { siapa: 'budi.baru', sandi: 'sandi-pengganti' })).status, 401);
    } finally {
      await web2.close();
    }

    const web3 = await openJbWeb();
    try {
      const forgot = web3.client('10.0.1.136');
      await forgot('/api/otp', { nomor: number });
      assert.equal((await forgot('/api/lupa-sandi', { nomor: number, kode: lastCode(), baru: 'pendek' })).status, 400);
      assert.equal((await forgot('/api/lupa-sandi', { nomor: number, kode: lastCode(), baru: 'sandi-pulih-9' })).status, 200);
      assert.equal((await call('/api/bot')).status, 401, 'perangkat lama dikeluarkan');
      assert.equal((await forgot('/api/masuk-sandi', { siapa: 'budi.baru', sandi: 'rahasia-baru-1' })).status, 401);
      assert.equal((await forgot('/api/masuk-sandi', { siapa: 'budi.baru', sandi: 'sandi-pulih-9' })).status, 200);
      await forgot('/api/otp', { nomor: '6287700002139' });
      assert.match((await forgot('/api/lupa-sandi', { nomor: '6287700002139', kode: lastCode(), baru: 'sandi-pulih-9' })).json.error, /belum punya akun/);

      const saved = (await forgot('/api/akun/profil', { nama: 'Budi S', username: 'budi.ganti', email: '' })).json.akun;
      assert.deepEqual([saved.nama, saved.username, saved.email], ['Budi S', 'budi.ganti', '']);
      assert.equal((await forgot('/api/akun/profil', { nama: 'Budi S', username: 'penyalin', email: '' })).status, 400);
    } finally {
      await web3.close();
    }
  } finally {
    await web.close();
  }
});

await test('panel web 14: nomor owner dikenali dalam berbagai tulisan, kode WhatsApp hanya untuk akun yang ada', async () => {
  const { execFileSync } = await import('node:child_process');
  const parse = (value) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', "const c = await import('./config.js'); process.stdout.write(JSON.stringify(c.default.owner.numbers));"], { env: { ...process.env, OWNER_NUMBERS: value } }).toString());
  for (const value of ['081234567890', '81234567890', '+62 812-3456-7890', '6281234567890', ' 0812 3456 7890 ;081234567890']) assert.deepEqual(parse(value), ['6281234567890'], value);
  assert.deepEqual(parse('081234567890, 6289999999999\n085511112222'), ['6281234567890', '6289999999999', '6285511112222']);
  assert.deepEqual(parse(''), []);

  const web = await openJbWeb();
  const fresh = '6287700002141';
  const owner = config.owner.numbers[0];
  try {
    const call = web.client('10.0.1.141');
    jbMainSent.length = 0;
    const refused = await call('/api/otp', { nomor: fresh, untuk: 'masuk' });
    assert.deepEqual([refused.status, jbMainSent.length], [404, 0], 'kode tidak dikirim ke nomor yang belum terdaftar');
    assert.match(refused.json.error, /daftar dulu/);
    // Penanda "masuk" bisa dihilangkan pengirim, jadi penolakan diulang saat kodenya dipakai.
    await call('/api/otp', { nomor: fresh });
    const kode = jbMainSent.at(-1).content.text.match(/\*(\d{6})\*/)[1];
    const sneaky = await call('/api/masuk', { nomor: fresh, kode });
    assert.deepEqual([sneaky.status, sneaky.headers.get('set-cookie')], [404, null]);
    assert.ok(!Object.values(db.getSetting('web.akun')).some((item) => item.nomor === fresh));
    let last;
    for (let i = 0; i < 9; i += 1) last = await call('/api/otp', { nomor: `62877000030${10 + i}`, untuk: 'masuk' });
    assert.equal(last.status, 429, 'pencarian nomor yang punya akun dibatasi');

    // Owner bisa masuk walaupun data akun kosong, dan langsung mendapat Panel Admin.
    const saved = db.getSetting('web.akun');
    db.setSetting('web.akun', {});
    try {
      const boss = web.client('10.0.1.142');
      jbMainSent.length = 0;
      assert.equal((await boss('/api/otp', { nomor: owner.replace(/^62/, '0'), untuk: 'masuk' })).status, 200);
      const entry = await boss('/api/masuk', { nomor: owner, kode: jbMainSent.at(-1).content.text.match(/\*(\d{6})\*/)[1] });
      assert.deepEqual([entry.json.admin, entry.json.akun.peran, (await boss('/api/admin')).status], [true, 'owner', 200]);
    } finally {
      db.setSetting('web.akun', saved);
    }
  } finally {
    await web.close();
  }
});

await test('panel web 15: owner langsung mendapat bot utama tanpa membuat bot', async () => {
  const { getAccess } = await import('../src/services/aksesBot.js');
  const { getAntiCall, getAutoBio, getAutoRead, getBotMode } = await import('../src/services/botSettings.js');
  const { mainCommandNotice } = await import('../src/services/jadibot/botUtama.js');
  const { recordUse } = await import('../src/services/jadibot/statistikBot.js');
  const { runBotCare } = await import('../src/services/jadibot/jagaBot.js');
  const { waktuSholat } = await import('../src/services/waktuSholat.js');
  const { getGroupSettings } = await import('../src/services/groupStore.js');
  const keys = ['bot.akses', 'bot.mode', 'bot.anticall', 'bot.autoread', 'bot.autobio', 'panel.aturan', 'panel.siaran', 'menu.gambar', 'stats.harian', 'stats.commands'];
  const saved = keys.map((key) => [key, db.getSetting(key)]);
  const mode = config.bot.mode;
  const phone = '6281100000099';
  const group = '120363000000000151@g.us';
  const calls = [];
  const extra = {
    user: { id: `${phone}:7@s.whatsapp.net` },
    groupFetchAllParticipating: async () => ({ [group]: { subject: 'Grup Utama', participants: [{ id: `${phone}@s.whatsapp.net`, admin: 'admin' }] } }),
    groupSettingUpdate: async (...args) => { calls.push(args); }
  };
  Object.assign(jbMainSock, extra);
  const web = await openJbWeb();
  try {
    for (const key of keys) db.setSetting(key, null);
    const owner = web.client('10.0.1.151');
    await owner.login(config.owner.numbers[0]);
    recordUse('utama', 'sticker');
    const main = (await owner('/api/bot')).json.bot[0];
    assert.deepEqual([main.nomor, main.utama, main.telepon, main.status, main.nama, main.hariIni, main.pakai.teratas[0].nama], ['utama', true, phone, 'aktif', config.bot.name, 1, 'sticker']);
    assert.equal(db.getJbInstance('utama'), null, 'tidak tercatat sebagai jadibot');

    // Orang lain tidak melihat dan tidak bisa menyentuh bot utama, juga lewat nomornya.
    const user = web.client('10.0.1.152');
    await user.login('6287700002151');
    assert.ok((await user('/api/bot')).json.bot.every((bot) => !bot.utama));
    const { id } = (await owner('/api/admin')).json.akun.find((item) => item.nomor === '6287700002151');
    await owner('/api/admin/peran', { id, admin: true });
    for (const nomor of ['utama', phone]) {
      assert.equal((await user(`/api/atur?nomor=${nomor}`)).status, 404);
      assert.equal((await user(`/api/grup?nomor=${nomor}`)).status, 404);
      assert.equal((await user('/api/atur/larang', { nomor, target: '6281299990000' })).status, 404);
    }
    await owner('/api/admin/peran', { id, admin: false });

    // Setelannya sama dengan yang dipakai perintah owner di chat.
    const rules = { nomor: 'utama', gayaMenu: 'klasik', antiCall: true, autoRead: false, autoBio: true };
    const first = (await owner('/api/atur/aturan', { ...rules, mode: 'grup' })).json;
    assert.deepEqual([first.utama, first.aturan.mode, getAccess().only, getBotMode(), getAntiCall(), getAutoRead(), getAutoBio().enabled], [true, 'grup', 'grup', 'Publik', true, false, true]);
    assert.equal((await owner('/api/atur/aturan', { ...rules, mode: 'owner' })).json.aturan.mode, 'owner');
    assert.deepEqual([getBotMode(), getAccess().only], ['Pribadi', '']);
    assert.equal((await owner('/api/atur/aturan', { ...rules, mode: 'semua' })).json.aturan.mode, 'semua');
    assert.deepEqual((await owner('/api/atur/larang', { nomor: 'utama', target: '081299990000' })).json.larang, ['6281299990000']);
    assert.ok(getAccess().banned['6281299990000']);
    assert.equal((await owner('/api/atur/larang', { nomor: 'utama', target: config.owner.numbers[0] })).status, 400, 'owner tidak bisa melarang dirinya');
    assert.deepEqual((await owner('/api/atur/larang', { nomor: 'utama', target: '6281299990000', hapus: true })).json.larang, []);

    // Perintah yang dimatikan ditolak untuk orang lain, termasuk lewat nama lainnya.
    await owner('/api/atur/perintah', { nomor: 'utama', mati: ['sticker', 'menu'] });
    const ask = (text, isOwner = false) => mainCommandNotice({ text, isCommand: /^[.!]/.test(text), isGroup: true, isOwner });
    assert.match(ask('!stiker'), /dimatikan/);
    assert.deepEqual([ask('!menu'), ask('!qrcode halo'), ask('!sticker', true), ask('obrolan biasa')], ['', '', '', '']);

    assert.deepEqual((await owner('/api/grup?nomor=utama')).json.map((item) => [item.nama, item.admin]), [['Grup Utama', true]]);
    await owner('/api/grup-fitur', { nomor: 'utama', grup: group, fitur: 'antilink', nyala: true });
    assert.equal(getGroupSettings(group).antilink, true, 'sama dengan !antilink on di grup');
    await owner('/api/grup-pintu', { nomor: 'utama', grup: group, buka: false });
    assert.deepEqual(calls, [[group, 'announcement']]);
    const rented = (await owner('/api/atur/sewa', { nomor: 'utama', grup: group, hari: 30 })).json.sewa;
    assert.ok(rented[0].nama === 'Grup Utama' && db.getRental(group).expiresAt > Date.now() + 29 * 86_400_000);
    assert.deepEqual((await owner('/api/atur/sewa-hapus', { nomor: 'utama', grup: group })).json.sewa, []);

    await owner('/api/atur/sholat', { nomor: 'utama', aktif: true, kota: 'Jakarta', grup: [group] });
    jbMainSent.length = 0;
    await runBotCare(web.manager, waktuSholat('Jakarta', Date.now()).at(-1).at + 1000, jbMainSock);
    assert.deepEqual([jbMainSent.length, jbMainSent[0]?.jid], [1, group]);

    for (const [route, body] of [['hentikan', {}], ['putuskan', {}], ['restart', {}], ['hapus-bot', {}], ['pesan', { paket: 'mingguan' }]]) assert.equal((await owner(`/api/${route}`, { nomor: 'utama', ...body })).status, 404, `${route} tidak berlaku untuk bot utama`);
    for (const part of ['identitas', 'reset', 'pulihkan']) assert.equal((await owner(`/api/atur/${part}`, { nomor: 'utama' })).status, 400, part);
    assert.equal((await owner('/api/log?nomor=utama')).json.length, 0);
  } finally {
    for (const key of Object.keys(extra)) delete jbMainSock[key];
    for (const [key, value] of saved) db.setSetting(key, value);
    config.bot.mode = mode;
    db.deleteGroup(group);
    await web.close();
  }
});

await test('panel web 16: setelan bot dan grup di web sama lengkap dengan perintah di chat', async () => {
  const { getAccess, noteWaiting } = await import('../src/services/aksesBot.js');
  const { getGroupSettings, defaultGroupSettings } = await import('../src/services/groupStore.js');
  const { getExtra } = await import('../src/services/penjagaGrup.js');
  const { readGroup } = await import('../src/services/jadibot/webGrup.js');
  const { autoBackup } = await import('../src/services/cadanganWa.js');
  const keys = ['bot.akses', 'bot.autotyping', 'bot.autoreadsw', 'bot.anticulik', 'rental.sewamode', 'backup.otomatis'];
  const saved = keys.map((key) => [key, db.getSetting(key)]);
  const group = '120363000000000161@g.us';
  const extra = { user: { id: '6281100000098@s.whatsapp.net' }, groupFetchAllParticipating: async () => ({ [group]: { subject: 'Grup Uji', participants: [] } }) };
  Object.assign(jbMainSock, extra);
  const web = await openJbWeb();
  try {
    for (const key of keys) db.setSetting(key, null);
    const owner = web.client('10.0.1.161');
    await owner.login(config.owner.numbers[0]);

    // Setiap sakelar grup di bot harus ada di web; sakelar baru yang lupa dipasang ketahuan di sini.
    const shown = new Set(Object.keys(readGroup(group).aktif));
    const defaults = defaultGroupSettings();
    const inBot = [...Object.entries(defaults), ...Object.entries(getExtra(group))].filter(([key, value]) => key !== 'gcSchedule' && (value === false || value?.enabled === false)).map(([key]) => key.toLowerCase());
    assert.deepEqual(inBot.filter((key) => !shown.has(key)), []);
    const page = fs.readFileSync('src/web/halaman/grup.js', 'utf8');
    for (const key of shown) assert.ok(page.includes(`['${key}',`), `${key} tampil di halaman grup`);

    const q = { nomor: 'utama', grup: group };
    for (const fitur of ['filterkata', 'whitelistlink', 'votekick']) await owner('/api/grup-fitur', { ...q, fitur, nyala: true });
    const save = (bagian, isi) => owner('/api/grup-simpan', { ...q, bagian, isi });
    await save('saring', { saring: 'Jelek, kotor\njelek' });
    await save('link', { link: 'https://www.youtube.com/watch?v=1\ntiktok.com' });
    await save('peringatan', { maksPeringatan: 5 });
    await save('negara', { kodeNegara: '+62, 60' });
    const settings = getGroupSettings(group);
    assert.deepEqual([settings.filterKata, settings.whitelistLink, settings.maxWarn, getExtra(group).votekick, getExtra(group).antifakeAllow], [{ enabled: true, words: ['jelek', 'kotor'] }, { enabled: true, domains: ['youtube.com', 'tiktok.com'] }, 5, true, ['62', '60']]);
    for (const [bagian, isi] of [['link', { link: 'bukan alamat' }], ['peringatan', { maksPeringatan: 0 }], ['negara', { kodeNegara: 'abc' }], ['saring', { saring: 'x'.repeat(31) }]]) assert.equal((await save(bagian, isi)).status, 400, bagian);

    for (const kunci of ['autotyping', 'autoreadsw', 'anticulik', 'sewamode']) assert.equal((await owner('/api/atur/sakelar-utama', { nomor: 'utama', kunci, nyala: true })).json.sakelarUtama[kunci], true, kunci);
    assert.deepEqual([db.getSetting('bot.autotyping'), db.getSetting('bot.autoreadsw'), db.getSetting('bot.anticulik'), db.getSetting('rental.sewamode')], [true, true, true, true]);
    assert.equal((await owner('/api/atur/sakelar-utama', { nomor: 'utama', kunci: 'lain', nyala: true })).status, 400);

    // Maintenance dari web sama dengan !maintenance: chat yang menunggu dikabari saat dibuka.
    assert.equal((await owner('/api/admin/maintenance', { nyala: true, pesan: 'Ganti server' })).json.perawatan.pesan, 'Ganti server');
    noteWaiting('bot', '6281299991111@s.whatsapp.net');
    jbMainSent.length = 0;
    assert.equal((await owner('/api/admin/maintenance', { nyala: false })).json.perawatan.pesan, '');
    await sleep(30);
    assert.match(jbMainSent.find((item) => item.jid.startsWith('6281299991111')).content.text, /selesai diperbaiki/);
    assert.deepEqual((await owner('/api/admin/tutup', { nama: 'stiker', tutup: true })).json.perawatan.tutup, [{ nama: 'sticker', label: 'Fitur sticker' }]);
    assert.deepEqual((await owner('/api/admin/tutup', { nama: 'menu grup', tutup: true })).json.perawatan.tutup.map((item) => item.label).sort(), ['Fitur sticker', 'Menu group']);
    assert.equal((await owner('/api/admin/tutup', { nama: 'tidakada', tutup: true })).status, 400);
    for (const { nama } of (await owner('/api/admin')).json.perawatan.tutup) await owner('/api/admin/tutup', { nama, tutup: false });
    assert.deepEqual([getAccess().fitur, getAccess().menu], [[], []], 'nama dari daftar bisa dipakai untuk membuka');

    assert.equal((await owner('/api/admin/cadangan-otomatis', { nyala: true })).json.cadangan.aktif, true);
    assert.equal(autoBackup().aktif, true);
    jbMainSent.length = 0;
    process.env.BACKUP_DIR = 'data/smoke-backups';
    assert.equal((await owner('/api/admin/cadangan', {})).status, 200);
    assert.ok(jbMainSent[0].jid.startsWith(config.owner.numbers[0]) && jbMainSent[0].content.document.length > 100);

    // Admin biasa dan pengguna tidak bisa memakai setelan owner.
    const user = web.client('10.0.1.162');
    await user.login('6287700002161');
    const { id } = (await owner('/api/admin')).json.akun.find((item) => item.nomor === '6287700002161');
    await owner('/api/admin/peran', { id, admin: true });
    for (const name of ['maintenance', 'tutup', 'cadangan', 'cadangan-otomatis']) assert.equal((await user(`/api/admin/${name}`, { nyala: true, nama: 'sticker', tutup: true })).status, 403, name);
    await owner('/api/admin/peran', { id, admin: false });
    assert.equal((await user('/api/atur/sakelar-utama', { nomor: 'utama', kunci: 'anticulik', nyala: true })).status, 404);
  } finally {
    delete process.env.BACKUP_DIR;
    fs.rmSync('data/smoke-backups', { recursive: true, force: true });
    for (const key of Object.keys(extra)) delete jbMainSock[key];
    for (const [key, value] of saved) db.setSetting(key, value);
    db.deleteGroup(group);
    await web.close();
  }
});

await test('panel web 17: Store Topup membuat pesanan hanya setelah lunas, tanpa nama penyedia', async () => {
  const { pollPendingPayments, stopPoller } = await import('../src/services/paymentService.js');
  const { normalizeCatalog } = await import('../src/sekalipay.js');
  const { getJadibotRuntime, setJadibotRuntime } = await import('../src/services/jadibot/runtime.js');
  const savedKey = config.sekalipay.apiKey;
  const savedRuntime = getJadibotRuntime();
  const rows = normalizeCatalog({ data: [
    { id: 1, name: 'Game', products: [{ id: 11, name: 'Mobile Legends', variants: [
      { id: 101, name: '86 Diamonds', price: 20000, stock: 50, order_process: 'h2h', seller_note: 'Dikirim SekaliPay', required_fields: [{ key: 'target', label: 'User ID' }, { key: 'zone_id', label: 'Zone ID' }], validation: { available: true } },
      { id: 102, name: '5 Diamonds', price: 500, stock: 0, order_process: 'h2h', required_fields: [{ key: 'target', label: 'User ID' }] },
      { id: 104, name: '1 Diamond', price: 500, order_process: 'h2h', required_fields: [{ key: 'target', label: 'User ID' }] }] }] },
    { id: 2, name: 'Tagihan', products: [{ id: 12, name: 'PLN Pascabayar', variants: [{ id: 103, name: 'Bayar', price: 2500, order_process: 'postpaid' }] }] }
  ] });
  const invoices = new Map();
  const orders = [];
  let price = 20000;
  const api = {
    items: async () => rows,
    itemDetail: async (id) => ({ data: { id, price: id === 101 ? price : 500, stock: id === 101 ? 50 : undefined } }),
    validateAccount: async ({ customerId }) => {
      if (customerId === '999') throw Object.assign(new Error('x'), { code: 'NOT_FOUND' });
      return { data: { display_name: 'Budi ML' } };
    },
    channels: async () => ({ data: [{ service: 'QRIS_CUSTOM', name: 'QRIS', status: 'on', minimum: 1000 }] }),
    topupBalance: async ({ refId, amount }) => {
      const data = { ref_id: refId, amount: amount + 140, price: amount, status: 'pending', payment_link: `https://sekalipay.com/pay/${refId}`, qr_link: `https://sekalipay.com/qr/${refId}.png` };
      invoices.set(refId, data);
      return { data };
    },
    transaction: async (refId) => {
      if (invoices.has(refId)) return { data: invoices.get(refId) };
      throw Object.assign(new Error('x'), { code: 'NOT_FOUND', status: 404 });
    },
    lockStock: async () => ({ data: { lock_token: 'L1' } }),
    createOrder: async (body) => {
      orders.push(body);
      return { data: { ref_id: body.refId, status: 'processing' } };
    }
  };
  config.sekalipay.apiKey = 'uji';
  const web = await openJbWeb();
  setJadibotRuntime({ ...savedRuntime, manager: web.manager, api });
  const mine = '6287700002171@s.whatsapp.net';
  const sock = { sent: [], sendMessage: async (jid, content) => { sock.sent.push({ jid, content }); return { key: { id: 'x' } }; }, relayMessage: async () => 'x', user: { id: '6281100000098@s.whatsapp.net' } };
  const poll = () => pollPendingPayments({ force: true, api, sock, logger: null });
  try {
    const user = web.client('10.0.1.171');
    assert.equal((await user('/api/topup')).status, 401);
    await user.login('6287700002171');
    const catalog = await user('/api/topup');
    assert.equal(catalog.status, 200);
    assert.deepEqual(catalog.json.flatMap((item) => item.produk.map((entry) => entry.nama)), ['Mobile Legends'], 'pascabayar tidak dijual di web');
    const product = await user(`/api/topup/produk?kategori=${catalog.json[0].id}&nama=Mobile%20Legends`);
    const main = product.json.pilihan.find((item) => item.id === '101');
    assert.deepEqual([main.harga, main.habis, main.isian.map((item) => item.id)], [20000, false, ['target', 'zone_id']]);
    assert.equal(product.json.pilihan.find((item) => item.id === '102').habis, true);

    const buy = { id: '101', jumlah: 2, isian: { target: '12345', zone_id: '678' } };
    const review = await user('/api/topup/cek', buy);
    assert.deepEqual([review.json.total, review.json.akun], [40000, 'Budi ML']);
    for (const wrong of [{ ...buy, isian: { target: '12345' } }, { ...buy, isian: { target: '999', zone_id: '1' } }, { ...buy, jumlah: 0 }, { ...buy, jumlah: 51 }, { ...buy, jumlah: 1.5 }, { id: '102', isian: { target: '1' } }]) assert.equal((await user('/api/topup/cek', wrong)).status, 400, JSON.stringify(wrong));
    assert.equal((await user('/api/topup/cek', { ...buy, id: '103' })).status, 404);
    assert.equal((await user('/api/topup/bayar', { ...buy, total: 1 })).status, 409, 'harga dari halaman tidak dipercaya');
    price = 21000;
    assert.equal((await user('/api/topup/bayar', { ...buy, total: 40000 })).status, 409, 'harga berubah harus disetujui lagi');
    price = 20000;
    assert.equal((await user('/api/topup/bayar', { id: '104', isian: { target: '1' }, total: 500 })).status, 400, 'di bawah batas QRIS');
    assert.equal(invoices.size, 0);

    // Klik ganda hanya membuat satu tagihan.
    const both = await Promise.all([user('/api/topup/bayar', { ...buy, total: 40000 }), user('/api/topup/bayar', { ...buy, total: 40000 })]);
    assert.equal(invoices.size, 1);
    const paid = both.find((item) => item.status === 200);
    const [bill] = paid.json.tagihan;
    assert.deepEqual([bill.bayar.replace(/\s/g, ''), bill.tujuan, bill.link], ['Rp40.140', '12345 / 678', '']);
    for (const res of [catalog, product, review, paid]) assert.doesNotMatch(res.raw.toString(), /sekali\s*pay/i);

    const other = web.client('10.0.1.172');
    await other.login('6287700002172');
    assert.deepEqual((await other('/api/topup/pesanan')).json.tagihan, []);
    assert.equal((await other(`/api/topup/qr?id=${bill.id}`)).status, 404);
    assert.equal((await other('/api/topup/batal', { id: bill.id })).status, 404);

    await poll();
    assert.equal(orders.length, 0, 'belum lunas, belum ada pesanan');
    invoices.get(bill.id).status = 'paid';
    await poll();
    await poll();
    assert.equal(orders.length, 1, 'satu pembayaran, satu pesanan');
    assert.deepEqual([orders[0].itemId, orders[0].quantity, orders[0].zoneId], [101, 2, '678']);
    assert.ok(sock.sent.some((item) => item.jid === mine) || db.listUserOrders(mine).length === 1);
    const after = (await user('/api/topup/pesanan')).json;
    assert.deepEqual([after.tagihan.length, after.riwayat.length, after.riwayat[0].status, after.riwayat[0].harga.replace(/\s/g, '')], [0, 1, 'Diproses', 'Rp40.000']);

    // Dibatalkan tetapi terlanjur dibayar: pesanannya tetap dibuat.
    const second = (await user('/api/topup/bayar', { ...buy, jumlah: 1, total: 20000 })).json.baru;
    assert.deepEqual((await user('/api/topup/batal', { id: second })).json.tagihan, []);
    invoices.get(second).status = 'paid';
    await poll();
    assert.equal(orders.length, 2);

    // Dengan keuntungan 10%, tagihan pembeli dan catatan pesanan memakai harga jual.
    const jual = await import('../src/services/hargaJual.js');
    jual.setMargin(10);
    jual.withSellPrices(api);
    assert.equal((await user('/api/topup/cek', { ...buy, jumlah: 1 })).json.total, 22000);
    const third = (await user('/api/topup/bayar', { ...buy, jumlah: 1, total: 22000 })).json.baru;
    assert.equal(invoices.get(third).price, 22000);
    invoices.get(third).status = 'paid';
    await poll();
    assert.equal(orders.length, 3);
    const sold = db.listUserOrders(mine).find((item) => item.refId === orders[2].refId);
    assert.deepEqual([sold.total, sold.modal], [22000, 20000]);

    config.sekalipay.apiKey = '';
    assert.equal((await user('/api/topup')).status, 503);
    assert.match((await user('/app')).raw.toString(), /"topup":false/);
    for (const file of ['src/web/halaman/topup.js', 'src/web/app.js', 'src/web/index.html', 'src/web/depan.html']) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /sekali\s*pay/i);
  } finally {
    stopPoller();
    (await import('../src/services/hargaJual.js')).setMargin(0);
    config.sekalipay.apiKey = savedKey;
    for (const record of db.listPendingPurchases()) if (record.web) db.deletePendingPurchase(record.topupRefId);
    await web.close();
    setJadibotRuntime(savedRuntime);
  }
});

await test('panel web 18: keuntungan Store Topup masuk ke harga jual dan harga modal tidak terlihat pembeli', async () => {
  const jual = await import('../src/services/hargaJual.js');
  const { estimateTotal, formatTransaction } = await import('../src/order.js');
  const { receiptData } = await import('../src/services/receipt.js');
  const web = await openJbWeb();
  const savedKey = config.sekalipay.apiKey;
  const before = jual.getMargin();
  try {
    config.sekalipay.apiKey = 'uji';
    db.setSetting('topup.untung', null);
    assert.equal(jual.getMargin(), 5, 'bawaan 5%');
    const open = { id: 2, price: 1000, providerMeta: { openDenom: true } };
    const bill = { id: 3, price: 2500, orderProcess: 'postpaid' };
    const calls = { items: async () => [{ id: 1, price: 20000 }, open, bill, { id: 4, price: 12 }], itemDetail: async (id) => ({ data: { id, price: { 1: 20000, 2: 1000, 3: 2500, 4: 12 }[id] } }) };
    const api = jual.withSellPrices(calls);
    assert.deepEqual((await api.items()).map((row) => row.price), [21000, 1000, 2500, 12.6]);
    assert.deepEqual((await api.items()).map((row) => row.price), [21000, 1000, 2500, 12.6], 'tidak bertumpuk saat dimuat ulang');
    assert.equal((await api.itemDetail(1)).data.price, 21000);
    assert.equal((await api.itemDetail(2, { providerQty: 50000 })).data.price, 1000);
    assert.equal((await api.itemDetail(3)).data.price, 2500);
    assert.equal(estimateTotal({ id: 1 }, { price: 21000, quantity: 2 }), 42000);
    assert.equal(estimateTotal(open, { price: 1000, fields: { provider_qty: 50000 } }), 53550);
    assert.equal(estimateTotal(bill, { price: 2500, inquiry: { total: 150000 } }), 157500, 'pascabayar menagih seluruh tagihan');

    const earlier = jual.profitSince(Date.now() - 30 * 86_400_000);
    db.addOrder({ refId: 'UNT1', jid: '6287700002181@s.whatsapp.net', itemName: 'Diamond', price: 21000, quantity: 2, ...jual.orderMoney({ orderPrice: 42000 }, { amount: 40000 }), status: 'completed' });
    const payload = { data: { ref_id: 'UNT1', status: 'completed', amount: 40000, items: [{ product_name: 'Diamond', qty: 2, price: 20000 }] } };
    const shown = formatTransaction(payload).replace(/\s/g, '');
    assert.match(shown, /42\.000/);
    assert.doesNotMatch(shown, /40\.000|20\.000/);
    assert.deepEqual([receiptData(payload, db.getOrder('UNT1')).total, receiptData(payload, db.getOrder('UNT1')).items[0].price], [42000, null]);

    const owner = web.client('10.0.1.181');
    await owner.login(config.owner.numbers[0]);
    assert.equal(jual.profitSince(Date.now() - 30 * 86_400_000) - earlier, 2000);
    assert.equal((await owner('/api/admin')).json.untung.persen, 5);
    assert.equal((await owner('/api/admin/untung', { persen: '7.5' })).json.untung.persen, 7.5);
    assert.equal(jual.sellPrice(20000), 21500);
    for (const persen of ['', -1, 101, 'abc', null]) assert.equal((await owner('/api/admin/untung', { persen })).status, 400, String(persen));
    assert.equal((await owner('/api/admin/untung', { persen: 0 })).json.untung.persen, 0);
    assert.equal(jual.sellPrice(20000), 20000);
    const user = web.client('10.0.1.182');
    await user.login('6287700002182');
    assert.equal((await user('/api/admin/untung', { persen: 1 })).status, 403);
  } finally {
    config.sekalipay.apiKey = savedKey;
    jual.setMargin(before);
    await web.close();
  }
});

await test('panel web 19: setiap produk Store Topup punya gambar', async () => {
  const { DATA_GAMBAR: data, pilihGambar } = await import('../src/web/gambarProduk.js');
  for (const [, motif, warna] of data.DAFTAR) assert.ok(data.MOTIF[motif] && data.W[warna], `${motif} ${warna}`);
  for (const [, warna] of data.OPERATOR) assert.ok(data.W[warna], warna);
  for (const name of config.catalog.popularGames) assert.equal(pilihGambar(name, 'game').khusus, true, `${name} punya gambar khusus`);
  for (const key of [...config.catalog.categoryOrder, 'tidakdikenal', '__proto__', undefined]) {
    for (const name of ['Produk Baru 2027', '', '漢字', 'Zzz']) {
      const picked = pilihGambar(name, key);
      assert.ok(data.MOTIF[picked.motif] && data.W[picked.warna], `${key} ${name}`);
      assert.deepEqual(pilihGambar(name, key), picked);
    }
  }
  assert.deepEqual([pilihGambar('Mobile Legends', 'game').motif, pilihGambar('PUBG Mobile', 'game').motif, pilihGambar('Telkomsel', 'pulsa').motif, pilihGambar('Telkomsel Internet', 'data').motif, pilihGambar('DANA', 'ewallet').motif], ['pedang', 'helm', 'sim', 'sinyal', 'dompet']);
});

await test('panel web 20: logo asli diambil sekali, dicocokkan judulnya, dan bisa diganti owner', async () => {
  const { createLogos, logoQuery } = await import('../src/services/logoProduk.js');
  const { normalizeCatalog } = await import('../src/sekalipay.js');
  const { getJadibotRuntime, setJadibotRuntime } = await import('../src/services/jadibot/runtime.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logo-'));
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40, 1)]);
  const calls = [];
  let down = false;
  const fetcher = async (url) => {
    calls.push(url);
    if (down) throw new Error('putus');
    if (url.includes('mzstatic')) return new Response(png);
    const params = new URL(url).searchParams;
    const term = params.get('term');
    const art = { artworkUrl512: 'https://is1-ssl.mzstatic.com/a/512x512bb.jpg' };
    if (url.includes('/lookup')) return Response.json({ results: params.get('country') === 'id' ? [{ trackId: 1160056295, trackName: 'Mobile Legends: Bang Bang', ...art }] : [{ trackId: 431946152, trackName: 'Roblox', ...art }] });
    if (term === 'Game Jahat') return Response.json({ results: [{ trackName: 'Game Jahat', artworkUrl512: 'https://contoh.test/512x512bb.jpg' }] });
    return Response.json({ results: [{ trackName: 'Aplikasi lain', ...art }] });
  };
  assert.equal(logoQuery('Voucher Aneh', 'voucher'), null, 'produk yang tidak dikenal tidak ditebak');
  const logos = createLogos({ dir, fetcher, gapMs: 1 });
  assert.equal(logos.url('Mobile Legends', 'game'), '');
  for (const name of ['Game Jahat', 'Ludo Seru', 'Roblox']) logos.url(name, 'game');
  await logos.idle();
  assert.equal(calls.filter((item) => item.includes('/lookup')).length, 2, 'semua yang dikenal dalam satu permintaan per negara');
  assert.ok(logos.url('Roblox', 'game'));
  const url = logos.url('Mobile Legends Indonesia', 'game');
  assert.match(url, /^\/api\/topup\/logo\?id=[0-9a-f]{20}&v=\d+$/);
  assert.ok(!calls.some((item) => /contoh\.test/.test(item)), 'hanya judul yang cocok dan alamat App Store');
  assert.ok(calls.some((item) => item.endsWith('/256x256bb.jpg')));
  const total = calls.length;
  assert.deepEqual([logos.url('Ludo Seru', 'game'), logos.url('Game Jahat', 'game')], ['', '']);
  await logos.idle();
  assert.equal(calls.length, total, 'yang tidak ditemukan tidak dicari terus');
  assert.ok(createLogos({ dir, fetcher }).url('MLBB', 'game'), 'tetap ada setelah bot dinyalakan ulang');
  down = true;
  logos.url('Free Fire', 'game');
  await logos.idle();
  down = false;
  logos.url('Free Fire', 'game');
  await logos.idle();
  assert.ok(calls.length > total + 1, 'gangguan jaringan dicoba lagi');
  for (const id of ['../../config.js', '__proto__', '', undefined, 'f'.repeat(20)]) assert.equal(logos.read(id), null);

  const savedKey = config.sekalipay.apiKey;
  const savedRuntime = getJadibotRuntime();
  config.sekalipay.apiKey = 'uji';
  const web = await openJbWeb({ logos });
  const rows = normalizeCatalog({ data: [{ id: 1, name: 'Game', products: [{ id: 11, name: 'Mobile Legends', variants: [{ id: 101, name: '86 Diamonds', price: 20000 }] }] }] });
  setJadibotRuntime({ ...savedRuntime, manager: web.manager, api: { items: async () => rows } });
  try {
    const user = web.client('10.0.1.201');
    await user.login('6287700002201');
    const item = (await user('/api/topup')).json[0].produk[0];
    const image = await user(item.logo);
    assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png']);
    assert.ok(image.raw.equals(png));
    const target = '/api/topup/logo?kategori=game&nama=Mobile%20Legends';
    assert.equal((await user(target, png)).status, 403);
    assert.equal((await web.client('10.0.1.203')(item.logo)).status, 401);
    const owner = web.client('10.0.1.202');
    await owner.login(config.owner.numbers[0]);
    assert.equal((await owner(target, Buffer.from('<svg onload=alert(1)>bukan gambar</svg>'))).status, 400);
    assert.equal((await owner('/api/topup/logo?kategori=game&nama=Tidak%20Ada', png)).status, 404);
    const own = Buffer.concat([png, Buffer.from('milik owner')]);
    const changed = (await owner(target, own)).json;
    assert.equal(changed.logoSendiri, true);
    assert.ok((await user(changed.logo)).raw.equals(own));
    assert.equal((await owner(target, Buffer.alloc(0))).json.logo, item.logo, 'kembali ke logo otomatis');
  } finally {
    config.sekalipay.apiKey = savedKey;
    setJadibotRuntime(savedRuntime);
    await web.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test('panel web 21: dua langkah, catatan masuk, peringatan owner, uji pemulihan, dan skor keamanan', async () => {
  const { testRestore, buildDataArchive, autoBackup } = await import('../src/services/cadanganWa.js');
  const { gunzipSync, gzipSync } = await import('node:zlib');
  const { installedPackages } = await import('../src/services/jadibot/webKeamanan.js');
  const saved = ['web.akun', 'web.sesi', 'web.keamanan', 'web.audit', 'backup.otomatis'].map((key) => [key, structuredClone(db.getSetting(key))]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uji-'));
  let celah = {};
  const web = await openJbWeb({ fetcher: async (url, options) => {
    assert.match(url, /registry\.npmjs\.org/);
    assert.ok(JSON.parse(options.body).ws, 'paket terpasang ikut diperiksa');
    return Response.json(celah);
  } });
  const nomor = config.owner.numbers[0];
  const agent = (name) => ({ 'user-agent': name });
  const textsTo = (number) => jbMainSent.filter((item) => item.jid.startsWith(number)).map((item) => item.content.text);
  try {
    for (const [key] of saved.slice(2)) db.setSetting(key, null);
    const owner = web.client('10.0.1.211');
    await owner.login(nomor);
    await owner('/api/akun/profil', { nama: 'Owner Uji', username: 'owneruji211', email: '' });
    if (db.getSetting('web.akun')) {
      const all = structuredClone(db.getSetting('web.akun'));
      for (const item of Object.values(all)) if (item.nomor === nomor) { delete item.sandi; delete item.dua; delete item.perangkat; }
      db.setSetting('web.akun', all);
    }
    assert.equal((await owner('/api/akun/dua-langkah', { nyala: true })).status, 400, 'butuh kata sandi dulu');
    assert.equal((await owner('/api/akun/sandi', { baru: 'sandi-kuat-211' })).status, 200);
    const score = async () => (await owner('/api/admin')).json.keamanan;
    const row = (view, name) => view.periksa.find((item) => item.nama.startsWith(name));
    assert.equal(row(await score(), 'Batas percobaan').lolos, false, 'owner memakai kata sandi tanpa dua langkah');
    assert.equal((await owner('/api/akun/dua-langkah', { nyala: true })).json.akun.dua, true);
    assert.equal(row(await score(), 'Batas percobaan').lolos, true);

    // Kata sandi benar saja tidak cukup.
    jbMainSent.length = 0;
    const intruder = web.client('10.0.1.212');
    const first = await intruder('/api/masuk-sandi', { siapa: 'owneruji211', sandi: 'sandi-kuat-211' }, agent('HP baru'));
    assert.deepEqual([first.status, first.json.perluKode, first.headers.get('set-cookie')], [200, true, null]);
    assert.ok(!first.raw.toString().includes(nomor), 'nomor lengkap tidak dibocorkan');
    assert.equal((await intruder('/api/bot')).status, 401);
    const { tiket } = first.json;
    assert.equal((await intruder('/api/masuk-dua', { tiket: 'x', kode: '1' })).status, 401);
    const kode = textsTo(nomor).join(' ').match(/\*(\d{6})\*/)[1];
    assert.equal((await intruder('/api/masuk-dua', { tiket, kode: kode === '000000' ? '111111' : '000000' })).status, 401);
    assert.equal((await intruder('/api/masuk-dua', { tiket, kode }, agent('HP baru'))).status, 200);
    assert.equal((await intruder('/api/bot')).status, 200);
    assert.equal((await intruder('/api/masuk-dua', { tiket, kode })).status, 401, 'tiket sekali pakai');

    // Perangkat kedua memicu kabar ke pemilik akun.
    jbMainSent.length = 0;
    await sleep(5);
    const third = web.client('10.0.1.213');
    const again = await third('/api/masuk-sandi', { siapa: 'owneruji211', sandi: 'sandi-kuat-211' });
    assert.equal(again.status, 200);
    const nextCode = textsTo(nomor).join(' ').match(/\*(\d{6})\*/)[1];
    assert.equal((await third('/api/masuk-dua', { tiket: again.json.tiket, kode: nextCode }, agent('Laptop lain'))).status, 200);
    await sleep(20);
    assert.ok(textsTo(nomor).some((text) => /perangkat baru/.test(text)));
    assert.equal((await owner('/api/akun/dua-langkah', { nyala: false, sandi: 'salah' })).status, 400, 'mematikan butuh kata sandi');

    // Banyak gagal dari satu alamat: dicatat dan owner dikabari sekali.
    jbMainSent.length = 0;
    const bad = web.client('10.0.1.214');
    for (let i = 0; i < 14; i += 1) assert.equal((await bad('/api/masuk-sandi', { siapa: `korban${i}`, sandi: 'rahasiaku' })).status, 401);
    await sleep(20);
    assert.equal(textsTo(nomor).filter((text) => /mencurigakan/.test(text)).length, 1);
    const log = JSON.stringify(db.getSetting('web.keamanan'));
    assert.ok(log.includes('10.0.1.214') && !/korban|rahasiaku/.test(log) && !log.includes(nomor), 'catatan disamarkan');

    // Library dan hak akses.
    celah = { ws: [{ severity: 'high' }] };
    assert.equal(row((await owner('/api/admin/audit', {})).json.keamanan, 'Library').lolos, false);
    celah = {};
    assert.equal(row((await owner('/api/admin/audit', {})).json.keamanan, 'Library').lolos, true);
    assert.ok(Object.keys(installedPackages()).length > 20);
    const user = web.client('10.0.1.215');
    await user.login('6287700002215');
    assert.equal((await user('/api/admin/audit', {})).status, 403);

    // Uji pemulihan menolak arsip yang rusak.
    fs.writeFileSync(path.join(dir, 'lain.json'), '{"a":1}');
    const { buffer, files } = buildDataArchive({ dir });
    assert.equal(testRestore(buffer, files).files, files);
    const broken = gunzipSync(buffer);
    broken[10] ^= 1;
    assert.throws(() => testRestore(gzipSync(broken)), /rusak/);
    assert.throws(() => testRestore(buffer, files + 1), /hilang/);
    assert.throws(() => testRestore(buffer.subarray(0, buffer.length - 20)));
    assert.equal(row(await score(), 'Cadangan').lolos, false);
    db.setSetting('backup.otomatis', { ...autoBackup(), aktif: true, terakhir: Date.now() });
    assert.equal(row(await score(), 'Cadangan').lolos, true);

    const https = await web.client('10.0.1.216')('/', undefined, { 'x-forwarded-proto': 'https' });
    assert.match(https.headers.get('strict-transport-security'), /max-age/);
  } finally {
    for (const [key, value] of saved) db.setSetting(key, value);
    fs.rmSync(dir, { recursive: true, force: true });
    await web.close();
  }
});

await test('panel web 22: webhook pesanan dipasang sekali tekan, tanda tangan diperiksa, status dibaca ulang dari API', async () => {
  const hook = await import('../src/services/webhookPesanan.js');
  const { createNotifier } = await import('../src/notifier.js');
  const { getJadibotRuntime, setJadibotRuntime } = await import('../src/services/jadibot/runtime.js');
  const savedRuntime = getJadibotRuntime();
  const savedKey = config.sekalipay.apiKey;
  const saved = ['pembayaran.webhook', 'jadibot.webUrl'].map((key) => [key, db.getSetting(key)]);
  const web = await openJbWeb();
  const post = web.client('10.0.1.221');
  const SECRET = 'rahasia-uji-123';
  let remote = { callback_url: 'https://lain.test/hook' };
  const send = (body, secret = SECRET) => post(hook.WEBHOOK_PATH, body, { 'x-signature': crypto.createHash('sha256').update(`${body.data.ref_id}:${body.data.invoice}:${{ 'webhook.test': 'test', 'order.item.sent': 'item.sent' }[body.event] || body.data.status}:${secret}`).digest('hex') });
  const api = {
    webhookConfig: async () => ({ data: remote }),
    webhookSecret: async () => ({ data: { webhook_secret: SECRET } }),
    setWebhook: async ({ url, enabled }) => { remote = { callback_url: url, webhook_enabled: enabled }; },
    testWebhook: async () => { await send({ event: 'webhook.test', data: { ref_id: 'T', invoice: 'I' } }); },
    status: 'processing',
    calls: 0,
    async transaction(ref) {
      // Pemeriksa berkala dari tes lain bisa memakai API ini juga; yang dihitung hanya pesanan tes ini.
      if (['WH1', 'BUKAN-MILIK-BOT'].includes(ref)) api.calls += 1;
      await sleep(5);
      return { data: { ref_id: ref, status: api.status } };
    }
  };
  const sent = [];
  const sock = { sendMessage: async (jid, content) => { sent.push(content.text || 'gambar'); } };
  const notifier = createNotifier({ api, logger: null, getSock: () => sock });
  const savedNotify = config.notifications.enabled;
  try {
    config.sekalipay.apiKey = 'uji';
    config.notifications.enabled = true;
    for (const [key] of saved) db.setSetting(key, null);
    setJadibotRuntime({ ...savedRuntime, manager: web.manager, api });
    hook.setOrderChecker((ref) => notifier.check(ref));
    const test = { event: 'webhook.test', data: { ref_id: 'T', invoice: 'I' } };
    assert.equal((await send(test, '')).status, 401, 'belum dipasang: semua ditolak');
    assert.equal(hook.readWebhook().alasan, 'tanpa-kunci');

    const owner = web.client('10.0.1.222');
    await owner.login(config.owner.numbers[0]);
    db.setSetting('jadibot.webUrl', null);
    assert.equal((await owner('/api/admin/webhook', {})).status, 400, 'butuh alamat HTTPS');
    db.setSetting('jadibot.webUrl', 'https://toko.test');
    const clash = (await owner('/api/admin/webhook', {})).json.webhook;
    assert.deepEqual([clash.bentrok, clash.dipasang, remote.callback_url], ['https://lain.test/hook', 0, 'https://lain.test/hook'], 'webhook lain tidak ditimpa diam-diam');
    const done = await owner('/api/admin/webhook', { ganti: true });
    assert.deepEqual(remote, { callback_url: 'https://toko.test/webhook/pesanan', webhook_enabled: true });
    assert.ok(done.json.webhook.diuji >= done.json.webhook.dipasang && done.json.webhook.bentrok === '');
    assert.ok(!done.raw.toString().includes(SECRET), 'kunci tidak dikirim ke halaman');
    assert.equal((await owner('/api/admin/webhook-uji', {})).status, 200);
    const user = web.client('10.0.1.223');
    await user.login('6287700002223');
    assert.equal((await user('/api/admin/webhook', { ganti: true })).status, 403);

    // Kunci yang dibuat sendiri di halaman penyedia.
    assert.equal((await user('/api/admin/webhook-kunci', { kunci: 'kunci-lain-123' })).status, 403);
    assert.equal((await owner('/api/admin/webhook-kunci', { kunci: 'ada spasi di sini' })).status, 400);
    const manual = await owner('/api/admin/webhook-kunci', { kunci: ' kunci-manual-456 ' });
    assert.ok(manual.status === 200 && !manual.raw.toString().includes('kunci-manual-456'));
    assert.equal((await send({ event: 'order.paid', data: { ref_id: 'x', invoice: 'y', status: 'paid' } })).status, 401, 'pesanan berkunci salah selalu ditolak');
    assert.equal((await owner('/api/admin')).json.webhook.alasan, 'kunci-beda');
    assert.equal((await send(test, 'kunci-manual-456')).status, 200);
    // Kunci yang salah diperbaiki sendiri saat uji coba: dibuat ulang, dipasang, lalu diuji lagi.
    const repaired = (await owner('/api/admin/webhook-uji', {})).json.webhook;
    assert.deepEqual([repaired.gagal, repaired.diuji >= repaired.dipasang], ['', true]);
    assert.match(hook.readWebhook().secret, new RegExp(SECRET));
    // Uji coba asli penyedia: data hanya message dan user_id, dengan tanda tangan yang tidak dikenal.
    const signer = api.testWebhook;
    const real = { event: 'webhook.test', timestamp: '2027-01-02T16:14:00+07:00', data: { message: 'RAHASIA-PESAN', user_id: 77 } };
    const sign = (text) => ({ 'x-signature': crypto.createHash('sha256').update(text).digest('hex') });
    assert.equal((await post(hook.WEBHOOK_PATH, real, sign('asing'))).status, 200, 'masih dalam waktu tunggu uji coba owner');
    api.testWebhook = async () => { const res = await post(hook.WEBHOOK_PATH, real, sign('asing')); if (res.status !== 200) throw Object.assign(new Error('Test callback gagal.'), { status: 400, code: 'HTTP_400' }); };
    const reached = (await owner('/api/admin/webhook-uji', {})).json.webhook;
    assert.deepEqual([reached.gagal, reached.tanda, reached.ditolak, reached.diuji >= reached.dipasang], ['', false, 0, true]);
    assert.match(reached.bentuk, /data message, user_id; tanda tangan 64 huruf/);
    assert.ok(!reached.bentuk.includes('RAHASIA-PESAN'));
    assert.equal((await post(hook.WEBHOOK_PATH, real, sign(`test:test:test:${hook.readWebhook().secret}`))).status, 200);
    assert.equal(hook.readWebhook().tanda, true, 'bentuk tanda tangan uji yang dikenal tetap diperiksa');
    // Waktu tunggu tidak berlaku untuk pesanan, dan uji coba liar di luar waktunya ditolak.
    assert.equal(hook.receiveWebhook(JSON.stringify({ event: 'order.completed', data: { ref_id: 'x', invoice: 'y', status: 'completed' } }), 'a'.repeat(64)).status, 401);
    assert.equal(hook.receiveWebhook(JSON.stringify(real), 'a'.repeat(64), { now: Date.now() + 3_600_000 }).status, 401);
    db.setSetting('pembayaran.webhook', { ...hook.readWebhook(), ditolak: 0 });
    api.testWebhook = signer;
    await owner('/api/admin/webhook', {});
    const normalTest = api.testWebhook;
    api.testWebhook = async () => { throw Object.assign(new Error('IP belum terdaftar'), { status: 401, code: 'INVALID_IP' }); };
    assert.match((await owner('/api/admin/webhook-uji', {})).json.webhook.gagal, /whitelist.*HTTP 401, INVALID_IP, IP belum terdaftar/);
    const failed = (await owner('/api/admin/webhook', {})).json.webhook;
    assert.ok(failed.dipasang > 0 && /INVALID_IP/.test(failed.gagal), 'alasan gagal tampil setelah dipasang');
    api.testWebhook = normalTest;
    await owner('/api/admin/webhook-uji', {});
    assert.equal(hook.readWebhook().gagal, '');

    db.addOrder({ refId: 'WH1', jid: '6287700002224@s.whatsapp.net', itemName: 'Diamond', price: 21000, quantity: 1, status: 'processing', lastStatus: 'processing', terminal: false });
    const event = { event: 'order.completed', data: { ref_id: 'WH1', invoice: 'INV1', status: 'completed' } };
    assert.equal((await send(event, 'kunci-palsu')).status, 401);
    assert.equal((await post(hook.WEBHOOK_PATH, event)).status, 401);
    assert.equal(api.calls, 0);
    // Isi webhook tidak dipercaya: API masih bilang diproses, jadi pembeli belum dikabari.
    assert.equal((await send(event)).status, 200);
    await sleep(40);
    assert.deepEqual([db.getOrder('WH1').lastStatus, sent.length], ['processing', 0]);
    api.status = 'completed';
    await Promise.all([send(event), send(event), notifier.poll()]);
    await sleep(60);
    assert.equal(db.getOrder('WH1').lastStatus, 'completed');
    assert.equal(sent.filter((text) => /Update Pesanan[\s\S]*WH1/.test(text)).length, 1, 'kabar ganda hanya sekali dikirim');
    const before = api.calls;
    assert.equal((await send({ event: 'order.completed', data: { ref_id: 'BUKAN-MILIK-BOT', invoice: 'X', status: 'completed' } })).status, 200);
    await sleep(20);
    assert.equal(api.calls, before);
    assert.equal(hook.signatureOf({ event: 'order.item.sent', data: { ref_id: 'a', invoice: 'b', status: 'paid' } }, 'c'), crypto.createHash('sha256').update('a:b:item.sent:c').digest('hex'));
  } finally {
    config.notifications.enabled = savedNotify;
    config.sekalipay.apiKey = savedKey;
    hook.setOrderChecker(null);
    for (const [key, value] of saved) db.setSetting(key, value);
    setJadibotRuntime(savedRuntime);
    await web.close();
  }
});

await test('panel web 23: Casaku mengganti QRIS, saldo penyedia dijaga, dan pesanan menunggu saldo tanpa menagih ulang', async () => {
  const casaku = await import('../src/services/casaku.js');
  const pay = await import('../src/services/paymentService.js');
  const { dbFilePath } = await import('../src/services/backup.js');
  const { buildDataArchive } = await import('../src/services/cadanganWa.js');
  const { gunzipSync } = await import('node:zlib');
  const { getJadibotRuntime, setJadibotRuntime } = await import('../src/services/jadibot/runtime.js');
  const keyFile = path.join(path.dirname(dbFilePath()), 'casaku.key');
  const savedRuntime = getJadibotRuntime();
  const savedKey = config.sekalipay.apiKey;
  const savedUrl = db.getSetting('jadibot.webUrl');
  const SECRET = 'whsec-uji-123456';
  const LICENSE = 'lisensi-uji-123456';
  const trx = new Map();
  let deviceOnline = true;
  let deviceReply = {};
  let generateFails = false;
  casaku.setCasakuFetcher(async (url, options) => {
    const reply = (status, data, message) => Response.json({ status, data, message }, { status });
    if (options.headers['x-license-key'] !== LICENSE) return reply(401, null, 'License tidak valid');
    const body = options.body ? JSON.parse(options.body) : null;
    if (url.endsWith('/api/profile')) return reply(200, { storeName: 'Uji' });
    if (url.endsWith('/api/device/check')) return deviceOnline ? reply(200, deviceReply) : reply(403, null, 'Tidak ada perangkat online');
    if (url.endsWith('/api/generate/v2/qris')) {
      if (generateFails) return reply(500, null, 'Server error');
      assert.deepEqual([body.qr_id, body.packageIds, body.useUniqueCode], ['986b2a0a-5c95-4177-9800-02d84a35338e', ['id.dana'], true]);
      const id = `txn_${trx.size + 1}`;
      trx.set(id, { transactionId: id, totalAmount: body.amount + 24, status: 'pending' });
      return reply(200, { ...trx.get(id), originalAmount: body.amount, qr_string: `00020101${id}` });
    }
    if (url.endsWith('/check-status')) return reply(200, trx.get(body.transactionId));
    return reply(404);
  });
  let balance = 50_000;
  const orders = [];
  const api = {
    items: async () => [{ id: 501, itemId: 501, price: 20000, stock: null, orderProcess: 'h2h', displayName: 'Diamond', productName: 'Mobile Legends', variantName: 'Diamond', category: 'Game', requiredFields: [{ key: 'target', label: 'User ID', required: true }], raw: {} }],
    itemDetail: async () => ({ data: { price: 20000 } }),
    balance: async () => ({ data: { balance } }),
    channels: async () => ({ data: [{ service: 'QRIS_CUSTOM', status: 'on', minimum: 1000 }] }),
    topupBalance: async ({ refId, code, amount }) => { assert.equal(code, 'QRIS_CUSTOM'); return { data: { ref_id: refId, amount, price: amount, status: 'pending', qr_link: 'https://x.test/q.png' } }; },
    transaction: async () => { throw Object.assign(new Error('x'), { code: 'NOT_FOUND', status: 404 }); },
    createOrder: async (order) => {
      if (balance < 20000) throw Object.assign(new Error('x'), { code: 'BALANCE_IS_INSUFFICIENT' });
      balance -= 20000;
      orders.push(order.refId);
      return { data: { ref_id: order.refId, status: 'processing' } };
    }
  };
  const sent = [];
  const sock = { user: { id: '6281100000098@s.whatsapp.net' }, sendMessage: async (jid, content) => { sent.push({ jid, text: JSON.stringify(content) }); return { key: { id: 'x' } }; }, relayMessage: async (jid, content) => { sent.push({ jid, text: JSON.stringify(content) }); return 'x'; } };
  const web = await openJbWeb();
  const poll = () => pay.pollPendingPayments({ force: true, api, sock, logger: null });
  try {
    config.sekalipay.apiKey = 'uji';
    db.setSetting('jadibot.webUrl', 'https://toko.test');
    pay.configurePayment({ api, getSock: () => sock });
    setJadibotRuntime({ ...savedRuntime, manager: web.manager, api });
    const owner = web.client('10.0.1.231');
    await owner.login(config.owner.numbers[0]);
    const user = web.client('10.0.1.232');
    await user.login('6287700002232');
    const form = { lisensi: LICENSE, qrId: '986b2a0a-5c95-4177-9800-02d84a35338e', aplikasi: 'id.dana', rahasia: SECRET };
    assert.equal((await user('/api/admin/casaku', form)).status, 403);
    for (const wrong of [{ lisensi: '' }, { lisensi: 'kunci-salah-999' }, { qrId: '../x' }, { aplikasi: 'com.lain' }]) assert.ok((await owner('/api/admin/casaku', { ...form, ...wrong })).status >= 400, JSON.stringify(wrong));
    assert.equal(casaku.casakuActive(), false, 'kunci yang ditolak tidak mengaktifkan apa pun');
    const on = await owner('/api/admin/casaku', form);
    assert.deepEqual([on.status, on.json.casaku.aktif, on.json.casaku.alamat], [200, true, 'https://toko.test/webhook/bayar']);
    assert.ok(!on.raw.toString().includes(LICENSE) && !on.raw.toString().includes(SECRET), 'kunci tidak dikirim ke halaman');
    assert.equal(fs.statSync(keyFile).mode & 0o077, 0);
    assert.ok(!gunzipSync(buildDataArchive({ dir: path.dirname(keyFile) }).buffer).includes(LICENSE), 'kunci tidak ikut cadangan');
    assert.equal((await owner('/api/admin/casaku', { ...form, lisensi: '', rahasia: '' })).status, 200, 'kunci lama tetap dipakai');
    deviceOnline = false;
    assert.match((await owner('/api/admin/casaku-cek', {})).json.error, /Tidak ada perangkat online/);
    deviceOnline = true;
    casaku.resetCasakuHealth();

    const buy = { id: '501', jumlah: 1, isian: { target: '12345' } };
    const total = (await user('/api/topup/cek', buy)).json.total;
    const first = (await user('/api/topup/bayar', { ...buy, total })).json;
    assert.equal(first.tagihan[0].bayar.replace(/\s/g, ''), 'Rp20.024', 'dengan kode unik');
    const image = await user(`/api/topup/qr?id=${first.baru}`);
    assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png']);

    // Saldo tinggal cukup untuk tagihan yang sudah terbuka: tagihan baru memakai QRIS penyedia, yang mengisi saldo.
    const bill = async (nomor) => {
      const res = await user('/api/topup/bayar', { ...buy, isian: { target: nomor }, total });
      assert.equal(res.status, 200, res.raw.toString());
      const record = db.getPendingPurchase(res.json.baru);
      assert.equal((await user('/api/topup/batal', { id: res.json.baru })).status, 200);
      db.deletePendingPurchase(res.json.baru);
      return record.channel;
    };
    balance = 30_000;
    assert.equal(await bill('999'), 'QRIS_CUSTOM');
    assert.equal(trx.size, 1);
    // HP pendeteksi mati, lalu pulih.
    balance = 500_000;
    for (const reply of [{ online: false }, { devices: [] }, [{ status: 'offline' }]]) {
      deviceReply = reply;
      casaku.resetCasakuHealth();
      assert.equal(await bill('998'), 'QRIS_CUSTOM', JSON.stringify(reply));
    }
    assert.match((await owner('/api/admin')).json.casaku.alasan, /HP dengan aplikasi Casaku/);
    assert.equal(sent.filter((item) => /Casaku tidak bisa dipakai/.test(item.text)).length, config.owner.numbers.length, 'owner dikabari sekali');
    deviceReply = { devices: [{ online: true }, { online: false }] };
    casaku.resetCasakuHealth();
    // Casaku menolak saat QRIS dibuat: pembeli langsung mendapat QRIS penyedia.
    generateFails = true;
    assert.equal(await bill('997'), 'QRIS_CUSTOM');
    generateFails = false;
    assert.equal(await bill('996'), 'QRIS_CUSTOM', 'diistirahatkan sebentar setelah gagal');
    casaku.resetCasakuHealth();
    sent.length = 0;

    // Kabar lunas palsu ditolak, kabar asli tetap dicek ulang ke Casaku.
    const payload = Buffer.from(JSON.stringify({ transactionId: 'txn_1', amount: 20024, status: 'paid' }));
    const hook = (secret) => web.client('10.0.1.233')('/webhook/bayar', payload, { 'x-casaku-signature': crypto.createHmac('sha256', secret).update(payload).digest('hex') });
    assert.equal((await hook('palsu-palsu')).status, 401);
    assert.equal((await hook(SECRET)).status, 200);
    await sleep(40);
    assert.equal(orders.length, 0, 'Casaku belum menyatakan lunas');

    // Lunas tetapi saldo terlanjur habis: pembeli tidak ditagih lagi dan pesanannya menunggu.
    trx.get('txn_1').status = 'paid';
    balance = 1000;
    await hook(SECRET);
    await sleep(60);
    await poll();
    const waiting = db.getPendingPurchase(first.baru);
    assert.deepEqual([orders.length, waiting.status, waiting.waitingBalance], [0, 'paid', true]);
    const mine = sent.filter((item) => item.jid.startsWith('6287700002232'));
    assert.equal(mine.length, 1);
    assert.match(mine[0].text, /tidak perlu membayar lagi/);
    assert.equal(sent.filter((item) => /Saldo penyedia kurang/.test(item.text)).length, config.owner.numbers.length);
    balance = 25_000;
    await poll();
    await poll();
    assert.deepEqual([orders.length, balance, db.getPendingPurchase(first.baru)], [1, 5000, null], 'diproses sekali setelah saldo terisi');

    // HP mati saat pembeli membayar: laporannya baru datang setelah tagihan kedaluwarsa, dan tetap diproses.
    balance = 500_000;
    const late = (await user('/api/topup/bayar', { ...buy, isian: { target: '555' }, total })).json.baru;
    const lateId = [...trx.keys()].at(-1);
    assert.equal(db.getPendingPurchase(late).channel, 'CASAKU_QRIS');
    db.updatePendingPurchase(late, { expiresAt: Date.now() - 600_000 });
    trx.get(lateId).status = 'expired';
    await poll();
    await poll();
    assert.equal(db.getPendingPurchase(late).status, 'cancel_requested');
    assert.ok(!(await user('/api/topup/pesanan')).json.tagihan.some((item) => item.id === late), 'tidak ditampilkan lagi');
    assert.equal(orders.length, 1);
    trx.get(lateId).status = 'paid';
    await poll();
    assert.deepEqual([orders.length, db.getPendingPurchase(late)], [2, null]);

    // Paket jadibot memakai QRIS yang sama.
    db.setJbInstance('6287700002234', { ownerJid: '6287700002232@s.whatsapp.net', number: '6287700002234', status: 'EXPIRED', expiresAt: 1 });
    const plan = (await user('/api/bot')).json && config.jadibot && (await import('../src/services/jadibot/payment.js')).jbPlans()[0];
    assert.equal((await user('/api/pesan', { nomor: '6287700002234', paket: plan.id, metode: 'auto' })).status, 200);
    assert.equal((await user('/api/qris?nomor=6287700002234')).headers.get('content-type'), 'image/png');
    trx.get([...trx.keys()].at(-1)).status = 'paid';
    const { pollPendingJbOrders } = await import('../src/services/jadibot/payment.js');
    await pollPendingJbOrders({ api, manager: web.manager });
    assert.equal(db.listJbOrders().findLast((item) => item.number === '6287700002234').status, 'PAID');

    assert.equal((await owner('/api/admin/casaku-mati', {})).json.casaku.aktif, false);
    assert.equal(casaku.isCasakuBill(first.baru), true, 'tagihan lama tetap dikenali');
  } finally {
    pay.stopPoller();
    fs.rmSync(keyFile, { force: true });
    casaku.setCasakuFetcher(null);
    config.sekalipay.apiKey = savedKey;
    db.setSetting('jadibot.webUrl', savedUrl);
    db.setSetting('casaku.tagihan', null);
    for (const record of db.listPendingPurchases()) if (record.web) db.deletePendingPurchase(record.topupRefId);
    await web.close();
    setJadibotRuntime(savedRuntime);
  }
});

await test('panel web 24: pesanan lunas yang gagal di penyedia punya alasan dan bisa diproses ulang tanpa membayar lagi', async () => {
  const pay = await import('../src/services/paymentService.js');
  const { createNotifier } = await import('../src/notifier.js');
  const { normalizeCatalog } = await import('../src/sekalipay.js');
  const { parseFieldInput, getFormRequirements } = await import('../src/services/catalogForm.js');
  const { getJadibotRuntime, setJadibotRuntime } = await import('../src/services/jadibot/runtime.js');
  const savedRuntime = getJadibotRuntime();
  const savedKey = config.sekalipay.apiKey;
  const savedNotify = config.notifications.enabled;
  const savedUrl = db.getSetting('jadibot.webUrl');
  const rows = normalizeCatalog({ data: [
    { id: 1, name: 'Pulsa', products: [{ id: 21, name: 'Telkomsel', variants: [{ id: 701, name: '10.000', price: 11000, order_process: 'h2h', required_fields: [{ key: 'note', label: 'Nomor tujuan' }] }] }] },
    { id: 2, name: 'Game', products: [{ id: 22, name: 'Mobile Legends', variants: [{ id: 702, name: '86', price: 20000, order_process: 'h2h', required_fields: [{ key: 'note', label: 'User ID' }, { key: 'zone_id', label: 'Zone ID' }] }] }] }] });
  const step = (row, key) => getFormRequirements(row).steps.find((item) => item.key === key);
  const target = (row, value) => parseFieldInput(row, step(row, 'target'), value).value;
  assert.deepEqual(['6281234567890', '+62 812-3456-7890', '081234567890'].map((value) => target(rows[0], value)), Array(3).fill('081234567890'));
  assert.deepEqual([target(rows[1], '12345678 (9012)'), target(rows[1], '12345678(9012)'), target(rows[1], '6281234567890')], ['12345678', '12345678', '6281234567890'], 'User ID game tidak diubah menjadi nomor HP');

  assert.equal(target(rows[0], '81234567890'), '081234567890', 'angka 0 di depan dilengkapi');
  assert.equal(parseFieldInput(rows[0], step(rows[0], 'target'), '12345').ok, false);
  const plain = (category, product, value) => {
    const [row] = normalizeCatalog({ data: [{ id: 1, name: category, products: [{ id: 1, name: product, variants: [{ id: 1, name: '10', price: 1000, order_process: 'h2h', required_fields: [{ key: 'note', label: 'User ID' }] }] }] }] });
    return target(row, value);
  };
  for (const [category, product, number] of [['PPOB', 'Telkomsel 10K', '6281234567890'], ['Indosat', 'IM3', '6285712345678'], ['Umum', 'Three 5K', '6289612345678'], ['E-Wallet', 'DANA', '6281234567890']]) assert.equal(plain(category, product, number), number.replace('62', '0'), `${category} ${product}`);
  // Nomor operator lain ditolak sebelum dibayar.
  const mismatch = parseFieldInput(rows[0], step(rows[0], 'target'), '085712345678');
  assert.ok(!mismatch.ok && /nomor Indosat.*untuk Telkomsel/.test(mismatch.message));
  assert.equal(plain('Pulsa', 'Pulsa All Operator', '085712345678'), '085712345678');
  // Nama kolom tujuan boleh berbeda, tetapi yang dikirim tetap string biasa.
  const { buildCart } = await import('../src/services/catalogForm.js');
  for (const fields of [[{ key: 'customer_no', label: 'Nomor HP' }], [{ key: 'phone_number', label: 'Nomor HP' }], [{ key: 'kolom_baru', label: 'Nomor HP' }], [{ key: 'note', label: 'Nomor HP' }, { key: 'quantity', label: 'Jumlah' }], [{ key: 'note', label: 'Nomor HP' }, { key: 'nama', label: 'Nama', required: false }]]) {
    const [row] = normalizeCatalog({ data: [{ id: 1, name: 'Pulsa', products: [{ id: 1, name: 'Telkomsel', variants: [{ id: 1, name: '2.000', price: 1000, order_process: 'h2h', required_fields: fields }] }] }] });
    const steps = getFormRequirements(row).steps;
    assert.equal(steps.filter((item) => item.kind !== 'extra').length, 1);
    assert.deepEqual(buildCart(row, { fields: { target: '081234567890', 'extra:nama': 'Budi' } }), { item_id: 1, quantity: 1, note: '081234567890' });
  }
  assert.deepEqual([plain('PLN', 'Token PLN', '81234567890'), plain('Game', 'Free Fire', '81234567890')], ['81234567890', '81234567890'], 'nomor meter dan ID game tidak diubah');
  const bills = new Map();
  const made = new Map();
  let refuse = '';
  let lost = false;
  const api = {
    items: async () => rows,
    itemDetail: async () => ({ data: { price: 11000, purchase_check: { purchasable: false, code: 'BALANCE_IS_INSUFFICIENT' } } }),
    channels: async () => ({ data: [{ service: 'QRIS_CUSTOM', status: 'on', minimum: 1 }] }),
    topupBalance: async ({ refId, amount }) => { bills.set(refId, { ref_id: refId, amount, price: amount, status: 'pending', qr_link: 'https://x.test/q.png' }); return { data: bills.get(refId) }; },
    transaction: async (ref) => {
      if (bills.has(ref)) return { data: bills.get(ref) };
      if (made.has(ref)) return made.get(ref);
      throw Object.assign(new Error('x'), { code: 'TRX_NOT_FOUND', status: 404 });
    },
    createOrder: async ({ refId, note }) => {
      if (refuse) throw Object.assign(new Error('x'), { code: refuse });
      assert.ok(!made.has(refId), 'ref yang sama tidak dikirim dua kali');
      made.set(refId, { data: { ref_id: refId, status: 'paid', amount: 11000, items: [{ note }] }, h2h_results: [] });
      if (lost) throw Object.assign(new Error('x'), { code: 'TIMEOUT' });
      return made.get(refId);
    }
  };
  const sent = [];
  const sock = { user: { id: '6281100000098@s.whatsapp.net' }, sendMessage: async (jid, content) => { sent.push({ jid, text: content.text || JSON.stringify(content) }); return { key: { id: 'x' } }; }, relayMessage: async (jid, content) => { sent.push({ jid, text: JSON.stringify(content) }); return 'x'; } };
  const mine = '6287700002242@s.whatsapp.net';
  const fail = (ref, reason) => { const trx = made.get(ref); trx.data.status = 'refunded'; trx.h2h_results = [{ variant_id: 701, sn: `failed: ${reason}`, dispatch_status: 'failed' }]; };
  const notifier = createNotifier({ api, logger: null, getSock: () => sock });
  const web = await openJbWeb();
  const poll = () => pay.pollPendingPayments({ force: true, api, sock, logger: null });
  try {
    config.sekalipay.apiKey = 'uji';
    config.notifications.enabled = true;
    db.setSetting('jadibot.webUrl', 'https://toko.test');
    pay.configurePayment({ api, getSock: () => sock });
    setJadibotRuntime({ ...savedRuntime, manager: web.manager, api });
    const user = web.client('10.0.1.242');
    await user.login('6287700002242');
    const buy = async (nomor) => {
      const isi = { id: '701', isian: { target: nomor } };
      const { json } = await user('/api/topup/cek', isi);
      const bill = (await user('/api/topup/bayar', { ...isi, total: json.total })).json;
      assert.ok(bill.baru, 'saldo penyedia yang masih kosong tidak menghalangi, karena diisi oleh pembayaran ini');
      return bill.baru;
    };
    // Produk gangguan saat pembayaran masuk: menunggu, bukan gagal.
    const ref = await buy('6281299990000');
    bills.get(ref).status = 'paid';
    refuse = 'PRODUCT_TEMPORARILY_UNAVAILABLE';
    await poll();
    await poll();
    assert.equal(db.getPendingPurchase(ref).status, 'paid');
    assert.equal(sent.filter((item) => item.jid === mine && /antrean/.test(item.text)).length, 1, 'pembeli dikabari sekali');
    refuse = '';
    await poll();
    assert.equal(made.size, 1);
    const [first] = made.keys();
    assert.equal(made.get(first).data.items[0].note, '081299990000', 'nomor dikirim dengan awalan 08');

    // Penyedia menggagalkan: pembeli dan owner tahu alasannya.
    fail(first, 'Nomor tidak valid');
    sent.length = 0;
    await notifier.check(first);
    const toBuyer = sent.find((item) => item.jid === mine).text;
    assert.match(toBuyer, /gagal diproses[\s\S]*Nomor tidak valid[\s\S]*tidak hangus[\s\S]*Hubungi admin/);
    assert.doesNotMatch(toBuyer, /saldo dikembalikan/);
    const toOwner = sent.find((item) => item.jid.startsWith(config.owner.numbers[0])).text;
    assert.match(toOwner, /Nomor tidak valid[\s\S]*bukan\* ke pembeli/);
    const row = (await user('/api/topup/pesanan')).json.riwayat.find((item) => item.id === first);
    assert.deepEqual([row.status, row.ulang.alasan, row.ulang.isian[0].nilai], ['Gagal', 'Nomor tidak valid', '081299990000']);

    const other = web.client('10.0.1.243');
    await other.login('6287700002243');
    assert.equal((await other('/api/topup/ulang', { id: first, isian: { target: '081200000000' } })).status, 404);
    // Jawaban hilang: percobaan berikutnya menemukan pesanan yang sama.
    lost = true;
    const both = await Promise.all([1, 2].map(() => user('/api/topup/ulang', { id: first, isian: { target: '081277770000' } })));
    const codes = both.map((item) => item.status).sort();
    assert.ok(codes[0] === 200 && [404, 429].includes(codes[1]), codes.join());
    lost = false;
    assert.equal(made.size, 2, 'satu pesanan pengganti saja');
    const second = [...made.keys()][1];
    assert.equal(made.get(second).data.items[0].note, '081277770000');
    assert.equal(bills.size, 1, 'tidak ada tagihan baru');
    assert.equal((await user('/api/topup/ulang', { id: first, isian: { target: '081277770000' } })).status, 404, 'tidak bisa dipakai dua kali');

    // Sebagian sudah terkirim: harus lewat admin. Status lokal yang keliru tidak dipercaya.
    fail(second, 'Gagal');
    await notifier.check(second);
    made.get(second).h2h_results[0].delivered_units = 1;
    assert.equal((await user('/api/topup/ulang', { id: second, isian: { target: '081277770000' } })).status, 409);
    made.get(second).h2h_results[0].delivered_units = 0;
    made.get(second).data.status = 'completed';
    assert.equal((await user('/api/topup/ulang', { id: second, isian: { target: '081277770000' } })).status, 409);
    made.get(second).data.status = 'failed';
    refuse = 'PRODUCT_TEMPORARILY_UNAVAILABLE';
    assert.equal((await user('/api/topup/ulang', { id: second, isian: { target: '081277770000' } })).status, 502);
    refuse = '';
    assert.equal((await user('/api/topup/ulang', { id: second, isian: { target: '081277770000' } })).status, 200, 'penolakan pasti boleh dicoba lagi');
    assert.equal(made.size, 3);
  } finally {
    pay.stopPoller();
    config.sekalipay.apiKey = savedKey;
    config.notifications.enabled = savedNotify;
    db.setSetting('jadibot.webUrl', savedUrl);
    for (const record of db.listPendingPurchases()) if (record.web) db.deletePendingPurchase(record.topupRefId);
    await web.close();
    setJadibotRuntime(savedRuntime);
  }
});

await test('panel web 25: temuan dokumentasi penyedia: tipe produk, kode galat, QR terlambat, bayar di detik terakhir, dan pesanan ditolak', async () => {
  const pay = await import('../src/services/paymentService.js');
  const { SekaliPayClient, normalizeCatalog } = await import('../src/sekalipay.js');
  const { getFormRequirements, buildCart } = await import('../src/services/catalogForm.js');
  const { ensureLock } = await import('../src/services/orderService.js');
  const { createBill } = await import('../src/services/casaku.js');
  const { getJadibotRuntime, setJadibotRuntime } = await import('../src/services/jadibot/runtime.js');
  const http = await import('node:http');
  const rows = normalizeCatalog({ data: [{ id: 1, name: 'Campur', products: [{ id: 1, name: 'Produk', variants: [
    { id: 1, name: 'Diamond', price: 20000, order_process: 'vip' },
    { id: 2, name: 'Followers', sku: 'SMM-2', price: 20, order_process: 'h2h' },
    { id: 3, name: 'PLN', price: 2500, order_process: 'h2h', provider_meta: { postpaid: true } },
    { id: 4, name: 'Pulsa', price: 11000, stock: 5, order_process: 'h2h', required_fields: [{ key: 'note', label: 'Nomor tujuan' }] }] }] }] });
  assert.deepEqual(getFormRequirements(rows[0]).steps.map((item) => item.key), ['target'], 'tipe vip meminta User ID');
  assert.deepEqual(JSON.parse(buildCart(rows[1], { fields: { target: 'https://x.test/a' } }, { quantity: 100 }).note), { target: 'https://x.test/a', opt_smm: [], comment_smm: '' });
  assert.equal(getFormRequirements(rows[2]).isPostpaid, true);
  assert.equal(await ensureLock({ lockStock: async () => { throw Object.assign(new Error('x'), { code: 'ITEM_NOT_FOUND' }); } }, { row: rows[3], quantity: 1 }), null, 'kunci stok yang gagal tidak menggagalkan H2H');

  const replies = [[400, { message: 'ITEM_ID_NOT_VALID=123' }], [422, { message: 'Data tidak valid.', errors: { 'carts.0.note': ['Note maksimal 50 karakter.'] } }], [422, { message: 'REQUIRED_FIELD_MISSING', error: 'User ID wajib diisi.', field: 'carts.0.note' }]];
  const server = http.createServer((req, res) => { const [status, body] = replies.shift(); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const savedFetch = globalThis.fetch;
  globalThis.fetch = networkFetch;
  const real = new SekaliPayClient({ baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k' });
  const problem = () => real.createOrder({ itemId: 1, note: 'x' }).then(() => null, (error) => `${error.code}|${error.message}`);
  const seen = [await problem(), await problem(), await problem()];
  globalThis.fetch = savedFetch;
  server.close();
  assert.deepEqual(seen, ['ITEM_ID_NOT_VALID|ITEM_ID_NOT_VALID=123', 'HTTP_422|carts.0.note: Note maksimal 50 karakter.', 'REQUIRED_FIELD_MISSING|User ID wajib diisi.']);

  let asked = 0;
  const slow = await createBill({ topupBalance: async () => ({ data: { ref_id: 'R', status: 'pending', qr_link: null, payment_link: null } }), transaction: async () => ({ data: { ref_id: 'R', status: 'pending', qr_link: (asked += 1) > 1 ? 'https://x.test/q.png' : null } }) }, { refId: 'R', code: 'QRIS_CUSTOM', amount: 1000 });
  assert.deepEqual([slow.data.qr_link, asked], ['https://x.test/q.png', 2], 'ditunggu dengan ref yang sama');

  const savedRuntime = getJadibotRuntime();
  const savedKey = config.sekalipay.apiKey;
  const bills = new Map();
  const orders = [];
  let refuse = true;
  let brokenOnce = false;
  const api = {
    items: async () => rows,
    itemDetail: async () => ({ data: { price: 11000 } }),
    channels: async () => ({ data: [{ service: 'QRIS_CUSTOM', status: 'on', minimum: 1 }] }),
    topupBalance: async ({ refId, amount }) => { bills.set(refId, { ref_id: refId, amount, price: amount, status: 'pending', qr_link: 'https://x.test/q.png' }); return { data: bills.get(refId) }; },
    transaction: async (ref) => {
      if (ref.startsWith('LAMA')) return { data: { ref_id: ref, status: 'refunded' }, h2h_results: [{ sn: 'failed: Nomor tujuan salah', dispatch_status: 'failed' }] };
      if (!bills.has(ref)) throw Object.assign(new Error('x'), { code: 'TRX_NOT_FOUND', status: 404 });
      if (brokenOnce) { brokenOnce = false; throw Object.assign(new Error('x'), { code: 'HTTP_5XX', status: 502 }); }
      return { data: bills.get(ref) };
    },
    lockStock: async () => { throw Object.assign(new Error('x'), { code: 'LOCK_NOT_REQUIRED' }); },
    createOrder: async (order) => {
      if (refuse) throw Object.assign(new Error('Note maksimal 50 karakter.'), { code: 'HTTP_422', status: 422 });
      orders.push(order);
      return { data: { ref_id: order.refId, status: 'paid' } };
    }
  };
  const sent = [];
  const sock = { user: { id: '6281100000098@s.whatsapp.net' }, sendMessage: async (jid, content) => { sent.push({ jid, text: JSON.stringify(content) }); return { key: { id: 'x' } }; }, relayMessage: async (jid, content) => { sent.push({ jid, text: JSON.stringify(content) }); return 'x'; } };
  const web = await openJbWeb();
  const poll = () => pay.pollPendingPayments({ force: true, api, sock, logger: null });
  try {
    config.sekalipay.apiKey = 'uji';
    pay.configurePayment({ api, getSock: () => sock });
    setJadibotRuntime({ ...savedRuntime, manager: web.manager, api });
    const user = web.client('10.0.1.251');
    await user.login('6287700002251');
    const owner = web.client('10.0.1.252');
    await owner.login(config.owner.numbers[0]);
    const buy = async () => {
      const isi = { id: '4', isian: { target: '081233334444' } };
      const res = await user('/api/topup/bayar', { ...isi, total: (await user('/api/topup/cek', isi)).json.total });
      assert.equal(res.status, 200, res.raw.toString());
      return res.json.baru;
    };
    // Dibayar di detik terakhir, lalu penyedia sempat gangguan saat dicek.
    const ref = await buy();
    db.updatePendingPurchase(ref, { expiresAt: Date.now() - 5000 });
    bills.get(ref).status = 'paid';
    brokenOnce = true;
    await poll();
    assert.ok(db.getPendingPurchase(ref), 'gangguan bukan bukti belum dibayar');
    await poll();
    // Penyedia menolak pesanannya: tercatat lunas, alasannya jelas, dan bisa diproses ulang.
    assert.match(sent.filter((item) => item.jid.startsWith(config.owner.numbers[0])).map((item) => item.text).join(), /Jawaban penyedia: HTTP_422: Note maksimal 50 karakter/);
    const mine = (await user('/api/topup/pesanan')).json;
    assert.deepEqual([mine.tagihan.length, mine.riwayat[0].status, Boolean(mine.riwayat[0].ulang)], [0, 'Gagal', true]);
    db.addOrder({ refId: 'LAMA1', jid: '6287700002253@s.whatsapp.net', itemId: 4, itemName: 'Pulsa', price: 11000, quantity: 1, status: 'refunded', lastStatus: 'refunded', terminal: true });
    assert.equal((await user('/api/admin/topup')).status, 403);
    assert.equal((await user('/api/admin/topup-ulang', { id: 'LAMA1', isian: {} })).status, 403);
    const list = (await owner('/api/admin/topup')).json;
    const old = list.find((item) => item.id === 'LAMA1');
    assert.deepEqual([old.alasan, old.ulang.isian.length], ['Nomor tujuan salah', 1], 'alasan pesanan lama diambil dari penyedia');
    assert.match(list.find((item) => item.id === mine.riwayat[0].id).alasan, /HTTP_422: Note maksimal/);
    refuse = false;
    assert.equal((await user('/api/topup/ulang', { id: mine.riwayat[0].id, isian: { target: '081233334444' } })).status, 200);
    assert.equal(db.getPendingPurchase(ref), null);
    assert.equal((await owner('/api/admin/topup-ulang', { id: 'LAMA1', isian: { target: '6281255556666' } })).status, 200);
    assert.deepEqual([orders.length, orders[1].note], [2, '081255556666']);
    assert.ok(!(await owner('/api/admin/topup')).json.some((item) => item.id === 'LAMA1'));
    // Tidak dibayar sampai lewat batas: selesai seperti biasa.
    const unpaid = await buy();
    db.updatePendingPurchase(unpaid, { expiresAt: Date.now() - 5000 });
    await poll();
    assert.equal(db.getPendingPurchase(unpaid), null);
  } finally {
    pay.stopPoller();
    config.sekalipay.apiKey = savedKey;
    for (const record of db.listPendingPurchases()) if (record.web) db.deletePendingPurchase(record.topupRefId);
    await web.close();
    setJadibotRuntime(savedRuntime);
  }
});

await test('diezy: perintah AI hanya aktif dengan kunci, kunci tidak bocor, dan versi lama jadi cadangan', async () => {
  const { default: plugin, jobs } = await import('../src/plugins/diezy.js');
  const { setDiezyFetcher } = await import('../src/services/diezy.js');
  const { FEATURE_GROUPS } = await import('../src/plugins/menu.js');
  const { COMMAND_CATALOG } = await import('../src/services/commandCatalog.js');
  const shown = new Set([...FEATURE_GROUPS.flatMap((group) => group.commands), ...COMMAND_CATALOG].map((item) => item.cmd));
  for (const name of ['gemini', 'flux', 'aivideo', 'veo', 'fakewa', 'suara', 'deepl']) assert.ok(!shown.has(name), `${name} tidak tampil tanpa kunci`);
  const savedKey = config.diezy.apiKey;
  const savedUrl = db.getSetting('jadibot.webUrl');
  const png = renderQrPng('uji', { width: 200 });
  const calls = [];
  let fail = false;
  let limited = 0;
  const photo = { key: { id: 'f' }, message: { imageMessage: { mimetype: 'image/png', fileLength: 100 } } };
  const run = async (text, { quoted = null, sender = '6287700002311@s.whatsapp.net' } = {}) => {
    const out = [];
    const ctx = { jid: sender, sender, senderNumber: sender.split('@')[0], pushName: 'Budi', message: { key: { id: 'm' }, message: { conversation: text } }, quoted, downloadMedia: async () => png, sendText: async (value) => out.push(value), sock: { profilePictureUrl: async () => 'https://pps.test/a.jpg', sendMessage: async (jid, content) => out.push(content) }, logger: null };
    const handled = await plugin.onMessage(ctx, { text });
    await Promise.all(jobs);
    return { handled, out };
  };
  const p = config.bot.prefix;
  const web = await openJbWeb();
  try {
    config.diezy.apiKey = '';
    assert.equal((await run(`${p}gemini hai`)).handled, false);
    config.diezy.apiKey = 'kunci-uji-rahasia';
    db.setSetting('jadibot.webUrl', web.base.replace('http:', 'https:'));
    setDiezyFetcher(async (url) => {
      const link = new URL(url);
      calls.push(link);
      if (fail) return Response.json({ status: false, error: 'rusak kunci-uji-rahasia' }, { status: 500 });
      const binary = (type, body = png) => new Response(body, { headers: { 'content-type': type } });
      switch (link.pathname) {
        case '/ai/gemini': return Response.json({ status: true, result: `Jawab: ${link.searchParams.get('prompt')}` });
        case '/api/tools/deepl': return Response.json({ status: true, result: { target_language: link.searchParams.get('target_lang') === 'KO' ? 'EN' : link.searchParams.get('target_lang'), translated_text: 'terjemahan deepl' } });
        case '/ai/translate': return Response.json({ status: true, result: { translation: 'terjemahan cadangan' } });
        case '/tools/text-to-speech': return binary('audio/mpeg');
        case '/ai/flux': return Response.json({ status: true, result: { url: 'https://hasil.test/a.png' } });
        case '/ai/veo31': return Response.json({ status: true, result: 'https://hasil.test/v.mp4' });
        case '/imagecreator/removebg': case '/imagecreator/fakewa': return binary('image/png');
        case '/a.png': if (limited) { limited -= 1; return Response.json({ error: { message: 'Free limit reached. Retry after 0.01s' } }, { status: 402 }); } return binary('image/png');
        default: return binary('video/mp4');
      }
    });
    assert.deepEqual((await run(`${p}gemini apa kabar`)).out, ['Jawab: apa kabar']);
    assert.deepEqual((await run(`${p}deepl jepang selamat pagi`)).out, ['terjemahan deepl']);
    assert.equal(calls.at(-1).searchParams.get('target_lang'), 'JA');
    assert.deepEqual((await run(`${p}deepl ko halo`)).out, ['terjemahan cadangan'], 'bahasa yang diabaikan DeepL memakai cadangan');
    await run(`${p}deepl di mana kamu`);
    assert.deepEqual([calls.at(-1).searchParams.get('target_lang'), calls.at(-1).searchParams.get('text')], ['ID', 'di mana kamu'], 'kata "di" bukan kode bahasa');
    assert.equal((await run(`${p}suara halo`)).out[0].mimetype, 'audio/mpeg');
    limited = 1;
    const image = (await run(`${p}flux 9:16 kota malam`)).out.at(-1);
    assert.equal(limited, 0, 'batas 45 detik dicoba lagi sendiri');
    assert.equal(calls.find((link) => link.pathname === '/ai/flux').searchParams.get('prompt'), 'terjemahan deepl', 'deskripsi diterjemahkan dulu');
    assert.ok(image.image.length && image.caption === 'kota malam');
    assert.equal(calls.find((link) => link.pathname === '/ai/flux').searchParams.get('aspect_ratio'), '9:16');

    // Foto disajikan dari web sendiri, sementara dan tidak bisa ditebak.
    const noPhoto = (await run(`${p}veo melambai`)).out;
    assert.ok(noPhoto.length === 1 && /balas foto/.test(noPhoto[0]));
    assert.ok((await run(`${p}veo melambai`, { quoted: photo })).out.at(-1).video.length);
    const shared = calls.find((link) => link.pathname === '/ai/veo31').searchParams.get('url');
    assert.match(shared, /\/sementara\/[0-9a-f]{48}$/);
    const served = await web.client('10.0.1.231')(new URL(shared).pathname);
    assert.deepEqual([served.status, served.raw.equals(png)], [200, true]);
    assert.equal((await web.client('10.0.1.231')('/sementara/tidakada')).status, 404);

    const sticker = (await run(`${p}fakewa Halo semua`)).out[0];
    assert.equal(sticker.sticker.toString('latin1', 8, 12), 'WEBP');
    const wa = calls.filter((link) => link.pathname === '/imagecreator/fakewa').at(-1).searchParams;
    assert.deepEqual([wa.get('username'), wa.get('phone'), wa.get('text'), wa.get('image')], ['Budi', '087700002311', 'Halo semua', 'https://pps.test/a.jpg']);
    await run(`${p}fakewa Wonok | 0812-3456 | Hai | ya`);
    const custom = calls.filter((link) => link.pathname === '/imagecreator/fakewa').at(-1).searchParams;
    assert.deepEqual([custom.get('username'), custom.get('phone'), custom.get('text'), custom.get('image')], ['Wonok', '0812-3456', 'Hai | ya', '2']);

    fail = true;
    const broken = await run(`${p}gemini hai`);
    assert.ok(broken.handled && /gagal/.test(broken.out[0]) && !broken.out[0].includes('kunci-uji-rahasia'), broken.out[0]);
    const fallback = await run(`${p}deepseek hai`);
    assert.deepEqual([fallback.handled, fallback.out.length], [false, 0], 'versi lama menjawab');
  } finally {
    setDiezyFetcher(null);
    config.diezy.apiKey = savedKey;
    db.setSetting('jadibot.webUrl', savedUrl);
    await web.close();
  }
});

await test('dokumen: baca QR dan QRIS, baca PDF, foto jadi PDF, dan gabung PDF', async () => {
  const { default: plugin } = await import('../src/plugins/dokumen.js');
  const { readPdf } = await import('../src/services/dokumen.js');
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const p = config.bot.prefix;
  let counter = 0;
  const run = async (text, { buffer, node, quoted = false, who = '6287700002411' } = {}) => {
    const out = [];
    const jid = `${who}@s.whatsapp.net`;
    counter += 1;
    const media = node && { key: { id: `dok${counter}` }, message: node, isi: buffer };
    const own = node && !quoted ? media : { key: { id: `dok${counter}` }, message: { conversation: text } };
    const ctx = { jid, sender: jid, message: own, quoted: quoted ? media : null, downloadMedia: async (source) => files.get(source.key.id), sendText: async (value) => out.push(value), sock: { sendMessage: async (to, content) => out.push(content) }, logger: null };
    if (node) files.set(media.key.id, buffer);
    return { handled: await plugin.onMessage(ctx, { text }), out };
  };
  const files = new Map();
  const image = { imageMessage: { mimetype: 'image/png' } };
  const pdfNode = (fileName) => ({ documentWithCaptionMessage: { message: { documentMessage: { mimetype: 'application/pdf', fileName } } } });

  assert.match((await run(`${p}bacaqr`)).out[0], /balas foto QR/);
  assert.match((await run(`${p}bacaqr`, { node: image, quoted: true, buffer: renderQrPng('https://contoh.test/a', { width: 300 }) })).out[0], /https:\/\/contoh\.test\/a[\s\S]*Periksa alamatnya/);
  const qris = '00020101021226180014ID.CO.QRIS.WWW5303360540510000' + '5802ID5910TOKO BUDI 6007MAKASAR6304ABCD';
  const shown = (await run(`${p}bacaqr`, { node: image, quoted: true, buffer: renderQrPng(qris, { width: 500 }) })).out[0];
  assert.ok(shown.includes('TOKO BUDI') && shown.includes('MAKASAR') && /10\.000/.test(shown), shown);

  const who = '6287700002412';
  for (let i = 0; i < 2; i += 1) assert.equal((await run('', { who, node: image, buffer: renderQrPng(`foto ${i}`, { width: 200 }) })).handled, false);
  const made = (await run(`${p}topdf Nota / Januari`, { who })).out[0];
  assert.deepEqual([made.fileName, made.caption, (await PDFDocument.load(made.document)).getPageCount()], ['Nota  Januari.pdf', '2 halaman', 2]);
  assert.match((await run(`${p}topdf`, { who })).out[0], /Kirim satu atau beberapa foto/, 'foto tidak dipakai dua kali');

  const doc = await PDFDocument.create();
  doc.addPage().drawText('Halo dari PDF', { x: 50, y: 500 });
  const written = Buffer.from(await doc.save());
  assert.match((await run(`${p}bacapdf`, { node: pdfNode('surat.pdf'), quoted: true, buffer: written })).out[0], /surat\.pdf[\s\S]*1 halaman[\s\S]*Halo dari PDF/);
  assert.match((await run(`${p}bacapdf`, { node: pdfNode('kosong.pdf'), quoted: true, buffer: made.document })).out[0], /tidak berisi teks/);
  assert.match((await run(`${p}bacapdf`, { node: pdfNode('rusak.pdf'), quoted: true, buffer: Buffer.from('bukan pdf') })).out[0], /rusak atau bukan PDF/);

  await run('', { who, node: pdfNode('a.pdf'), buffer: written });
  await run('', { who, node: pdfNode('b.pdf'), buffer: made.document });
  const merged = (await run(`${p}gabungpdf`, { who })).out[0];
  assert.deepEqual([merged.fileName, merged.caption, (await readPdf(merged.document)).total], ['Gabungan.pdf', '2 file, 3 halaman', 3]);
});

await test('web turnstile dan logo: kunci diuji dulu, login dijaga, Cloudflare mati tidak mengunci, logo bisa diganti', async () => {
  const { setTurnstileFetcher, readTurnstile, writeTurnstile } = await import('../src/services/turnstile.js');
  const [owner] = config.owner.numbers;
  const web = await openJbWeb();
  let answer = { success: true };
  let asked = [];
  setTurnstileFetcher(async (url, { body }) => {
    asked.push(Object.fromEntries(body));
    if (answer === 'mati') throw new TypeError('fetch failed');
    return Response.json(answer);
  });
  try {
    const call = web.client('10.0.1.240');
    await call.login(owner);
    const keys = { siteKey: '0x4AAAAAAAujisite', rahasia: '0x4AAAAAAArahasiauji', token: 'token-uji' };
    answer = { success: false, 'error-codes': ['invalid-input-secret'] };
    assert.match((await call('/api/admin/turnstile', keys)).json.error, /Secret Key ditolak/);
    assert.equal(readTurnstile().aktif, false, 'kunci salah tidak pernah aktif');
    answer = { success: true };
    const saved = await call('/api/admin/turnstile', keys);
    assert.deepEqual([saved.status, saved.json.turnstile.aktif, saved.json.turnstile.punyaRahasia], [200, true, true]);
    assert.ok(!saved.raw.includes(keys.rahasia), 'secret tidak dikirim ke halaman');
    const page = await call('/app');
    assert.ok(page.raw.includes(keys.siteKey) && !page.raw.includes(keys.rahasia));
    assert.match(page.headers.get('content-security-policy'), /frame-src https:\/\/challenges\.cloudflare\.com;/);
    assert.match((await call('/')).headers.get('content-security-policy'), /script-src 'self'; frame-src 'none'/);

    const guest = web.client('10.0.1.241');
    asked = [];
    for (const [route, body] of [['otp', { nomor: owner }], ['masuk-sandi', { siapa: 'a', sandi: 'b' }], ['daftar', { nomor: owner }]]) {
      const res = await guest(`/api/${route}`, body);
      assert.ok(res.status === 403 && /Saya manusia/.test(res.json.error), route);
    }
    assert.equal(asked.length, 0, 'tanpa token tidak bertanya ke Cloudflare');
    answer = { success: false, 'error-codes': ['timeout-or-duplicate'] };
    assert.equal((await guest('/api/masuk-sandi', { siapa: 'a', sandi: 'b', manusia: 'lama' })).status, 403);
    answer = { success: true };
    assert.equal((await guest('/api/masuk-sandi', { siapa: 'a', sandi: 'b', manusia: 'baru' })).status, 401, 'lolos, lalu kata sandinya diperiksa');
    assert.deepEqual(asked.at(-1), { secret: keys.rahasia, response: 'baru' });
    answer = 'mati';
    assert.equal((await guest('/api/masuk-sandi', { siapa: 'a', sandi: 'b', manusia: 'x' })).status, 401, 'Cloudflare mati tidak mengunci');
    assert.match((await call('/api/admin')).json.turnstile.masalah, /tidak bisa dihubungi/);
    assert.equal((await call('/api/admin/turnstile-mati', {})).json.turnstile.aktif, false);
    assert.equal((await guest('/api/masuk-sandi', { siapa: 'a', sandi: 'b' })).status, 401);

    const bundled = await guest('/favicon.ico');
    assert.deepEqual([bundled.status, bundled.headers.get('content-type')], [200, 'image/png']);
    assert.equal((await guest('/manifest.webmanifest')).json.icons.length, 2);
    assert.match((await guest('/')).raw.toString(), /rel="icon"[\s\S]*og:image/);
    const logo = Buffer.from(bundled.raw);
    assert.equal((await call('/api/admin/ikon', logo)).status, 400, 'hanya 512x512');
    logo.writeUInt32BE(512, 16);
    logo.writeUInt32BE(512, 20);
    assert.ok([401, 403].includes((await guest('/api/admin/ikon', logo)).status));
    assert.equal((await call('/api/admin/ikon', logo)).json.sendiri, true);
    assert.ok((await guest('/favicon.ico')).raw.equals(logo));
    assert.equal((await call('/api/admin/ikon', Buffer.alloc(0))).json.sendiri, false);
    assert.ok((await guest('/favicon.ico')).raw.equals(bundled.raw));
  } finally {
    setTurnstileFetcher(null);
    writeTurnstile({ aktif: false });
    await web.close();
  }
});

await test('andalan grup: patungan, pengingat, acara, dan Wrapped', async () => {
  const { default: plugin } = await import('../src/plugins/acaraGrup.js');
  const { bacaWaktu } = await import('../src/services/waktuIndonesia.js');
  const { qrisBernominal, periksaQris, bacaNominal } = await import('../src/services/patungan.js');
  const { runReminders, listReminders } = await import('../src/services/pengingat.js');
  const { readWrapped } = await import('../src/services/wrappedGrup.js');
  const { qrisInfo } = await import('../src/services/dokumen.js');
  const { runInScope, botScope } = await import('../src/services/scope.js');
  const baileys = await import('baileys');
  const group = '120363000000000777@g.us';
  const jidOf = (n) => `62877000077${n}@s.whatsapp.net`;
  const [budi, ani, cici, bot] = ['01', '02', '03', '09'].map(jidOf);
  const participants = [{ id: budi, admin: 'admin' }, { id: ani }, { id: cici }, { id: bot, admin: 'admin' }];
  const p = config.bot.prefix;
  const sentNow = [];
  const fakeSock = { user: { id: bot }, sendMessage: async (jid, content) => { sentNow.push({ jid, ...content }); return { key: { id: `K${sentNow.length}`, remoteJid: jid, fromMe: true } }; } };
  const run = async (who, text, { mentions = [], message = { conversation: text }, jid = group, quoted = null, file = null } = {}) => {
    sentNow.length = 0;
    const ctx = { jid, sock: fakeSock, isGroup: jid.endsWith('@g.us'), sender: who, senderNumber: who.split('@')[0], participants, groupMetadata: { subject: 'Grup Futsal' }, isAdmin: who === budi, mentionedJids: mentions, quoted, downloadMedia: async () => file, message: { key: { remoteJid: jid, participant: who }, pushName: { [budi]: 'Budi', [ani]: 'Ani', [cici]: 'Cici' }[who], message }, sendText: async (value) => sentNow.push({ jid, text: value }), logger: null };
    const handled = await plugin.onMessage(ctx, { text });
    return { handled, out: [...sentNow], text: sentNow.map((item) => item.text || item.caption || '').join('\n') };
  };

  // QRIS: nominal masuk, CRC benar, QRIS rusak dan sekali pakai ditolak.
  assert.deepEqual(['150000', '150.000', '150rb', '1,5jt', 'Rp20.000', 'futsal'].map(bacaNominal), [150000, 150000, 150000, 1500000, 20000, 0]);
  const fixed = '00020101021126570011ID.DANA.WWW011893600915302259148102090225914810303UMI51440014ID.CO.QRIS.WWW0215ID10200176114730303UMI5204581253033605802ID5922Warung Sayur Bu Sugeng6010Kab. Demak610559567';
  const crc = (text) => { let value = 0xffff; for (const c of Buffer.from(text)) { value ^= c << 8; for (let i = 0; i < 8; i += 1) value = value & 0x8000 ? ((value << 1) ^ 0x1021) & 0xffff : (value << 1) & 0xffff; } return value.toString(16).toUpperCase().padStart(4, '0'); };
  assert.equal(crc('123456789'), '29B1', 'acuan CRC-16/CCITT-FALSE');
  const qris = `${fixed}6304${crc(`${fixed}6304`)}`;
  assert.equal(periksaQris(qris), '');
  const filled = qrisBernominal(qris, 50000);
  assert.ok(filled.includes('010212') && filled.includes('540550000') && filled.endsWith(crc(filled.slice(0, -4))));
  assert.equal(qrisInfo(filled).nominal, 50000);
  assert.match(periksaQris(filled), /satu transaksi/);
  assert.match(periksaQris(`${qris.slice(0, -1)}${qris.at(-1) === '0' ? '1' : '0'}`), /rusak/);

  try {
    // Patungan
    assert.match((await run(budi, `${p}patungan qris`, { message: { imageMessage: { mimetype: 'image/png' } }, file: renderQrPng(qris, { width: 700 }) })).text, /Warung Sayur Bu Sugeng/);
    assert.match((await run(budi, `${p}patungan 150rb futsal`)).text, /Sebut siapa/);
    const made = await run(budi, `${p}patungan 150rb futsal @62877000077`, { mentions: [ani, cici, bot] });
    assert.ok(made.out[0].image.length && /futsal[\s\S]*50\.000/.test(made.text), made.text);
    assert.deepEqual(made.out[0].mentions, [budi, ani, cici], 'bot tidak ikut ditagih');
    assert.match((await run(ani, `${p}patungan semua`)).text, /Patungan/);
    assert.match((await run(ani, `${p}patungan 20rb kopi semua`)).text, /admin grup/);
    assert.match((await run(ani, `${p}patungan sudah`)).text, /bilang sudah bayar/);
    assert.match((await run(ani, `${p}patungan lunas`)).text, /Hanya pembuat/, 'pembayar tidak bisa melunaskan diri sendiri');
    assert.match((await run(budi, `${p}patungan tagih`)).text, /menit lagi/);
    assert.match((await run(budi, `${p}patungan lunas`)).text, /✅ @6287700007702[\s\S]*⬜ @6287700007703/);
    assert.match((await run(budi, `${p}patungan lunas`, { mentions: [cici] })).text, /Semua lunas/);
    assert.match((await run(budi, `${p}patungan cek`)).text, /Tidak ada/);

    // Pengingat
    const saturday = Date.parse('2027-01-02T10:00:00+07:00');
    const at = (text, zona = 7) => new Date(bacaWaktu(text, { now: saturday, zona }).at).toISOString();
    assert.equal(at('besok jam 7 bayar'), '2027-01-03T00:00:00.000Z');
    assert.equal(at('besok jam 7 bayar', 9), '2027-01-02T22:00:00.000Z');
    assert.equal(at('jam 12 malam tidur'), '2027-01-02T17:00:00.000Z');
    assert.equal(at('setiap senin jam 8 rapat'), '2027-01-04T01:00:00.000Z');
    assert.match(bacaWaktu('30 februari tes', { now: saturday }).salah, /kalender/);
    assert.equal(bacaWaktu('beli telur 2 kg', { now: saturday }), null);
    assert.match((await run(ani, `${p}ingatkan 10 menit lagi angkat jemuran`)).text, /angkat jemuran/);
    await run(ani, `${p}ingatkan setiap hari jam 6 minum obat`);
    assert.equal(listReminders(group, ani).length, 2);
    assert.equal(listReminders(group, cici).length, 0);
    runInScope(botScope('6281999'), () => assert.equal(listReminders(group, ani).length, 0, 'jadibot punya daftar sendiri'));
    sentNow.length = 0;
    await runReminders(fakeSock, Date.now() + 11 * 60_000);
    const first = sentNow.filter((item) => /jemuran/.test(item.text));
    assert.ok(first.length === 1 && first[0].mentions[0] === ani);
    await runReminders(fakeSock, Date.now() + 2 * 86_400_000);
    assert.equal(sentNow.filter((item) => /minum obat/.test(item.text)).length, 1);
    assert.ok(listReminders(group, ani)[0].at > Date.now() + 2 * 86_400_000, 'yang berulang dijadwalkan lagi');
    await run(ani, `${p}ingatkan 5 menit lagi coba`);
    for (let i = 0; i < 4; i += 1) await runReminders({ sendMessage: async () => { throw new Error('putus'); } }, Date.now() + 6 * 60_000);
    assert.equal(listReminders(group, ani).length, 1, 'gagal tiga kali lalu berhenti');
    assert.match((await run(ani, `${p}ingatkan hapus 1`)).text, /dihapus/);

    // Acara
    assert.match((await run(ani, `${p}acara Futsal besok jam 7 malam`)).text, /khusus admin/);
    const event = (await run(budi, `${p}acara Futsal besok jam 7 malam di GOR Sudirman`)).out[0].event;
    assert.deepEqual([event.name, event.location.name, event.messageSecret.length], ['Futsal', 'GOR Sudirman', 32]);
    const content = await baileys.generateWAMessageContent({ event }, { jid: group });
    assert.equal(content.eventMessage.name, 'Futsal');
    assert.match((await run(ani, `${p}acara list`)).text, /Futsal[\s\S]*GOR Sudirman/);
    const canceled = (await run(budi, `${p}acara batal`)).out[0].eventEdit;
    assert.ok(canceled.isCancelled && Buffer.from(canceled.messageSecret).equals(event.messageSecret));
    assert.match((await run(ani, `${p}acara list`)).text, /Belum ada/);
    sentNow.length = 0;
    await runReminders(fakeSock, Date.now() + 3 * 86_400_000);
    assert.equal(sentNow.length, 0, 'pengingat acara ikut batal');

    // Wrapped
    for (let i = 0; i < 6; i += 1) await run(budi, 'halo 😂');
    for (let i = 0; i < 3; i += 1) await run(ani, '', { message: { ephemeralMessage: { message: { stickerMessage: {} } } } });
    assert.equal((await run(budi, 'halo lagi')).handled, false, 'pesan biasa diteruskan ke fitur lain');
    const stats = readWrapped(group);
    assert.deepEqual([stats.total, stats.people[0].nama, stats.rajaStiker.nama, stats.emoji[0]], [10, 'Budi', 'Ani', '😂']);
    assert.ok(!JSON.stringify(db.getGroup(group).wrapped).includes('halo'), 'isi pesan tidak disimpan');
    const card = await run(ani, `${p}wrapped`);
    assert.match(card.text, /Grup Futsal[\s\S]*10\* pesan dari 2 orang[\s\S]*Raja stiker: @6287700007702/);
    assert.match((await run(ani, `${p}wrapped aku`)).text, /Kolektor Stiker[\s\S]*Peringkat 2 dari 2/);
    assert.match((await run(cici, `${p}wrapped aku`)).text, /Belum ada pesanmu/);
  } finally {
    db.deleteGroup(group);
    for (const key of ['patungan.qris', 'pengingat.daftar', 'pengingat.zona']) db.setSetting(key, null);
  }
});

await test('web jadibot 4: nama bot, perintah !setnamajadibot, dan port panel', async () => {
  assert.equal(cleanBotName('  Bot   Saya\n'), 'Bot Saya');
  for (const bad of ['', 'x', '!!!', 'a'.repeat(31)]) assert.equal(cleanBotName(bad), '');
  const record = db.setJbInstance('6287700001031', { number: '6287700001031', ownerJid: '6287700001031@s.whatsapp.net', status: 'ACTIVE', plan: 'mingguan', expiresAt: Date.now() + 1e7 });
  assert.equal(brandFor(record).watermark, config.bot.name, 'tanpa nama sendiri tetap seperti semula');
  const previous = jbRuntime.getJadibotRuntime();
  const { manager } = newJbManager();
  jbRuntime.setJadibotRuntime({ manager });
  try {
    const replies = [];
    const jid = '6287700001031@s.whatsapp.net';
    await jbPlugin.onMessage({ jid, userJid: jid, message: { message: {} }, sendText: async (text) => replies.push(text) }, { text: '!setnamajadibot 7 Naga Bot' });
    assert.match(replies[0], /7 Naga Bot/);
    assert.equal(db.getJbInstance('6287700001031').botName, '7 Naga Bot');
    assert.equal(setBotName(db.getJbInstance('6287700001031'), '').name, config.bot.name);
  } finally {
    jbRuntime.setJadibotRuntime(previous);
  }
  const { botEnv } = await import('./panel.js');
  assert.equal(botEnv({ SERVER_PORT: '25570' }).JADIBOT_WEB_PORT, '25570');
  const cfg = (web, webhook) => ({ jadibot: { web: { enabled: true, port: web } }, payment: { webhook: { enabled: true, port: webhook } } });
  assert.equal(sharesWebhookPort(cfg(1, 1)), true);
  assert.equal(sharesWebhookPort(cfg(1, 2)), false);
});

console.log(`\n${passed} test lulus, ${failures.length} gagal.`);
if (failures.length) {
  for (const failure of failures) {
    console.error(`\n✗ ${failure.name}\n${failure.error.stack}`);
  }
  process.exit(1);
}
process.exit(0);
