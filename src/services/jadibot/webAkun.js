/**
 * Akun web: sesi, kata sandi, dan login Google. Pemilik bot dikenali dari nomor WhatsApp,
 * jadi akun Google harus menautkan nomor lewat OTP sekali sebelum bisa membuat bot.
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import config from '../../../config.js';
import db from '../../db.js';
import { isValidJbNumber } from './payment.js';
import { WebError } from './webError.js';

const ACCOUNTS = 'web.akun';
const SESSIONS = 'web.sesi';
export const SESSION_MS = 7 * 86_400_000;
const MAX_SESSIONS = 2000;
const STATE_MS = 10 * 60_000;
const SCRYPT = { N: 16_384, r: 8, p: 1 };
const scrypt = promisify(crypto.scrypt);
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
const b64 = (buffer) => buffer.toString('base64url');

const isMap = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const load = (key) => (isMap(db.getSetting(key)) ? db.getSetting(key) : {});

export const googleReady = () => Boolean(config.jadibot.web.googleId);
const GOOGLE_KEYS = 'https://www.googleapis.com/oauth2/v3/certs';

const decodePart = (part) => {
  try {
    return JSON.parse(Buffer.from(String(part), 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${b64(salt)}.${b64(await scrypt(password, salt, 32, SCRYPT))}`;
}
async function checkPassword(password, stored) {
  // Akun tanpa kata sandi tetap dihitung supaya lamanya jawaban tidak membocorkan akun yang ada.
  const [salt, hash] = String(stored || `${b64(Buffer.alloc(16))}.${b64(Buffer.alloc(32))}`).split('.').map((part) => Buffer.from(part, 'base64url'));
  return crypto.timingSafeEqual(await scrypt(password, salt, 32, SCRYPT), hash) && Boolean(stored);
}

/** Aturan kata sandi baru, dipakai di semua tempat kata sandi dibuat. */
function cleanPassword(value, hindari = []) {
  const password = String(value || '');
  if (password.length < 8 || password.length > 200) throw new WebError('Kata sandi minimal 8 karakter.');
  if (hindari.some((item) => item && password.toLowerCase() === String(item).toLowerCase())) throw new WebError('Kata sandi jangan sama dengan username, nomor, atau email.');
  return password;
}
function cleanName(value) {
  const name = String(value || '').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 60) throw new WebError('Nama harus 2 sampai 60 karakter.');
  return name;
}
function cleanEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 200 || !/^[^\s@<>"']{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) throw new WebError('Email tidak valid. Contoh: nama@gmail.com.');
  return email;
}

export function createAccounts({ now, logger = null, fetcher = (...args) => fetch(...args) }) {
  let keys = { at: 0, list: [] };
  // Secret yang pernah ditolak Google tidak dicoba lagi sampai bot dinyalakan ulang.
  let secretRejected = false;
  const pending = new Map(); // state OAuth -> { verifier, nonce, until, link }

  const all = () => Object.values(load(ACCOUNTS));
  const get = (id) => load(ACCOUNTS)[id] || null;
  function save(account) {
    db.setSetting(ACCOUNTS, { ...load(ACCOUNTS), [account.id]: account });
    return account;
  }
  function remove(id) {
    const accounts = { ...load(ACCOUNTS) };
    delete accounts[id];
    db.setSetting(ACCOUNTS, accounts);
  }
  const byNumber = (number) => all().find((item) => item.nomor === number) || null;
  const create = (data) => save({ id: crypto.randomBytes(9).toString('hex'), dibuat: now(), nomor: '', ...data });
  const forNumber = (number) => byNumber(number) || create({ nomor: number });

  // ---------- Sesi ----------
  function open(account) {
    const at = now();
    const sid = crypto.randomBytes(24).toString('hex');
    const sessions = Object.entries(load(SESSIONS)).filter(([, item]) => item.until > at);
    db.setSetting(SESSIONS, Object.fromEntries([...sessions.slice(-(MAX_SESSIONS - 1)), [sha(sid), { akun: account.id, until: at + SESSION_MS }]]));
    save({ ...(get(account.id) || account), masuk: at });
    return sid;
  }
  function session(sid) {
    const item = sid && load(SESSIONS)[sha(sid)];
    return item && item.until > now() ? get(item.akun) : null;
  }
  function close(sid) {
    const sessions = { ...load(SESSIONS) };
    delete sessions[sha(sid)];
    db.setSetting(SESSIONS, sessions);
  }
  const closeAll = (id) => db.setSetting(SESSIONS, Object.fromEntries(Object.entries(load(SESSIONS)).filter(([, item]) => item.akun !== id)));

  // ---------- Kata sandi dan profil ----------
  async function loginPassword({ siapa, sandi }) {
    const name = String(siapa || '').trim().toLowerCase();
    const number = isValidJbNumber(name);
    const password = String(sandi || '').slice(0, 200);
    // Email tidak dibuktikan, jadi bisa sama di beberapa akun; kata sandinya yang menentukan.
    const found = !name ? [] : name.includes('@') ? all().filter((item) => item.sandi && item.email?.toLowerCase() === name).slice(0, 3) : all().filter((item) => (number && item.nomor === number) || item.username?.toLowerCase() === name).slice(0, 1);
    for (const account of found.length ? found : [null]) if (await checkPassword(password, account?.sandi)) return account;
    throw new WebError('Data masuk atau kata sandi salah.', 401);
  }

  // ---------- Daftar dan lupa kata sandi ----------
  function cleanUsername(value, id = '') {
    const username = String(value || '').trim();
    if (!/^[A-Za-z][A-Za-z0-9_.]{2,29}$/.test(username)) throw new WebError('Username harus 3 sampai 30 karakter: huruf, angka, titik, atau garis bawah, dan diawali huruf.');
    if (all().some((item) => item.id !== id && item.username?.toLowerCase() === username.toLowerCase())) throw new WebError('Username itu sudah dipakai.');
    return username;
  }
  /** Periksa isian pendaftaran. Dipanggil sebelum kode dikirim dan sekali lagi sebelum kode dipakai. */
  function checkRegistration({ nama, username, email, sandi, nomor }) {
    const number = isValidJbNumber(nomor);
    if (!number) throw new WebError('Nomor tidak valid. Contoh: 081234567890.');
    // Username milik nomor ini sendiri boleh diisi lagi.
    const data = { nama: cleanName(nama), username: cleanUsername(username, byNumber(number)?.id), email: cleanEmail(email) };
    return { ...data, sandi: cleanPassword(sandi, [data.username, data.email, number, String(nomor).trim()]) };
  }
  /** Nomornya sudah dibuktikan. Akun lama hanya dilengkapi bagian yang masih kosong, tidak ditimpa. */
  async function register(number, data) {
    const hash = await hashPassword(data.sandi);
    // Dibaca setelah menunggu, supaya dua pendaftaran bersamaan tidak mendapat username yang sama.
    const old = byNumber(number);
    cleanUsername(data.username, old?.id);
    const kept = Boolean(old && (old.username || old.sandi || old.email));
    const filled = { ...data, sandi: old?.sandi || hash };
    for (const key of ['nama', 'username', 'email']) if (old?.[key]) filled[key] = old[key];
    return { account: old ? save({ ...old, ...filled }) : create({ nomor: number, ...filled }), kept };
  }
  /** Nomornya sudah dibuktikan lewat kode. Semua perangkat lama dikeluarkan. */
  async function resetPassword(number, baru) {
    const account = byNumber(number);
    if (!account) throw new WebError('Nomor ini belum punya akun. Silakan daftar dulu.', 404);
    const sandi = await hashPassword(baru);
    closeAll(account.id);
    return save({ ...get(account.id), sandi });
  }
  function setProfile(account, { nama, username, email }) {
    const data = { nama: cleanName(nama), username: cleanUsername(username, account.id) };
    // Email akun Google selalu mengikuti Google.
    if (!account.googleId) data.email = String(email || '').trim() ? cleanEmail(email) : '';
    save({ ...account, ...data });
  }
  async function setPassword(account, { lama, baru }) {
    const password = cleanPassword(baru, [account.username, account.email, account.nomor]);
    if (account.sandi && !(await checkPassword(String(lama || ''), account.sandi))) throw new WebError('Kata sandi lama salah.');
    save({ ...get(account.id), sandi: await hashPassword(password) });
  }
  /** Verifikasi dua langkah: setelah kata sandi, kode WhatsApp juga diminta. Mematikannya butuh kata sandi. */
  async function setTwoStep(account, { nyala, sandi }) {
    if (nyala === true) {
      if (!account.sandi) throw new WebError('Buat kata sandi dulu. Tanpa kata sandi, akunmu sudah selalu memakai kode WhatsApp.');
    } else if (!(await checkPassword(String(sandi || '').slice(0, 200), account.sandi))) throw new WebError('Kata sandi salah.');
    save({ ...get(account.id), dua: nyala === true });
  }
  function setUsername(account, value) {
    save({ ...account, username: cleanUsername(value, account.id) });
  }
  function createToken(account) {
    const token = `aks_${crypto.randomBytes(24).toString('hex')}`;
    save({ ...account, token: sha(token) });
    return token;
  }
  const byToken = (token) => (/^aks_[a-f0-9]{48}$/.test(token) ? all().find((item) => item.token === sha(token)) || null : null);

  /** Nomor sudah dibuktikan lewat OTP: pasang ke akun ini, atau gabung ke akun lama milik nomor itu. */
  function attachNumber(account, number) {
    const owner = byNumber(number);
    if (!owner) return save({ ...account, nomor: number });
    if (owner.googleId && owner.googleId !== account.googleId) throw new WebError('Nomor ini sudah terhubung ke akun Google lain. Masuk dengan kode WhatsApp, lalu lepaskan Google di Profil.');
    remove(account.id);
    closeAll(account.id);
    return save({ ...owner, googleId: account.googleId, email: account.email });
  }

  /** Isi ID token bila benar-benar ditandatangani Google (RS256), atau null. */
  async function verifyIdToken(token) {
    const parts = String(token || '').split('.');
    const header = decodePart(parts[0]);
    if (parts.length !== 3 || header?.alg !== 'RS256' || !header.kid) return null;
    const find = () => keys.list.find((key) => key.kid === header.kid);
    // Google mengganti kuncinya berkala; kunci yang belum dikenal diambil ulang paling sering tiap menit.
    if ((!find() && now() - keys.at > 60_000) || now() - keys.at > 6 * 3_600_000) {
      const res = await fetcher(GOOGLE_KEYS, { signal: AbortSignal.timeout(15_000) });
      const body = res.ok ? await res.json().catch(() => null) : null;
      if (Array.isArray(body?.keys)) keys = { at: now(), list: body.keys };
    }
    const key = find();
    if (!key) return null;
    const publicKey = crypto.createPublicKey({ key: { kty: 'RSA', n: key.n, e: key.e }, format: 'jwk' });
    const signed = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], 'base64url'));
    return signed ? decodePart(parts[1]) : null;
  }

  /** Tukar kode dengan ID token. Jawabannya langsung dari Google lewat HTTPS, jadi cukup dibaca. */
  async function exchangeCode(code, entry) {
    const res = await fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: config.jadibot.web.googleId, client_secret: config.jadibot.web.googleSecret, redirect_uri: entry.redirect, grant_type: 'authorization_code', code_verifier: entry.verifier }).toString(),
      signal: AbortSignal.timeout(15_000)
    });
    const body = await res.json().catch(() => null);
    if (body?.error === 'invalid_client') {
      secretRejected = true;
      // Biasanya Secret milik client lain. Login diulang tanpa Secret.
      throw Object.assign(new WebError('ulang'), { link: entry.link });
    }
    if (!res.ok) logger?.warn?.({ alasan: String(body?.error || res.status).slice(0, 80) }, 'jadibot web: Google menolak kode login');
    return res.ok ? decodePart(String(body?.id_token).split('.')[1]) : null;
  }

  // ---------- Google (OpenID Connect) ----------
  /** Tanpa Client Secret, Google mengirim ID token lewat formulir dan tanda tangannya diperiksa di sini. */
  function googleStart({ base, link = '', retry = false }) {
    if (!googleReady()) throw new WebError('belum-siap');
    const at = now();
    for (const [key, item] of pending) if (item.until <= at) pending.delete(key);
    if (pending.size > 1000) pending.delete(pending.keys().next().value);
    const state = b64(crypto.randomBytes(24));
    const verifier = b64(crypto.randomBytes(32));
    const nonce = b64(crypto.randomBytes(16));
    const direct = secretRejected || !config.jadibot.web.googleSecret;
    pending.set(state, { verifier, nonce, link, direct, until: at + STATE_MS, redirect: `${base}/auth/google/balik` });
    const query = new URLSearchParams({
      client_id: config.jadibot.web.googleId,
      redirect_uri: `${base}/auth/google/balik`,
      ...(direct ? { response_type: 'id_token', response_mode: 'form_post' } : { response_type: 'code', code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' }),
      scope: 'openid email profile',
      state,
      nonce,
      // Saat diulang otomatis, pengunjung sudah memilih akunnya.
      ...(retry ? {} : { prompt: 'select_account' })
    });
    return { state, direct, url: `https://accounts.google.com/o/oauth2/v2/auth?${query}` };
  }

  /** @returns akun yang masuk. `cookieState` mengikat jawaban Google ke browser yang memulai. */
  async function googleFinish({ state, code, idToken, cookieState }) {
    const entry = pending.get(state);
    pending.delete(state);
    if (!entry || entry.until <= now() || state !== cookieState || !(entry.direct ? idToken : code)) throw new WebError('gagal');
    const claims = entry.direct ? await verifyIdToken(idToken) : await exchangeCode(code, entry);
    const valid = claims?.sub && claims.aud === config.jadibot.web.googleId && ['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) && claims.exp * 1000 > now() && claims.nonce === entry.nonce && claims.email_verified === true;
    if (!valid) throw new WebError('gagal');
    const google = { googleId: String(claims.sub), email: String(claims.email || '').slice(0, 200) };
    const known = all().find((item) => item.googleId === google.googleId);
    if (!entry.link) return known ? save({ ...known, email: google.email }) : create(google);
    const target = get(entry.link);
    if (!target) throw new WebError('gagal');
    if (known && known.id !== target.id) {
      // Akun Google yang belum punya nomor hanya sisa pendaftaran, jadi aman digabung.
      if (known.nomor) throw new WebError('dipakai');
      remove(known.id);
    }
    return save({ ...target, ...google });
  }
  function unlinkGoogle(account) {
    if (!account.nomor) throw new WebError('Hubungkan nomor WhatsApp dulu.');
    const { googleId: _id, email: _email, ...rest } = account;
    save(rest);
  }

  const isOwner = (number) => Boolean(number) && (config.owner.numbers || []).includes(number);
  const roleOf = (account) => (isOwner(account?.nomor) ? 'owner' : account?.admin ? 'admin' : 'user');
  const describe = (account) => ({
    nomor: account.nomor, nama: account.nama || '', username: account.username || '', email: account.email || '', google: Boolean(account.googleId), sandi: Boolean(account.sandi), token: Boolean(account.token), dua: Boolean(account.dua), peran: roleOf(account), dibuat: account.dibuat
  });

  return { all, get, save, byNumber, forNumber, open, session, close, closeAll, loginPassword, checkRegistration, register, resetPassword, cleanPassword, setProfile, setPassword, setTwoStep, setUsername, createToken, byToken, attachNumber, googleStart, googleFinish, unlinkGoogle, roleOf, describe };
}
