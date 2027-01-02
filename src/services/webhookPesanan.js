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

export const readWebhook = () => ({ secret: '', url: '', dipasang: 0, diuji: 0, terakhir: 0, ditolak: 0, alasan: '', gagal: '', bentuk: '', bentrok: '', ...db.getSetting(KEY) });
const update = (patch) => db.setSetting(KEY, { ...readWebhook(), ...patch });

let checkOrder = null;
/** `fn(refId)` memeriksa satu pesanan dan mengabari pembelinya. Diisi saat bot menyala. */
export const setOrderChecker = (fn) => { checkOrder = fn; };

/** SHA256(ref_id:invoice:status:secret), sesuai dokumentasi penyedia. */
export function signatureOf(body, secret, status = { 'order.item.sent': 'item.sent', 'webhook.test': 'test' }[body?.event] || body?.data?.status || '') {
  return crypto.createHash('sha256').update([body?.data?.ref_id || '', body?.data?.invoice || '', status, secret].join(':')).digest('hex');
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
  const matches = (status) => {
    const expected = Buffer.from(signatureOf(body, secret, status));
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
  };
  // Uji coba tidak selalu ditandatangani persis seperti di dokumentasi. Semua bentuk tetap membutuhkan kunci yang benar.
  const isTest = body.event === 'webhook.test' || event === 'webhook.test';
  const rawHmac = () => {
    const expected = Buffer.from(crypto.createHmac('sha256', secret).update(raw).digest('hex'));
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
  };
  const valid = Boolean(secret) && (matches() || rawHmac() || (isTest && ['test', String(body.data?.status || ''), 'webhook.test', ''].some(matches)));
  if (!valid) {
    // Dicatat paling sering tiap 10 detik supaya kiriman iseng tidak membebani database.
    if (now - readWebhook().ditolak > 10_000) update({ ditolak: now, alasan: !secret ? 'tanpa-kunci' : given.length ? 'kunci-beda' : 'tanpa-tanda', bentuk: shapeOf(body, event, given.length) });
    return { status: 401, body: { error: 'Invalid signature' } };
  }
  if (isTest) {
    update({ diuji: now, gagal: '' });
    return { status: 200, body: { status: 'ok' } };
  }
  update({ terakhir: now });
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
    if (state.diuji >= started) return { ok: true, rejected: false, answer };
    if (state.ditolak) return { ok: false, rejected: true, answer };
    if (failure) throw failure;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { ok: false, rejected: false, answer };
}
