/**
 * Penyimpanan MySQL/MariaDB. Bot tetap bekerja dari memori dan berkas lokal; setiap perubahan
 * dikirim ke MySQL, dan data diambil kembali dari sana bila berkas lokal hilang atau lebih lama.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TABLE = 'akszyn_data';
const META = '_meta';
const FILES = 'berkas';
const FILE_NAME = /^migrasi-store-[\w-]{1,120}\.json$/;
const SYNC_DELAY_MS = 2000;
const RETRY_MS = [5000, 15_000, 60_000];
const BATCH_ROWS = 200;
const BATCH_BYTES = 2 * 1024 * 1024;
/** Setelan berisi banyak orang dipecah per baris supaya terbaca di phpMyAdmin. */
const SPLIT = { 'web.akun': 'akun', 'web.sesi': 'sesi' };
const isMap = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hash = (text) => crypto.createHash('sha1').update(text).digest('base64');
const rowKey = (group, key) => `${group}\n${key}`;

/** Terima mysql://... atau jdbc:mysql://... yang disalin dari panel Pterodactyl. */
export function parseMysqlUrl(value) {
  const raw = String(value || '').trim().replace(/^jdbc:/i, '');
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('MYSQL_URL tidak valid. Contoh: mysql://user:sandi@172.18.0.1:3306/nama_database');
  }
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!/^(mysql|mariadb):$/.test(url.protocol) || !url.hostname || !database) throw new Error('MYSQL_URL harus berisi alamat, user, dan nama database.');
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) || 3306, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database };
}

/** Semua data menjadi baris [kelompok, kunci, json]. */
export function toRows(data) {
  const rows = [];
  for (const [group, items] of Object.entries(data)) {
    if (!isMap(items) || group === META) continue;
    for (const [key, value] of Object.entries(items)) {
      if (group === 'settings' && Object.hasOwn(SPLIT, key) && isMap(value)) for (const [id, item] of Object.entries(value)) rows.push([SPLIT[key], id, JSON.stringify(item)]);
      else if (value !== undefined) rows.push([group, key, JSON.stringify(value)]);
    }
  }
  return rows;
}

export function fromRows(rows, empty) {
  const data = { ...empty };
  const owner = Object.fromEntries(Object.entries(SPLIT).map(([setting, group]) => [group, setting]));
  for (const [group, key, json] of rows) {
    const value = JSON.parse(json);
    if (Object.hasOwn(owner, group)) (data.settings[owner[group]] ??= {})[key] = value;
    else if (Object.hasOwn(data, group)) data[group][key] = value;
  }
  return data;
}

const field = (name) => `JSON_UNQUOTE(JSON_EXTRACT(isi, '$.${name}'))`;
const time = (name) => `FROM_UNIXTIME(NULLIF(CAST(${field(name)} AS DECIMAL(20,0)), 0) / 1000)`;
/** Tampilan siap baca. Kata sandi, token, dan sesi sengaja tidak ditampilkan. */
const VIEWS = {
  akun_web: `SELECT kunci AS id, ${field('nomor')} AS nomor, ${field('nama')} AS nama, ${field('username')} AS username, ${field('email')} AS email, ${time('dibuat')} AS dibuat, ${time('masuk')} AS terakhir_masuk FROM ${TABLE} WHERE kelompok = 'akun'`,
  pengguna_bot: `SELECT SUBSTRING_INDEX(kunci, '@', 1) AS nomor, ${time('createdAt')} AS pertama_chat, ${time('lastSeenAt')} AS terakhir_chat FROM ${TABLE} WHERE kelompok = 'users'`,
  bot: `SELECT kunci AS nomor, ${field('botName')} AS nama, SUBSTRING_INDEX(${field('ownerJid')}, '@', 1) AS pemilik, ${field('plan')} AS paket, ${field('status')} AS status, ${time('expiresAt')} AS aktif_sampai FROM ${TABLE} WHERE kelompok = 'jbInstances'`,
  pembelian_paket: `SELECT kunci AS id, SUBSTRING_INDEX(${field('ownerJid')}, '@', 1) AS pembeli, ${field('number')} AS nomor_bot, ${field('paket')} AS paket, CAST(${field('harga')} AS DECIMAL(15,0)) AS harga, ${field('method')} AS cara, ${field('status')} AS status, ${time('createdAt')} AS dibuat, ${time('paidAt')} AS dibayar FROM ${TABLE} WHERE kelompok = 'jbOrders'`,
  pesanan_toko: `SELECT kunci AS id, SUBSTRING_INDEX(${field('jid')}, '@', 1) AS pembeli, ${field('itemName')} AS produk, CAST(${field('quantity')} AS DECIMAL(15,0)) AS jumlah, CAST(${field('price')} AS DECIMAL(15,0)) AS harga, ${field('status')} AS status, ${time('createdAt')} AS dibuat FROM ${TABLE} WHERE kelompok = 'orders'`
};

/**
 * @param {{url: string, filesDir: string, connect?: Function, log?: Function}} options
 * `connect(config)` mengembalikan koneksi gaya mysql2/promise; bisa diganti saat diuji.
 */
export function createMysqlStore({ url, filesDir, connect = null, log = console.log }) {
  const target = parseMysqlUrl(url);
  const where = `${target.host}:${target.port}/${target.database}`;
  let link = null;
  let known = new Map();
  let knownFiles = new Map();
  let source = null;
  let timer = null;
  let running = null;
  let failures = 0;
  let blocked = '';
  let verified = false;
  const status = { aktif: true, tersambung: false, alamat: where, terakhir: 0, masalah: '' };

  async function open() {
    if (link) return link;
    const make = connect || (await import('mysql2/promise')).createConnection;
    const fresh = await make({ ...target, charset: 'utf8mb4', connectTimeout: 8000, enableKeepAlive: true });
    // Tanpa pendengar ini, koneksi yang putus saat menganggur menghentikan bot.
    fresh.on?.('error', () => drop(fresh));
    try {
      // Dua bot tidak boleh menulis ke database yang sama.
      const [[lock]] = await fresh.query('SELECT GET_LOCK(?, 3) AS dapat', [`akszyn:${target.database}`.slice(0, 64)]);
      if (Number(lock.dapat) !== 1) throw new Error('database ini sedang dipakai bot lain');
      await fresh.query(
        `CREATE TABLE IF NOT EXISTS ${TABLE} (kelompok VARCHAR(32) NOT NULL, kunci VARCHAR(500) NOT NULL, isi LONGTEXT NOT NULL, diubah TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (kelompok, kunci)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`
      );
    } catch (error) {
      await Promise.resolve(fresh.end?.()).catch(() => null);
      throw error;
    }
    link = fresh;
    return link;
  }
  function drop(which = link) {
    if (!which || which !== link) return;
    link = null;
    status.tersambung = false;
    try {
      which.destroy?.();
    } catch {
      // Sudah tertutup.
    }
  }

  const readFiles = () => {
    try {
      return fs.readdirSync(filesDir).filter((name) => FILE_NAME.test(name));
    } catch {
      return [];
    }
  };

  /** Baca isi MySQL dan ingat baris yang sudah ada di sana. */
  async function readRemote() {
    const db = await open();
    const [rows] = await db.query({ sql: `SELECT kelompok, kunci, isi FROM ${TABLE}`, rowsAsArray: true });
    const meta = rows.find(([group, key]) => group === META && key === 'versi');
    return { rows, remote: meta ? JSON.parse(meta[2]) : null };
  }
  function remember(rows) {
    known = new Map(rows.filter(([group]) => group !== META && group !== FILES).map(([group, key, json]) => [rowKey(group, key), hash(json)]));
    knownFiles = new Map(rows.filter(([group]) => group === FILES).map(([, name, json]) => [name, hash(JSON.parse(json))]));
    verified = true;
  }
  function block(reason) {
    blocked = reason;
    status.masalah = reason;
    log(`⚠️ MySQL (${where}) tidak dipakai: ${reason}.`);
    drop();
  }

  /**
   * Bandingkan data lokal dengan MySQL saat bot dinyalakan. `fresh` = belum ada berkas lokal yang berarti.
   * @returns data dari MySQL bila itu yang harus dipakai, atau null bila data lokal yang dipakai
   */
  async function start(local, { fresh, empty }) {
    let found;
    try {
      found = await readRemote();
    } catch (error) {
      fail(error);
      log(`⚠️ MySQL (${where}) belum bisa dipakai: ${status.masalah}. Bot memakai berkas lokal dan mencoba lagi sendiri.`);
      return null;
    }
    const { rows, remote } = found;
    const mine = local[META];
    if (remote && !fresh && mine.id !== remote.id) {
      block(`isinya milik bot lain. Pakai database kosong, atau hapus tabel ${TABLE} bila datanya tidak dibutuhkan`);
      return null;
    }
    remember(rows);
    for (const [group, name, json] of rows) {
      if (group !== FILES || !FILE_NAME.test(name) || fs.existsSync(path.join(filesDir, name))) continue;
      fs.mkdirSync(filesDir, { recursive: true });
      fs.writeFileSync(path.join(filesDir, name), JSON.parse(json), { mode: 0o600 });
    }
    await makeViews();
    status.tersambung = true;
    if (!remote || (!fresh && Number(mine.revisi) >= Number(remote.revisi))) {
      log(`✅ MySQL tersambung (${where}).`);
      return null;
    }
    log(`✅ MySQL tersambung (${where}). Data dipulihkan dari MySQL.`);
    status.terakhir = Date.now();
    return { ...fromRows(rows.filter(([group]) => group !== META && group !== FILES), empty), [META]: { id: remote.id, revisi: remote.revisi } };
  }

  async function makeViews() {
    for (const [name, sql] of Object.entries(VIEWS)) {
      // Tampilan hanya pelengkap; user tanpa izin CREATE VIEW tetap bisa menyimpan data.
      await link?.query(`CREATE OR REPLACE VIEW ${name} AS ${sql}`).catch(() => null);
    }
  }

  async function sync() {
    const data = source?.();
    if (!data || blocked) return;
    const db = await open();
    if (!verified) {
      // MySQL baru terjangkau setelah bot jalan: jangan timpa data yang lebih baru atau milik bot lain.
      const { rows, remote } = await readRemote();
      if (remote && (remote.id !== data[META].id || Number(remote.revisi) > Number(data[META].revisi))) return block('di sana sudah ada data lain. Tekan Restart supaya bot memeriksanya lagi');
      remember(rows);
      delete data[META].sementara;
    }
    const next = new Map();
    const changed = [];
    for (const row of toRows(data)) {
      const id = rowKey(row[0], row[1]);
      const sum = hash(row[2]);
      next.set(id, sum);
      if (known.get(id) !== sum) changed.push(row);
    }
    const files = new Map();
    for (const name of readFiles()) {
      const text = fs.readFileSync(path.join(filesDir, name), 'utf8');
      files.set(name, hash(text));
      if (knownFiles.get(name) !== files.get(name)) changed.push([FILES, name, JSON.stringify(text)]);
    }
    const removed = [...known.keys()].filter((id) => !next.has(id)).map((id) => id.split(/\n([\s\S]*)/).slice(0, 2));
    const meta = JSON.stringify({ id: data[META].id, revisi: data[META].revisi });
    await db.beginTransaction();
    try {
      for (let i = 0; i < changed.length;) {
        const batch = [];
        for (let bytes = 0; i < changed.length && batch.length < BATCH_ROWS && (!batch.length || bytes + changed[i][2].length < BATCH_BYTES); i += 1) {
          batch.push(changed[i]);
          bytes += changed[i][2].length;
        }
        await db.query(`INSERT INTO ${TABLE} (kelompok, kunci, isi) VALUES ? ON DUPLICATE KEY UPDATE isi = VALUES(isi)`, [batch]);
      }
      for (let i = 0; i < removed.length; i += BATCH_ROWS) await db.query(`DELETE FROM ${TABLE} WHERE (kelompok, kunci) IN (?)`, [removed.slice(i, i + BATCH_ROWS)]);
      await db.query(`INSERT INTO ${TABLE} (kelompok, kunci, isi) VALUES ? ON DUPLICATE KEY UPDATE isi = VALUES(isi)`, [[[META, 'versi', meta]]]);
      await db.commit();
    } catch (error) {
      await db.rollback().catch(() => null);
      throw error;
    }
    known = next;
    knownFiles = files;
    if (!status.tersambung) {
      log(`✅ MySQL tersambung lagi (${where}), data sudah disamakan.`);
      await makeViews();
    }
    Object.assign(status, { tersambung: true, terakhir: Date.now(), masalah: '' });
    failures = 0;
  }

  function fail(error) {
    const hints = { ECONNREFUSED: 'alamat atau port tidak menerima koneksi', ETIMEDOUT: 'alamat tidak bisa dijangkau', ENOTFOUND: 'alamat tidak ditemukan', ER_ACCESS_DENIED_ERROR: 'user atau kata sandi salah', ER_BAD_DB_ERROR: 'nama database tidak ada', ER_DBACCESS_DENIED_ERROR: 'user tidak punya izin ke database itu' };
    status.masalah = hints[error.code] || String(error.message || error).slice(0, 160);
    drop();
  }

  async function run() {
    try {
      await sync();
    } catch (error) {
      if (!failures) log(`⚠️ Gagal menyimpan ke MySQL: ${String(error.message).slice(0, 160)}. Data aman di berkas lokal dan dicoba lagi.`);
      fail(error);
      schedule(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      failures += 1;
    }
  }
  function schedule(delay = SYNC_DELAY_MS) {
    if (blocked || timer) return;
    timer = setTimeout(() => {
      timer = null;
      // Satu pengiriman dalam satu waktu; perubahan selama berjalan dikirim sesudahnya.
      running = (running || Promise.resolve()).then(run);
    }, delay);
    timer.unref?.();
  }

  return {
    status,
    start,
    /** `getData` dipanggil saat mengirim, jadi selalu memakai isi terbaru. */
    watch(getData) {
      source = getData;
      schedule();
    },
    changed: () => schedule(),
    /** Kirim perubahan terakhir lalu tutup koneksi, paling lama `limitMs`. */
    async close(limitMs = 8000) {
      clearTimeout(timer);
      timer = null;
      const finish = (async () => {
        await running;
        if (!blocked) await sync().catch(() => null);
        const old = link;
        link = null;
        await old?.end?.().catch(() => null);
      })();
      await Promise.race([finish, new Promise((resolve) => { setTimeout(resolve, limitMs).unref?.(); })]);
    }
  };
}
