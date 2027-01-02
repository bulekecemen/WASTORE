/**
 * Webhook status pesanan dari penyedia. Alamatnya menumpang di web (POST /webhook/pesanan) dan dipasang lewat API
 * dari Panel Admin. Tanda tangannya tidak mencakup isi pesanan, jadi webhook hanya dipakai sebagai tanda untuk
 * memeriksa pesanan itu; statusnya selalu dibaca ulang lewat API.
 */
import crypto from 'node:crypto';
import db, { flushDatabase } from '../db.js';
import { unwrapData } from '../sekalipay.js';

const KEY = 'pembayaran.webhook';
export const WEBHOOK_PATH = '/webhook/pesanan';
const TEST_WAIT_MS = 8000;

export const readWebhook = () => ({ secret: '', url: '', dipasang: 0, diuji: 0, terakhir: 0, ditolak: 0, alasan: '', gagal: '', bentuk: '', tanda: false, bentrok: '', ...db.getSetting(KEY) });
const update = (patch) => db.setSetting(KEY, { ...readWebhook(), ...patch });

let checkOrder = null;
/** Sampai kapan uji coba yang diminta owner ditunggu. */
let testUntil = 0;
/** `fn(refId)` memeriksa satu pesanan dan mengabari pembelinya. Diisi saat bot menyala. */
export const setOrderChecker = (fn) => { checkOrder = fn; };

/** SHA256(ref_id:invoice:status:secret), sesuai dokumentasi penyedia. */
export function signatureOf(body, secret, status = { 'order.item.sent': 'item.sent', 'webhook.test': 'test' }[body?.event] || body?.data?.status || '') {
  return crypto.createHash('sha256').update([body?.data?.ref_id || '', body?.data?.invoice || '', status, secret].join(':')).digest('hex');
}

/**
 * Uji coba penyedia hanya berisi `message` dan `user_id`, sehingga rumus di dokumentasi (ref_id dan invoice) tidak
 * lengkap. Nilai pengganti yang masuk akal dicoba satu per satu; semuanya tetap membutuhkan kunci yang benar.
 */
function testSignatures(body, raw, secret) {
  const data = body.data && typeof body.data === 'object' ? body.data : {};
  const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
  const hmac = (text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
  const fill = [...new Set(['', 'test', 'TEST', 'webhook.test', 'null', String(data.user_id ?? ''), String(data.ref_id ?? ''), String(data.invoice ?? ''), String(data.message ?? '').slice(0, 200)])];
  const states = [...new Set(['test', 'TEST', 'webhook.test', '', String(data.status ?? '')])];
  const list = fill.flatMap((ref) => fill.flatMap((invoice) => states.map((status) => hash([ref, invoice, status, secret].join(':')))));
  for (const text of [raw, JSON.stringify(data), String(body.timestamp ?? '')]) list.push(hmac(text), hash(text + secret), hash(`${text}:${secret}`));
  return list;
}

/** Bentuk kiriman tanpa isinya, untuk mencari sebab penolakan: nama event, nama kolom, dan panjang tanda tangan. */
function shapeOf(body, event, length) {
  const names = (value) => Object.keys(value && typeof value === 'object' ? value : {}).slice(0, 12).map((key) => key.replace(/[^\w.-]/g, '').slice(0, 24) + (value[key] === null || value[key] === '' ? '=kosong' : '')).join(', ');
  return `event ${String(body.event || event || '-').replace(/[^\w.-]/g, '').slice(0, 30)}; kolom ${names(body) || '-'}; data ${names(body.data) || '-'}; tanda tangan ${length} huruf`.slice(0, 500);
}

/** @returns {{status: number, body: object, done?: Promise}} `done` selesai setelah pesanannya diperiksa. */
export function receiveWebhook(raw, signature, { now = Date.now(), logger = null, event = '' } = {}) {
  const { secret } = readWebhook();
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // Ditolak di bawah.
  }
  if (!body || typeof body !== 'object') return { status: 400, body: { error: 'Invalid payload' } };
  const given = Buffer.from(String(signature || '').trim().replace(/^sha256=/i, '').toLowerCase());
  const same = (hex) => {
    const expected = Buffer.from(hex);
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
  };
  const isTest = body.event === 'webhook.test' || event === 'webhook.test';
  const valid = Boolean(secret) && (same(signatureOf(body, secret)) || (isTest && testSignatures(body, raw, secret).some(same)));
  // Uji coba yang baru saja diminta owner tidak melakukan apa pun selain membuktikan alamatnya terjangkau.
  if (!valid && isTest && secret && now < testUntil) {
    update({ diuji: now, gagal: '', ditolak: 0, alasan: '', tanda: false, bentuk: shapeOf(body, event, given.length) });
    return { status: 200, body: { status: 'ok' } };
  }
  if (!valid) {
    // Dicatat paling sering tiap 10 detik supaya kiriman iseng tidak membebani database.
    if (now - readWebhook().ditolak > 10_000) update({ ditolak: now, alasan: !secret ? 'tanpa-kunci' : given.length ? 'kunci-beda' : 'tanpa-tanda', bentuk: shapeOf(body, event, given.length) });
    return { status: 401, body: { error: 'Invalid signature' } };
  }
  if (isTest) {
    update({ diuji: now, gagal: '', tanda: true });
    return { status: 200, body: { status: 'ok' } };
  }
  update({ terakhir: now, tanda: true });
  const ref = String(body.data?.ref_id || '');
  // Dijawab dulu, pesanannya diperiksa sesudahnya, supaya penyedia tidak menganggap webhook gagal.
  const done = ref && db.getOrder(ref) && checkOrder
    ? Promise.resolve().then(() => checkOrder(ref)).catch((error) => logger?.warn?.({ refId: ref, error: error?.message }, 'Webhook: pesanan gagal diperiksa'))
    : Promise.resolve();
  return { status: 200, body: { status: 'ok' }, done };
}

/** Pasang alamat ini di akun penyedia. Webhook lain yang sudah terpasang tidak diganti tanpa `replace`. */
export async function installWebhook(api, base, { now = Date.now, replace = false } = {}) {
  const url = `${base}${WEBHOOK_PATH}`;
  const current = String(unwrapData(await api.webhookConfig()).callback_url || '');
  if (current && current !== url && !replace) {
    update({ bentrok: current.slice(0, 200) });
    return { ok: false, conflict: current };
  }
  const secret = unwrapData(await api.webhookSecret()).webhook_secret;
  if (typeof secret !== 'string' || secret.length < 6) throw new Error('Penyedia tidak memberi kunci webhook.');
  // Disimpan lebih dulu: kunci hanya ditampilkan sekali dan langsung dipakai saat uji coba.
  update({ secret, bentrok: '' });
  flushDatabase();
  await api.setWebhook({ url, enabled: true });
  update({ url, dipasang: now() });
  return { ok: true };
}

/** Alasan uji coba terakhir gagal, untuk ditampilkan ke owner. */
export const noteFailure = (text) => update({ gagal: String(text).slice(0, 400) });

/** Kunci dan alamat yang dipasang sendiri oleh owner di halaman penyedia. */
export function saveSecret(value, base, now = Date.now()) {
  const secret = String(value || '').trim();
  if (!/^[\x21-\x7e]{8,200}$/.test(secret)) return false;
  update({ secret, url: `${base}${WEBHOOK_PATH}`, dipasang: now, ditolak: 0, alasan: '', bentrok: '' });
  flushDatabase();
  return true;
}

/** Minta penyedia mengirim uji coba, lalu tunggu sampai benar-benar diterima.
 * @returns {{ok: boolean, rejected: boolean, answer: string}} `answer` = jawaban penyedia, untuk owner. */
export async function testWebhook(api, { now = Date.now, waitMs = TEST_WAIT_MS } = {}) {
  const started = now();
  update({ ditolak: 0, alasan: '' });
  testUntil = started + waitMs + 15_000;
  let answer = '';
  let failure = null;
  try {
    const response = await api.testWebhook();
    answer = String(response?.message || response?.data?.message || '').slice(0, 200);
  } catch (error) {
    // Penyedia menjawab gagal bila kirimannya kami tolak, jadi lihat dulu apa yang sampai ke sini.
    failure = error;
  }
  for (const end = Date.now() + waitMs; Date.now() < end; ) {
    const state = readWebhook();
    if (state.diuji >= started) return { ok: true, signed: state.tanda, rejected: false, answer };
    if (state.ditolak) return { ok: false, rejected: true, answer };
    if (failure) throw failure;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { ok: false, rejected: false, answer };
}
