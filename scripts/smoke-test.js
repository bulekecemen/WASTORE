/**
 * Smoke test tanpa WhatsApp dan tanpa jaringan.
 * Menjalankan plugin asli terhadap server SekaliPay tiruan (global fetch di-mock).
 *
 * Jalankan: npm run smoke
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

process.env.SEKALIPAY_API_KEY = 'test_key_smoke';
process.env.SEKALIPAY_BASE_URL = 'https://sekalipay.test/api';
process.env.DATABASE_FILE = 'data/smoke-db.json';
process.env.OWNER_NUMBERS = '6281234567890';
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_ENABLED = 'false';

const { default: config } = await import('../config.js');
const { SekaliPayClient, normalizeCatalog } = await import('../src/sekalipay.js');
const { loadPlugins } = await import('../src/pluginLoader.js');
const { sendButtons, sendList, isOwner, extractInteraction, getSenderNumber } = await import('../src/helpers.js');
const { toUserMessage } = await import('../src/errors.js');
const { getSession } = await import('../src/state.js');
const { createNotifier } = await import('../src/notifier.js');
const dbModule = await import('../src/db.js');
const db = dbModule.default;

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
        { id: 11, name: 'Instagram SMM', variants: variants.filter((v) => v.id === 1725) }
      ]
    },
    {
      id: 2,
      name: 'Layanan Manual',
      products: [{ id: 20, name: 'Manual Top Up', variants: variants.filter((v) => v.id === 900) }]
    }
  ],
  meta: { total_items: 4 },
  server_time: '2026-12-27T10:00:00+07:00'
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  const method = (options.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/api/, '');
  const body = options.body ? JSON.parse(options.body) : undefined;
  mock.requests.push({ method, path, query: Object.fromEntries(url.searchParams), body });

  if (method === 'GET' && path === '/v1/balance') return json(200, { message: 'OK', data: { balance: 250000 } });

  if (method === 'GET' && path === '/v1/balance/channels') {
    return json(200, {
      message: 'OK',
      data: [
        { service: 'QRIS_CUSTOM', name: 'QRIS Custom', type: 'qris', minimum: 10000, maximum: 5000000, fee_flat: 0, fee_percentage: 0.7, status: 'on' },
        { service: 'VA_BCA', name: 'VA BCA', type: 'va', minimum: 20000, maximum: 10000000, fee_flat: 4000, fee_percentage: 0, status: 'off' }
      ]
    });
  }

  if (method === 'GET' && path === '/v1/item') return json(200, catalogPayload);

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
    const price = providerQty ? Math.round(Number(providerQty) / 2) : base.price * quantity;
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
    const response = {
      message: 'OK',
      data: {
        invoice: `TOPUP${mock.topups.size + 1}`,
        ref_id: body.ref_id,
        amount: body.amount + 1000,
        price: body.amount,
        fees: 1000,
        payment_code: body.code,
        status: 'pending',
        payment_link: 'https://pay.test/invoice/1',
        qr_link: 'https://pay.test/qr/1.png',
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
const allTextSince = (index) => sent.slice(index).map((entry) => entry.payload?.text || '').join('\n');
const lastBody = () => {
  const payload = last()?.payload || {};
  return String(payload.text || payload.interactive?.body || '');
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

await test('catalog normalization handles categories/products/variants', () => {
  const rows = normalizeCatalog(catalogPayload);
  assert.equal(rows.length, 4);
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

await test('menu button opens category list with stable IDs', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'menu:catalog'), 'menu');
  const rows = lastRows();
  const ids = rows.map((row) => row.id);
  assert.ok(ids.includes('catalog:cat:Aplikasi%20Premium:0'));
  assert.ok(ids.includes('catalog:cat:Layanan%20Manual:0'));
});

await test('category page lists products with buy:<id> rows', async () => {
  sent.length = 0;
  assert.equal(await press(userA, 'catalog:cat:Aplikasi%20Premium:0'), 'store');
  const rows = lastRows();
  const ids = rows.map((row) => row.id);
  assert.ok(ids.includes('buy:3342'));
  assert.ok(ids.includes('buy:1001'));
  assert.ok(ids.includes('buy:1725'));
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
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'store:confirm');
  await press(userA, 'store:confirm');
  assert.ok(sent.some((entry) => String(entry.payload?.text || '').includes('user@mail.com|secret')));
  assert.ok(sent.some((entry) => String(entry.payload?.text || '').includes('Jangan ganti password.')));

  const requests = mock.requests.slice(start);
  assert.ok(!requests.some((request) => request.path === '/v1/item/lock'));
  const create = requests.find((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(create.body.carts[0].item_id, 1001);
  assert.equal(create.body.carts[0].quantity, 1);
  assert.match(create.body.ref_id, /^WA-\d{8}-\d{6}-[A-Z0-9]{3}$/);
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
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'store:confirm');
  const summaryText = JSON.stringify(last().payload);
  assert.match(summaryText, /Nominal: \*Rp[\s\u00a0]50\.000\*/);
  assert.match(summaryText, /Total estimasi: \*Rp[\s\u00a0]25\.000\*/);
  assert.match(summaryText, /User ID: \*123456\*/);
  assert.match(summaryText, /Server ID: \*9402\*/);
  assert.match(summaryText, /Aqaa\./);
  assert.ok(!summaryText.includes('Malaysia (MY)) (Malaysia'));

  sent.length = 0;
  await press(userA, 'store:confirm');

  const requests = mock.requests.slice(start);
  const detail = requests.find((request) => request.method === 'GET' && request.path === '/v1/item/3342');
  assert.equal(detail.query.provider_qty, '50000');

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
  assert.match(lastBody(), /target SMM/i);
  await sendText(smmUser, 'https://instagram.com/p/abc');
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'store:confirm');
  await press(smmUser, 'store:confirm');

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
  await press(qUser, 'store:qty');
  await sendText(qUser, '3');
  assert.match(JSON.stringify(last().payload), /135\.000/);
  const order = getSession(`order:${qUser.jid}`);
  assert.equal(order.quantity, 3);
  assert.equal(order.step, 'confirm');
});

await test('qty change to invalid value is rejected', async () => {
  const qUser = makeCtx('4444444@s.whatsapp.net');
  await press(qUser, 'store:qty');
  sent.length = 0;
  await sendText(qUser, '0');
  assert.match(lastBody(), /1 - 1000/);
  assert.equal(getSession(`order:${qUser.jid}`)?.step, 'quantity');
  await sendText(qUser, 'batal');
  assert.equal(getSession(`order:${qUser.jid}`), null);
});

await test('lost response recovers via GET /v1/trx/{ref} without duplicate order', async () => {
  const tUser = makeCtx('5555555@s.whatsapp.net');
  const start = mock.requests.length;
  mock.loseNextOrderResponse = true;

  sent.length = 0;
  await press(tUser, 'buy:1001');
  await press(tUser, 'store:confirm');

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
  await press(tUser, 'store:confirm');
  assert.match(lastBody(), /mungkin sudah dibuat/i);
  assert.equal(getSession(`order:${tUser.jid}`).refId != null, true);

  await press(tUser, 'store:confirm');
  const creates = mock.requests.slice(start).filter((request) => request.method === 'POST' && request.path === '/v1/trx');
  assert.equal(creates.length, 2);
  assert.equal(creates[0].body.ref_id, creates[1].body.ref_id);
  assert.equal(db.listUserOrders(tUser.jid).length, 1);
});

await test('cancel after uncertain order releases stock lock', async () => {
  const cUser = makeCtx('7777777@s.whatsapp.net');
  // siapkan validated cache + masuk ke step provider_qty
  await press(cUser, 'validate:3342');
  await sendText(cUser, '123456');
  await sendText(cUser, '9402');

  sent.length = 0;
  await press(cUser, 'buy:3342');
  await sendText(cUser, '50000');
  mock.failNextOrderNoRecord = true;
  await press(cUser, 'store:confirm');

  const order = getSession(`order:${cUser.jid}`);
  assert.ok(order.lockToken, 'lock tersimpan di state');
  const lockToken = order.lockToken;
  assert.equal(mock.locks.get(lockToken).released, false);

  sent.length = 0;
  await press(cUser, 'store:cancel');
  assert.equal(mock.locks.get(lockToken).released, true);
  assert.equal(getSession(`order:${cUser.jid}`), null);
  assert.match(lastBody(), /dibatalkan/i);
});

await test('manual order is pending and notifier sends update with license', async () => {
  const mUser = makeCtx('8888888@s.whatsapp.net');
  sent.length = 0;
  await press(mUser, 'buy:900');
  assert.equal(last().payload.interactive.nativeFlow.buttons[0].id, 'store:confirm');
  const start = mock.requests.length;
  await press(mUser, 'store:confirm');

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
  assert.equal(rows.length, 2);
  assert.match(rows[1].title, /⛔ VA BCA/);
  assert.match(rows[0].title, /QRIS Custom/);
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
  await sendText(tUser, '50.000');
  assert.equal(mock.topups.size, 1);
  const refId = [...mock.topups.keys()][0];
  // Respons hilang → recovery menampilkan tagihan yang sama.
  assert.match(allTextSince(0), /pay\.test\/invoice\/1/);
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
});

await test('balance is owner-only by default', async () => {
  const owner = makeCtx('6281234567890@s.whatsapp.net', ['6281234567890@s.whatsapp.net']);
  const other = makeCtx('1313131@s.whatsapp.net');

  sent.length = 0;
  await sendText(other, '!saldo');
  assert.match(lastBody(), /hanya dapat dilihat oleh admin/i);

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
  assert.equal(last().payload.interactive.header.title, '🛠️ Panel Admin');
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
  assert.match(lastBody(), /Bantuan/);
  assert.match(lastBody(), /topup/);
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

// ---------- Summary ----------
dbModule.flushDatabase();
try {
  fs.rmSync(new URL('../data/smoke-db.json', import.meta.url));
} catch {
  // abaikan
}

console.log(`\n${passed} test lulus, ${failures.length} gagal.`);
if (failures.length) {
  for (const failure of failures) {
    console.error(`\n✗ ${failure.name}\n${failure.error.stack}`);
  }
  process.exit(1);
}
process.exit(0);
