/**
 * Tes regresi untuk perbaikan bug audit produksi.
 * Tanpa WhatsApp asli dan tanpa jaringan: semua API memakai objek tiruan.
 * Jalankan: npm test
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.PAYMENT_API_KEY = 'test_key_regression';
process.env.PAYMENT_BASE_URL = 'https://sekalipay.invalid/api';
process.env.DATABASE_FILE = 'data/regression-db.json';
process.env.OWNER_NUMBERS = '6281234567890';
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.PAYMENT_POLL_INTERVAL_MS = '30000';

const ROOT = process.cwd();
for (const leftover of ['data/regression-db.json', 'data/regression-jadibot', 'data/regression-tmp']) {
  fs.rmSync(path.join(ROOT, leftover), { recursive: true, force: true });
}

const { default: config } = await import('../config.js');
const dbModule = await import('../src/db.js');
const db = dbModule.default;
const state = await import('../src/state.js');
const helpers = await import('../src/helpers.js');
const paymentService = await import('../src/services/paymentService.js');
const manualService = await import('../src/services/manualOrderService.js');
const gateway = await import('../src/services/paymentGateway.js');
const jadibotPayment = await import('../src/services/jadibot/payment.js');
const migrasiLoader = await import('../src/migrasi/loader.js');
const migrasiBridge = (await import('../src/plugins/migrasi.js')).default;
const manualPaymentPlugin = (await import('../src/plugins/manualPayment.js')).default;
const paymentPlugin = (await import('../src/plugins/payment.js')).default;
const { loadPlugins } = await import('../src/pluginLoader.js');

const sent = [];
const sock = {
  user: { id: '6280000000000:1@s.whatsapp.net' },
  sendMessage: async (to, payload) => {
    sent.push({ to, payload });
    return {};
  },
  relayMessage: async (to, payload) => {
    sent.push({ to, payload });
    return {};
  }
};

function makeCtx(jid, { owner = false, sender = jid } = {}) {
  return {
    sock,
    jid,
    message: { key: { remoteJid: jid, id: `MSG-${Math.random()}` }, message: { conversation: '' }, pushName: 'Uji' },
    api: fakeApi,
    config,
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    plugins: {},
    senderIds: [sender],
    senderNumber: helpers.getSenderNumber(sender),
    userJid: sender,
    isOwner: owner,
    isGroup: false,
    groupMetadata: null,
    mentionedJids: [],
    quoted: null,
    sendText: async (text) => sent.push({ to: jid, payload: { text: String(text) } }),
    sendButtons: async (payload) => sent.push({ to: jid, payload: { interactive: payload } }),
    sendList: async (payload) => sent.push({ to: jid, payload: { interactive: payload } }),
    reply: async (text) => sent.push({ to: jid, payload: { text: String(text) } }),
    react: async () => {}
  };
}

const logs = [];
const logger = {
  info: (...args) => logs.push(args),
  warn: (...args) => logs.push(args),
  error: (...args) => logs.push(args),
  debug: () => {}
};
const textOf = (entry) => String(entry?.payload?.text || entry?.payload?.caption || entry?.payload?.interactive?.body || '');

let createCalls = 0;
let transactionHandler = async () => {
  const error = new Error('NOT_FOUND');
  error.code = 'HTTP_404';
  error.status = 404;
  throw error;
};
let createOrderHandler = async ({ refId, itemId, quantity }) => {
  createCalls += 1;
  return {
    data: {
      ref_id: refId,
      status: 'completed',
      items: [{ variant_id: itemId, status: 'sent', product_license: 'LIC-1', price: 20000, qty: quantity || 1 }]
    }
  };
};
const fakeApi = {
  createOrder: (...args) => createOrderHandler(...args),
  transaction: (...args) => transactionHandler(...args),
  lockStock: async () => ({ data: { lock_token: 'LCK-1' } }),
  releaseLock: async () => ({}),
  balance: async () => ({ data: { balance: 100000 } }),
  topupBalance: async () => ({ data: {} }),
  channels: async () => ({ data: [] })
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

console.log('\n▶ Tes regresi');

await test('plugin loader: plugin rusak tidak menghentikan startup', async () => {
  const dir = path.join(ROOT, 'data/regression-tmp/plugins');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '01-good.js'), "export default { name: 'good', init() {} };\n");
  fs.writeFileSync(path.join(dir, '02-syntax.js'), "export default { name: 'bad', init( { ;\n");
  fs.writeFileSync(path.join(dir, '03-init-throws.js'), "export default { name: 'initbad', init() { throw new Error('boom'); } };\n");
  fs.writeFileSync(path.join(dir, '04-nodefault.js'), "export const x = 1;\n");
  try {
    const loaded = await loadPlugins({ api: fakeApi, config, logger }, { pluginsDir: dir });
    assert.deepEqual(loaded.map((plugin) => plugin.name), ['good']);
    assert.equal(loaded.failed?.length, 3, 'tiga plugin gagal tercatat');
  } finally {
    fs.rmSync(path.join(ROOT, 'data/regression-tmp'), { recursive: true, force: true });
  }
});

await test('migrasi: giveaway terdaftar dan perintah berakhiran .jpg bisa diparse', async () => {
  await migrasiLoader.loadMigrasiPlugins();
  assert.ok(migrasiLoader.getMigrasiPlugin('giveaway'), 'giveaway terdaftar');
  assert.ok(migrasiLoader.getMigrasiPlugin('gacreate'), 'alias giveaway terdaftar');
  const ctx = makeCtx('628555000001@s.whatsapp.net');
  sent.length = 0;
  const handled = await migrasiBridge.onMessage(ctx, { text: '.ganti-bot-allmenu.jpg', message: ctx.message });
  assert.equal(handled, true, 'perintah berakhiran .jpg dikenali');
  assert.ok(sent.some((entry) => /khusus owner/i.test(textOf(entry))), 'non-owner ditolak');
});

await test('broadcast: JID grup tidak masuk daftar broadcast', () => {
  db.touchUser('120363000000000001@g.us');
  db.touchUser('628555000002@s.whatsapp.net');
  const jids = db.listBroadcastUsers().map((user) => user.jid);
  assert.ok(jids.includes('628555000002@s.whatsapp.net'));
  assert.ok(!jids.some((jid) => jid.endsWith('@g.us')));
});

await test('log aman: maskJid menyamarkan nomor', () => {
  assert.equal(typeof helpers.maskJid, 'function', 'maskJid tersedia');
  const masked = helpers.maskJid('6281234567890@s.whatsapp.net');
  assert.ok(!masked.includes('6281234567890'), 'nomor penuh tidak tampil');
  assert.match(masked, /\*/);
});

await test('tombol/list fallback ke teks saat pesan interaktif gagal', async () => {
  const out = [];
  const failSock = {
    sendMessage: async (jid, payload) => {
      if (payload.interactive) throw new Error('interactive unsupported');
      out.push(payload);
      return {};
    }
  };
  await helpers.sendButtons(failSock, '628555000003@s.whatsapp.net', {
    title: 'Judul',
    body: 'Isi',
    buttons: [{ id: 'a:1', text: 'Pilihan A' }, { id: 'a:2', text: 'Pilihan B' }]
  });
  assert.ok(out.some((payload) => /Pilihan A/.test(payload.text || '')), 'tombol dikirim sebagai teks');

  out.length = 0;
  await helpers.sendList(failSock, '628555000003@s.whatsapp.net', {
    title: 'Daftar',
    body: 'Isi',
    sections: [{ title: 'S', rows: [{ id: 'r:1', title: 'Baris Satu' }, { id: 'r:2', title: 'Baris Dua' }, { id: 'r:3', title: 'Baris Tiga' }, { id: 'r:4', title: 'Baris Empat' }] }]
  });
  assert.ok(out.some((payload) => /Baris Satu/.test(payload.text || '') && /Baris Empat/.test(payload.text || '')), 'list dikirim sebagai teks');
});

await test('sesi kedaluwarsa: state memberi tanda dan plugin membalas', async () => {
  const jid = '628555000004@s.whatsapp.net';
  state.setSession(`order:${jid}`, { step: 'manual_waiting_payment', manualOrderId: 'MO-EXP' }, 1);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(state.getSession(`order:${jid}`), null);
  assert.equal(typeof state.wasSessionExpired, 'function', 'wasSessionExpired tersedia');
  assert.equal(state.wasSessionExpired(`order:${jid}`), true);
  const ctx = makeCtx(jid);
  const handled = await manualPaymentPlugin.onMessage(ctx, {
    text: 'bukti',
    message: { key: { remoteJid: jid, id: 'x' }, message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 1000 } } }
  });
  assert.equal(handled, true);
  assert.ok(sent.some((entry) => entry.to === jid && /sesi|kedaluwarsa|berakhir/i.test(textOf(entry))));
});

await test('poller dilanjutkan setelah restart untuk status cancel_requested dan paid', async () => {
  paymentService.stopPoller();
  db.addPendingPurchase({ topupRefId: 'TP-RESTART-1', jid: '628555000005@s.whatsapp.net', status: 'cancel_requested', mode: 'customer_topup' });
  paymentPlugin.init({ api: fakeApi, logger, getSock: () => null });
  assert.equal(paymentService.isPollerActive?.(), true, 'poller aktif untuk cancel_requested');
  paymentService.stopPoller();
  db.deletePendingPurchase('TP-RESTART-1');
  db.addPendingPurchase({ topupRefId: 'TP-RESTART-2', jid: '628555000005@s.whatsapp.net', status: 'paid', mode: 'customer_topup' });
  paymentPlugin.init({ api: fakeApi, logger, getSock: () => null });
  assert.equal(paymentService.isPollerActive?.(), true, 'poller aktif untuk paid');
  paymentService.stopPoller();
  db.deletePendingPurchase('TP-RESTART-2');
});

await test('bukti manual: dokumen ditolak, gambar terlalu besar ditolak', async () => {
  const jid = '628555000006@s.whatsapp.net';
  const ref = 'MO-PROOF-1';
  db.addManualOrder({
    refId: ref,
    jid,
    status: 'waiting_payment',
    approvalStatus: 'pending',
    itemId: 1001,
    itemName: 'Produk',
    total: 20000,
    quantity: 1,
    fields: { target: '123' },
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 20000, stock: null, requiredFields: [], validation: { available: false } }, quantity: 1, fields: { target: '123' } }
  });
  state.setSession(`order:${jid}`, { step: 'manual_waiting_payment', manualOrderId: ref, row: { id: 1001 }, quantity: 1 }, 60000);
  const ctx = makeCtx(jid);
  sent.length = 0;
  await manualPaymentPlugin.onMessage(ctx, {
    text: 'bukti',
    message: { key: { remoteJid: jid, id: 'd1' }, message: { documentMessage: { mimetype: 'application/pdf', fileLength: 1000 } } }
  });
  assert.equal(db.getManualOrder(ref).status, 'waiting_payment', 'dokumen tidak boleh jadi bukti');
  assert.ok(sent.some((entry) => /screenshot|gambar|foto/i.test(textOf(entry))));

  sent.length = 0;
  await manualPaymentPlugin.onMessage(ctx, {
    text: 'bukti',
    message: { key: { remoteJid: jid, id: 'd2' }, message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 20 * 1024 * 1024 } } }
  });
  assert.equal(db.getManualOrder(ref).status, 'waiting_payment', 'gambar raksasa ditolak');
  state.clearSession(`order:${jid}`);
});

await test('approve manual: transaksi yang sudah ada dipakai ulang, tidak POST /v1/trx lagi', async () => {
  const ref = 'MO-APPROVE-1';
  const snapshot = {
    row: { id: 1001, displayName: 'Produk', price: 20000, stock: null, requiredFields: [], validation: { available: false } },
    quantity: 1,
    fields: { target: '123' },
    price: 20000,
    orderPrice: 20000
  };
  db.addManualOrder({
    refId: ref,
    jid: '628555000007@s.whatsapp.net',
    status: 'waiting_approval',
    approvalStatus: 'pending',
    itemId: 1001,
    itemName: 'Produk',
    price: 20000,
    total: 20000,
    quantity: 1,
    fields: { target: '123' },
    orderSnapshot: snapshot
  });
  createCalls = 0;
  transactionHandler = async (refId) => ({
    data: {
      ref_id: refId,
      status: 'completed',
      items: [{ variant_id: 1001, status: 'sent', product_license: 'LIC-EXISTING', price: 20000, qty: 1 }]
    }
  });
  const owner = makeCtx('6281234567890@s.whatsapp.net', { owner: true });
  sent.length = 0;
  await manualService.approveManualOrder(owner, ref);
  assert.equal(createCalls, 0, 'tidak memanggil POST /v1/trx karena transaksi sudah ada');
  assert.equal(db.getManualOrder(ref).status, 'approved');
  assert.equal(db.getOrder(ref)?.status, 'completed');
  assert.ok(sent.some((entry) => /Pembayaran disetujui owner/i.test(textOf(entry))));
});

await test('approve manual: REF_ID_ALREADY_EXIST dipulihkan lewat GET transaksi', async () => {
  const ref = 'MO-APPROVE-2';
  const snapshot = {
    row: { id: 1001, displayName: 'Produk', price: 20000, stock: null, requiredFields: [], validation: { available: false } },
    quantity: 1,
    fields: { target: '123' },
    price: 20000,
    orderPrice: 20000
  };
  db.addManualOrder({
    refId: ref,
    jid: '628555000008@s.whatsapp.net',
    status: 'waiting_approval',
    approvalStatus: 'pending',
    itemId: 1001,
    itemName: 'Produk',
    price: 20000,
    total: 20000,
    quantity: 1,
    fields: { target: '123' },
    orderSnapshot: snapshot
  });
  createCalls = 0;
  let existing = false;
  createOrderHandler = async () => {
    createCalls += 1;
    existing = true;
    const error = new Error('REF_ID_ALREADY_EXIST');
    error.code = 'REF_ID_ALREADY_EXIST';
    error.status = 422;
    throw error;
  };
  transactionHandler = async (refId) => {
    if (!existing) {
      const error = new Error('NOT_FOUND');
      error.code = 'HTTP_404';
      error.status = 404;
      throw error;
    }
    return {
      data: {
        ref_id: refId,
        status: 'completed',
        items: [{ variant_id: 1001, status: 'sent', product_license: 'LIC-RECOVERED', price: 20000, qty: 1 }]
      }
    };
  };
  const owner = makeCtx('6281234567890@s.whatsapp.net', { owner: true });
  sent.length = 0;
  await manualService.approveManualOrder(owner, ref);
  assert.equal(createCalls, 1);
  assert.equal(db.getManualOrder(ref).status, 'approved');
  assert.equal(db.getOrder(ref)?.status, 'completed');
  assert.ok(sent.some((entry) => /disetujui/i.test(textOf(entry))));
  createOrderHandler = async ({ refId, itemId, quantity }) => {
    createCalls += 1;
    return {
      data: {
        ref_id: refId,
        status: 'completed',
        items: [{ variant_id: itemId, status: 'sent', product_license: 'LIC-1', price: 20000, qty: quantity || 1 }]
      }
    };
  };
  transactionHandler = async () => {
    const error = new Error('NOT_FOUND');
    error.code = 'HTTP_404';
    error.status = 404;
    throw error;
  };
});

await test('reject manual ditolak saat approve sedang berjalan', async () => {
  const ref = 'MO-RACE-1';
  db.addManualOrder({
    refId: ref,
    jid: '628555000009@s.whatsapp.net',
    status: 'approving',
    approvalStatus: 'pending',
    itemId: 1001,
    itemName: 'Produk',
    price: 20000,
    total: 20000,
    quantity: 1,
    orderSnapshot: { row: { id: 1001, displayName: 'Produk', price: 20000, stock: null, requiredFields: [], validation: { available: false } }, quantity: 1 }
  });
  const owner = makeCtx('6281234567890@s.whatsapp.net', { owner: true });
  sent.length = 0;
  await manualService.rejectManualOrder(owner, ref);
  assert.equal(db.getManualOrder(ref).status, 'approving');
  assert.ok(sent.some((entry) => /sedang diproses/i.test(textOf(entry))));
});

await test('webhook nominal lebih besar ditahan, tidak membuat order', async () => {
  const ref = 'TP-OVERPAY-1';
  db.addPendingPurchase({
    topupRefId: ref,
    jid: '628555000010@s.whatsapp.net',
    status: 'pending',
    need: 20000,
    orderPrice: 20000,
    mode: 'customer_topup',
    orderSnapshot: {
      row: { id: 1001, displayName: 'Produk', price: 20000, stock: null, requiredFields: [], validation: { available: false } },
      quantity: 1,
      fields: { target: '123' }
    }
  });
  createCalls = 0;
  transactionHandler = async () => {
    const error = new Error('NOT_FOUND');
    error.code = 'HTTP_404';
    error.status = 404;
    throw error;
  };
  const record = db.getPendingPurchase(ref);
  sent.length = 0;
  await paymentService.handlePaid(record, { price: 50000, amount: 50000, status: 'paid' }, { api: fakeApi, sock, logger });
  assert.equal(createCalls, 0, 'order tidak boleh dibuat');
  assert.equal(db.getPendingPurchase(ref)?.status, 'paid_amount_mismatch');
});

await test('webhook tanpa nominal diverifikasi lewat GET transaksi; gagal = ditahan', async () => {
  const ref = 'TP-NOPRICE-1';
  db.addPendingPurchase({
    topupRefId: ref,
    jid: '628555000011@s.whatsapp.net',
    status: 'pending',
    need: 20000,
    orderPrice: 20000,
    mode: 'customer_topup',
    orderSnapshot: {
      row: { id: 1001, displayName: 'Produk', price: 20000, stock: null, requiredFields: [], validation: { available: false } },
      quantity: 1,
      fields: { target: '123' }
    }
  });
  createCalls = 0;
  transactionHandler = async () => {
    const error = new Error('NOT_FOUND');
    error.code = 'HTTP_404';
    error.status = 404;
    throw error;
  };
  const record = db.getPendingPurchase(ref);
  await paymentService.handlePaid(record, { amount: 50000, status: 'paid' }, { api: fakeApi, sock, logger });
  assert.equal(createCalls, 0);
  assert.equal(db.getPendingPurchase(ref)?.status, 'paid_amount_unverified');
});

await test('jadibot: kegagalan aktivasi tidak membuat order dianggap selesai', async () => {
  const order = db.addJbOrder({
    id: 'JB-ACT-1',
    type: 'bot',
    ownerJid: '628555000012@s.whatsapp.net',
    ownerNumber: '628555000012',
    number: '628555000013',
    paket: '1 Minggu',
    harga: 15000,
    days: 7,
    method: 'auto',
    status: 'PENDING',
    payment_ref: 'JB-ACT-1',
    waktu: Date.now(),
    instance_number: '628555000013',
    gatewayVia: 'owner'
  });
  let activateCalls = 0;
  let fail = true;
  const manager = {
    activate: async () => {
      activateCalls += 1;
      if (fail) return { ok: false, error: 'activation down' };
      return { ok: true };
    },
    sendMessage: async () => {}
  };
  const first = await jadibotPayment.applyPaidOrder(order, { manager });
  assert.equal(first.ok, false);
  const afterFail = db.getJbOrder(order.id);
  assert.equal(afterFail.status, 'PAID');
  assert.equal(afterFail.activationPending, true);
  fail = false;
  const second = await jadibotPayment.applyPaidOrder(db.getJbOrder(order.id), { manager });
  assert.equal(second.ok, true);
  const afterOk = db.getJbOrder(order.id);
  assert.equal(afterOk.status, 'PAID');
  assert.equal(afterOk.activationPending, false);
  assert.equal(activateCalls, 2);
});

await test('webhook gagal terlambat tidak menimpa record yang sudah lunas', async () => {
  const secret = 'whsec_regression';
  const prev = config.payment.webhook?.secret;
  config.payment.webhook.secret = secret;
  try {
    const ref = 'TP-FAILED-LATE-1';
    db.addPendingPurchase({
      topupRefId: ref,
      jid: '628555000014@s.whatsapp.net',
      status: 'paid',
      need: 20000,
      orderPrice: 20000,
      mode: 'customer_topup'
    });
    const payload = JSON.stringify({ id: 'evt-late-1', ref_id: ref, status: 'failed', data: { ref_id: ref, status: 'failed' } });
    const signature = (await import('node:crypto')).createHmac('sha256', secret).update(payload).digest('hex');
    await gateway.handleWebhook({ payload, signature, api: fakeApi, sock, logger });
    assert.ok(db.getPendingPurchase(ref), 'record lunas tidak dihapus oleh event gagal');
    assert.notEqual(db.getPendingPurchase(ref).status, 'failed');
    db.deletePendingPurchase(ref);
  } finally {
    config.payment.webhook.secret = prev;
  }
});

await test('harga naik atau stok habis sebelum POST /v1/trx memblokir order', async () => {
  const orderService = await import('../src/services/orderService.js');
  const { validateConfig } = await import('../src/services/configValidation.js');
  let detail = { id: 1001, price: 25000, stock: 5, purchase_check: { purchasable: true } };
  const apiVerify = {
    createOrder: async () => {
      createCalls += 1;
      return { data: { ref_id: 'x', status: 'completed', items: [] } };
    },
    lockStock: async () => ({ data: { lock_token: 'L' } }),
    releaseLock: async () => ({}),
    itemDetail: async () => ({ data: detail })
  };
  const baseRow = { id: 1001, variantId: 1001, displayName: 'Produk', price: 20000, stock: 5, requiredFields: [], validation: { available: false } };
  createCalls = 0;
  await assert.rejects(
    orderService.submitOrder(apiVerify, { row: baseRow, quantity: 1, fields: { target: '123' }, price: 20000, orderPrice: 20000, refId: 'WA-TEST-T02-1' }),
    (error) => error.code === 'PRICE_INCREASED'
  );
  assert.equal(createCalls, 0, 'POST /v1/trx tidak dipanggil saat harga naik');
  detail = { id: 1001, price: 20000, stock: 0, purchase_check: { purchasable: true } };
  await assert.rejects(
    orderService.submitOrder(apiVerify, { row: baseRow, quantity: 1, fields: { target: '123' }, price: 20000, orderPrice: 20000, refId: 'WA-TEST-T02-2' }),
    (error) => error.code === 'OUT_OF_STOCK'
  );
  assert.equal(createCalls, 0, 'POST /v1/trx tidak dipanggil saat stok habis');
  assert.equal(validateConfig(config).length, 0, 'konfigurasi test valid');
  const bad = JSON.parse(JSON.stringify(config));
  bad.owner.numbers = ['abc'];
  bad.antiban.minDelayMs = 5000;
  bad.antiban.maxDelayMs = 1000;
  bad.payment.webhook = { enabled: true, port: 99999, path: 'callback', secret: 'x' };
  const errors = validateConfig(bad);
  assert.ok(errors.length >= 4, 'konfigurasi salah dilaporkan');
  assert.ok(errors.some((message) => /OWNER_NUMBERS/.test(message)));
  assert.ok(errors.some((message) => /ANTIBAN_MIN/.test(message)));
  assert.ok(errors.some((message) => /PAYMENT_WEBHOOK_PORT/.test(message)));
});

await test('database: flush mengembalikan status, menulis fsync, dan menyimpan .bak', async () => {
  assert.equal(typeof dbModule.flushDatabase, 'function');
  assert.equal(typeof dbModule.getLastFlushError, 'function');
  const ok = dbModule.flushDatabase();
  assert.equal(ok, true);
  assert.equal(dbModule.getLastFlushError(), null);
  assert.ok(fs.existsSync(path.join(ROOT, 'data/regression-db.json')));
  dbModule.flushDatabase();
  assert.ok(fs.existsSync(path.join(ROOT, 'data/regression-db.json.bak')), '.bak tersimpan');
});

console.log(`\n${passed} lulus, ${failures.length} gagal.`);
if (failures.length) {
  for (const failure of failures) {
    console.error(`\n[GAGAL] ${failure.name}\n${failure.error.stack || failure.error.message}`);
  }
  process.exit(1);
}
process.exit(0);
