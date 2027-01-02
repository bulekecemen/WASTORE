/** Pengaturan satu jadibot dari web: aturan, identitas, perintah, pengguna, gambar, siaran, sewa, cadangan, dan log. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db, { flushDatabase } from '../../db.js';
import { FEATURE_GROUPS } from '../../plugins/menu.js';
import { isFfmpegAvailable, runFfmpeg, withTempDir } from '../ffmpeg.js';
import { normalizeCommand } from '../maintenanceFitur.js';
import { PREFIXES } from '../prefix.js';
import { DAFTAR_KOTA, jamKota, waktuSholat } from '../waktuSholat.js';
import { ALWAYS_ON, MODES, PESAN, clearRules, inBot, readRules, saveRules } from './aturanBot.js';
import { sniffProof } from './bukti.js';
import { mainSections, readMainRules, readMainSwitches, setMainImage, setMainSwitch } from './botUtama.js';
import { brandFor, cleanBotName, isTrialRecord } from './merekBot.js';
import { isValidJbNumber } from './payment.js';
import { WebError } from './webError.js';
import { readGroup, saveSection, setToggle } from './webGrup.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DAY_MS = 86_400_000;
const BACKUP_VERSION = 1;
const MAX_TARGETS = 50;
const MEDIA_TTL_MS = 10 * 60_000;
const PIN_HOST = 'https://i.pinimg.com/';
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const text = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const isMap = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Perintah yang bisa dinyalakan atau dimatikan pemilik bot. */
const commandList = () =>
  FEATURE_GROUPS.filter((group) => !group.ownerOnly && group.key !== 'donate').flatMap((group) =>
    group.commands.map(({ cmd, desc }) => ({ cmd, ket: desc.replace(/: *!.*$/, ''), menu: group.title.replace(/^[^\p{L}]+/u, '').replace(/^Menu /, '') })));

async function shrinkImage(buffer) {
  if (!(await isFfmpegAvailable())) return buffer;
  try {
    return await withTempDir(async (dir) => {
      const [source, target] = [path.join(dir, 'asal'), path.join(dir, 'hasil.jpg')];
      fs.writeFileSync(source, buffer);
      await runFfmpeg(['-y', '-i', source, '-vf', "scale='min(1280,iw)':-2", '-frames:v', '1', '-q:v', '4', target]);
      return fs.readFileSync(target);
    });
  } catch {
    throw new WebError('Gambar rusak atau tidak bisa dibaca.');
  }
}

/** Bagian yang hanya ada di jadibot. */
const ONLY_JADIBOT = new Set(['identitas', 'reset', 'pulihkan', 'log-bersih']);

export function createBotWeb({ manager, ownBot, instanceOf, groups, now, fetcher = (...args) => fetch(...args) }) {
  const media = new Map(); // akun -> berkas siaran yang menunggu dikirim
  const running = new Set(); // bot yang sedang mengirim siaran
  const numberOf = (record) => record.number || record.key;
  const imagePath = (record) => path.join(config.jadibot.mediaDir || 'data/jadibot-media', numberOf(record), 'menu.jpg');

  function online(record) {
    const inst = instanceOf(record);
    if (!inst?.ready) throw new WebError('Bot belum tersambung. Nyalakan bot dulu.');
    return inst.socket;
  }

  function read(number, nomor) {
    const record = ownBot(number, nomor);
    const id = numberOf(record);
    const rules = { ...readRules(id), ...(record.utama ? readMainRules() : {}) };
    const off = new Set(rules.mati);
    return {
      nomor: id,
      utama: Boolean(record.utama),
      sakelarUtama: record.utama ? readMainSwitches() : null,
      nama: brandFor(record).botName,
      namaAsli: record.botName || '',
      prefix: record.prefix || config.jadibot.prefix,
      daftarPrefix: PREFIXES,
      trial: isTrialRecord(record),
      identitas: { footer: record.footerTeks || '', pack: record.stickerPack || '', pembuat: record.stickerAuthor || '' },
      aturan: { mode: rules.mode, antiCall: rules.antiCall, autoRead: rules.autoRead, autoBio: rules.autoBio, gayaMenu: rules.gayaMenu },
      sholat: { ...rules.sholat, waktu: waktuSholat(rules.sholat.kota, now()).map(({ nama, at }) => ({ nama, jam: jamKota(rules.sholat.kota, at) })) },
      kota: DAFTAR_KOTA,
      pesan: Object.fromEntries(Object.keys(PESAN).map((key) => [key, rules.pesan[key] || ''])),
      pesanBawaan: PESAN,
      perintah: commandList().map((item) => ({ ...item, tetap: ALWAYS_ON.has(item.cmd), aktif: !off.has(normalizeCommand(item.cmd)) })),
      larang: rules.larang,
      gambar: record.menuImage ? Number(record.menuImageAt || 1) : 0,
      siaran: inBot(id, () => db.getSetting('panel.siaran')) || [],
      mengirim: running.has(id),
      sewa: Object.entries(rules.sewa).map(([grup, item]) => ({ grup, nama: item.nama, sampai: item.sampai }))
    };
  }

  const setImage = (record, file, at) => (record.utama ? setMainImage(file, at) : db.setJbInstance(record.key, { menuImage: file, menuImageAt: at }));

  // ---------- Simpan per bagian ----------
  const sections = {
    aturan(record, data) {
      if (!MODES.includes(data.mode) || !['klasik', 'v2'].includes(data.gayaMenu)) throw new WebError('Pilihan tidak dikenal.');
      if (!record.utama && !PREFIXES.includes(data.prefix)) throw new WebError('Prefix tidak dikenal.');
      if (record.utama) return mainSections.aturan(data);
      db.setJbInstance(record.key, { prefix: data.prefix });
      saveRules(numberOf(record), { mode: data.mode, gayaMenu: data.gayaMenu, antiCall: data.antiCall === true, autoRead: data.autoRead === true, autoBio: data.autoBio === true });
    },
    identitas(record, data) {
      const patch = {};
      for (const [from, to, label] of [['nama', 'botName', 'Nama bot'], ['footer', 'footerTeks', 'Watermark'], ['pack', 'stickerPack', 'Nama pack stiker'], ['pembuat', 'stickerAuthor', 'Pembuat stiker']]) {
        const wanted = String(data[from] ?? '').trim();
        const clean = wanted ? cleanBotName(wanted) : '';
        if (wanted && !clean) throw new WebError(`${label} harus 2 sampai 30 karakter dan berisi huruf atau angka.`);
        patch[to] = clean;
      }
      db.setJbInstance(record.key, patch);
    },
    pesan(record, data) {
      const pesan = {};
      for (const key of Object.keys(PESAN)) {
        const value = text(data[key], 1000);
        if (value && value !== PESAN[key]) pesan[key] = value;
      }
      saveRules(numberOf(record), { pesan });
    },
    sholat(record, data) {
      if (!DAFTAR_KOTA.includes(data.kota)) throw new WebError('Kota tidak ada di daftar.');
      const grup = (Array.isArray(data.grup) ? data.grup : []).map(String).filter((jid) => jid.endsWith('@g.us')).slice(0, MAX_TARGETS);
      if (data.aktif === true && !grup.length) throw new WebError('Pilih minimal satu grup.');
      saveRules(numberOf(record), { sholat: { aktif: data.aktif === true, kota: data.kota, grup } });
    },
    perintah(record, data) {
      const known = new Set(commandList().map((item) => normalizeCommand(item.cmd)));
      const mati = [...new Set((Array.isArray(data.mati) ? data.mati : []).map((cmd) => normalizeCommand(cmd)))].filter((cmd) => known.has(cmd) && !ALWAYS_ON.has(cmd));
      saveRules(numberOf(record), { mati });
    },
    larang(record, data) {
      const target = isValidJbNumber(data.target) || String(data.target || '').replace(/\D/g, '');
      if (!/^\d{8,20}$/.test(target)) throw new WebError('Nomor tidak valid.');
      if (record.utama) return mainSections.larang(target, data.hapus === true);
      const { larang } = readRules(numberOf(record));
      if (data.hapus === true) return saveRules(numberOf(record), { larang: larang.filter((item) => item !== target) });
      if (larang.length >= 500) throw new WebError('Daftar larangan sudah penuh.');
      return saveRules(numberOf(record), { larang: [...new Set([...larang, target])] });
    },
    'gambar-hapus'(record) {
      fs.rmSync(path.join(ROOT, imagePath(record)), { force: true });
      setImage(record, '', 0);
    },
    async pinterest(record, data) {
      await saveImage(record, await pinImage(data.url));
    },
    reset(record) {
      clearRules(numberOf(record));
      db.setJbInstance(record.key, { prefix: '', botName: '', footerTeks: '', stickerPack: '', stickerAuthor: '' });
    },
    pulihkan: (record, data) => restoreBackup(record, data.data),
    async sewa(record, data) {
      const socket = online(record);
      const days = Number(data.hari);
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new WebError('Masa sewa harus 1 sampai 365 hari.');
      const { sewa } = readRules(numberOf(record));
      let jid = String(data.grup || '');
      if (data.link) {
        const code = String(data.link).match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{10,40})/)?.[1];
        if (!code) throw new WebError('Link grup tidak valid. Contoh: https://chat.whatsapp.com/xxxx');
        try {
          jid = await socket.groupAcceptInvite(code);
        } catch {
          throw new WebError('Bot gagal masuk grup. Link mungkin sudah tidak berlaku.', 502);
        }
        groups.forget(record.key);
      }
      const known = await groups.fetchGroups(record);
      if (!Object.hasOwn(known, String(jid))) throw new WebError(data.link ? 'Bot menunggu persetujuan admin grup. Coba lagi setelah disetujui.' : 'Grup tidak ditemukan di bot ini.', 404);
      const nama = String(known[jid].subject || 'Grup').slice(0, 100);
      if (record.utama) return mainSections.sewa(jid, nama, days, now());
      const start = Math.max(now(), sewa[jid]?.sampai || 0);
      saveRules(numberOf(record), { sewa: { ...sewa, [jid]: { nama, sampai: start + days * DAY_MS } } });
    },
    'sewa-hapus'(record, data) {
      if (record.utama) return mainSections['sewa-hapus'](String(data.grup));
      const sewa = { ...readRules(numberOf(record)).sewa };
      delete sewa[String(data.grup)];
      saveRules(numberOf(record), { sewa });
    },
    async siaran(record, data, number) {
      const socket = online(record);
      const id = numberOf(record);
      const message = text(data.teks, 1000);
      const file = data.media ? media.get(number) : null;
      if (data.media && !file) throw new WebError('Media sudah kedaluwarsa. Pilih lagi.');
      if (!message && !file) throw new WebError('Isi teks atau pilih media.');
      const known = await groups.fetchGroups(record);
      const targets = [...new Set((Array.isArray(data.grup) ? data.grup : []).map(String))].filter((jid) => Object.hasOwn(known, jid));
      if (!targets.length || targets.length > MAX_TARGETS) throw new WebError(`Pilih 1 sampai ${MAX_TARGETS} grup.`);
      if (running.has(id)) throw new WebError('Siaran sebelumnya masih dikirim.');
      const history = inBot(id, () => db.getSetting('panel.siaran')) || [];
      if (history.filter((item) => now() - item.at < DAY_MS).length >= 5) throw new WebError('Paling banyak 5 siaran per hari, supaya nomor tidak diblokir WhatsApp.', 429);
      const entry = { at: now(), teks: message.slice(0, 80), total: targets.length, ok: 0, gagal: 0, selesai: false };
      const store = () => inBot(id, () => db.setSetting('panel.siaran', [{ ...entry }, ...history].slice(0, 20)));
      store();
      media.delete(number);
      running.add(id);
      const content = !file ? { text: message } : file.jenis === 'video' ? { video: file.buffer, caption: message } : { image: file.buffer, caption: message };
      void (async () => {
        for (const jid of targets) {
          try {
            await socket.sendMessage(jid, content, { groupStatus: true });
            entry.ok += 1;
          } catch {
            entry.gagal += 1;
          }
          store();
          if (jid !== targets.at(-1)) await pause(config.jadibot.web.jedaSiaran + Math.random() * 1500);
        }
      })().finally(() => {
        running.delete(id);
        entry.selesai = true;
        store();
      });
    },
    async reaksi(record, data) {
      const socket = online(record);
      const [, code, messageId] = String(data.link || '').match(/whatsapp\.com\/channel\/([A-Za-z0-9]+)\/(\d+)/) || [];
      if (!code) throw new WebError('Salin link pesannya dari saluran. Contoh: https://whatsapp.com/channel/xxxx/123');
      const emoji = String(data.emoji || '').trim();
      if (!/^\p{Extended_Pictographic}[\p{Emoji_Modifier}\u200d\ufe0f\p{Extended_Pictographic}]{0,10}$/u.test(emoji)) throw new WebError('Isi satu emoji.');
      try {
        const channel = await socket.newsletterMetadata('invite', code);
        await socket.newsletterReactMessage(channel.id, messageId, emoji);
      } catch {
        throw new WebError('Reaksi ditolak WhatsApp. Periksa link dan pastikan saluran mengizinkan emoji itu.', 502);
      }
    },
    'sakelar-utama'(record, data) {
      if (!record.utama) throw new WebError('Setelan ini hanya untuk bot utama.', 404);
      setMainSwitch(String(data.kunci), data.nyala === true);
    },
    'log-bersih': (record) => { saveRules(numberOf(record), { logSejak: now() }); }
  };

  async function save(number, bagian, { nomor, ...data }) {
    const record = ownBot(number, nomor);
    if (!Object.hasOwn(sections, bagian)) throw new WebError('Bagian tidak dikenal.', 404);
    if (record.utama && ONLY_JADIBOT.has(bagian)) throw new WebError('Bagian ini tidak berlaku untuk bot utama.');
    await sections[bagian](record, data, number);
    flushDatabase();
    return read(number, nomor);
  }

  // ---------- Gambar menu ----------
  async function saveImage(record, buffer) {
    if (!sniffProof(buffer)) throw new WebError('Kirim gambar JPG, PNG, atau WEBP.');
    const file = imagePath(record);
    const image = await shrinkImage(buffer);
    fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(ROOT, file), image, { mode: 0o600 });
    setImage(record, file, now());
  }
  async function uploadImage(number, nomor, buffer) {
    await saveImage(ownBot(number, nomor), buffer);
    return read(number, nomor);
  }
  function image(number, nomor) {
    const record = ownBot(number, nomor);
    const file = record.menuImage ? path.join(ROOT, imagePath(record)) : '';
    if (!file || !fs.existsSync(file)) throw new WebError('Gambar belum ada.', 404);
    const buffer = fs.readFileSync(file);
    return { image: buffer, type: sniffProof(buffer) };
  }
  async function pinSearch(query) {
    const word = text(query, 60);
    if (!word) throw new WebError('Tulis kata pencarian.');
    const res = await fetcher(`https://api.siputzx.my.id/api/s/pinterest?query=${encodeURIComponent(word)}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    if (!Array.isArray(body?.data)) throw new WebError('Pencarian Pinterest sedang gangguan. Coba lagi nanti.', 502);
    return body.data.map((item) => String(item?.image_url || '')).filter((url) => url.startsWith(PIN_HOST)).slice(0, 18);
  }
  async function pinImage(url) {
    const address = String(url || '');
    if (!address.startsWith(PIN_HOST) || address.length > 300) throw new WebError('Alamat gambar tidak dikenal.');
    const res = await fetcher(address, { redirect: 'error', signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const buffer = res?.ok ? Buffer.from(await res.arrayBuffer()) : null;
    if (!buffer || buffer.length > 10 * 1024 * 1024 || !sniffProof(buffer)) throw new WebError('Gambar gagal diambil.', 502);
    return buffer;
  }

  // ---------- Media siaran ----------
  function holdMedia(number, buffer) {
    const isVideo = buffer.toString('latin1', 4, 8) === 'ftyp';
    if (!isVideo && !sniffProof(buffer)) throw new WebError('Kirim gambar JPG, PNG, WEBP, atau video MP4.');
    if (!isVideo && buffer.length > 5 * 1024 * 1024) throw new WebError('Gambar paling besar 5 MB.');
    for (const [key, item] of media) if (item.at < now() - MEDIA_TTL_MS) media.delete(key);
    if (media.size >= 10 && !media.has(number)) throw new WebError('Server sedang sibuk. Coba lagi sebentar.', 503);
    media.set(number, { buffer, jenis: isVideo ? 'video' : 'gambar', at: now() });
    return { media: true };
  }

  // ---------- Cadangan ----------
  function backup(number, nomor) {
    const record = ownBot(number, nomor);
    if (record.utama) throw new WebError('Cadangan bot utama dikirim lewat perintah !backup.');
    const id = numberOf(record);
    const { mode, antiCall, autoRead, autoBio, gayaMenu, mati, larang, pesan, sholat } = readRules(id);
    return {
      jenis: 'akszynstore-bot',
      versi: BACKUP_VERSION,
      nomor: id,
      dibuat: new Date(now()).toISOString(),
      identitas: { nama: record.botName || '', footer: record.footerTeks || '', pack: record.stickerPack || '', pembuat: record.stickerAuthor || '' },
      aturan: { mode, antiCall, autoRead, autoBio, gayaMenu, prefix: record.prefix || config.jadibot.prefix },
      perintah: { mati },
      larang,
      pesan,
      sholat,
      grup: inBot(id, () => Object.fromEntries(Object.keys(db.listGroups()).filter((jid) => jid.endsWith('@g.us')).map((jid) => [jid, readGroup(jid)])))
    };
  }
  function restoreBackup(record, data) {
    if (!isMap(data) || data.jenis !== 'akszynstore-bot' || data.versi !== BACKUP_VERSION) throw new WebError('Berkas ini bukan cadangan bot yang sah.');
    const id = numberOf(record);
    const groupsIn = Object.entries(isMap(data.grup) ? data.grup : {}).filter(([jid, item]) => /^[\d-]{5,40}@g\.us$/.test(jid) && isMap(item)).slice(0, 300);
    const before = structuredClone({ record, rules: inBot(id, () => db.getSetting('panel.aturan')), grup: inBot(id, () => groupsIn.map(([jid]) => [jid, db.getGroup(jid)])) });
    try {
      // Lewat pemeriksaan yang sama dengan formulir, jadi isi yang aneh ditolak.
      for (const part of ['identitas', 'aturan', 'perintah', 'pesan']) if (isMap(data[part])) sections[part](record, data[part]);
      if (isMap(data.sholat)) sections.sholat(record, data.sholat);
      for (const target of Array.isArray(data.larang) ? data.larang.slice(0, 500) : []) sections.larang(record, { target });
      inBot(id, () => {
        for (const [jid, item] of groupsIn) {
          for (const [fitur, on] of Object.entries(isMap(item.aktif) ? item.aktif : {})) setToggle(jid, fitur, on === true);
          saveSection(jid, 'pesan', item);
          saveSection(jid, 'jeda', item);
          if (item.batasHf !== undefined) saveSection(jid, 'audio', { batas: item.batasHf });
          if (item.temaJuara) saveSection(jid, 'tema', { tema: item.temaJuara });
          saveSection(jid, 'kata', { kata: (Array.isArray(item.kata) ? item.kata : []).join('\n') });
          for (const reply of (Array.isArray(item.balasan) ? item.balasan : []).slice(0, 30)) saveSection(jid, 'balasan', { kata: reply?.kata, jawaban: reply?.jawaban });
          if (Array.isArray(item.saring)) saveSection(jid, 'saring', { saring: item.saring.join('\n') });
          if (Array.isArray(item.link)) saveSection(jid, 'link', { link: item.link.join('\n') });
          if (item.maksPeringatan !== undefined) saveSection(jid, 'peringatan', item);
          if (Array.isArray(item.kodeNegara)) saveSection(jid, 'negara', { kodeNegara: item.kodeNegara.join(' ') });
          if (isMap(item.jadwal)) saveSection(jid, 'jadwal', item.jadwal);
        }
      });
    } catch (error) {
      db.setJbInstance(record.key, { botName: '', footerTeks: '', stickerPack: '', stickerAuthor: '', prefix: '', ...before.record });
      inBot(id, () => {
        db.setSetting('panel.aturan', before.rules);
        for (const [jid, saved] of before.grup) {
          db.deleteGroup(jid);
          if (saved) db.setGroup(jid, saved);
        }
      });
      throw error instanceof WebError ? new WebError(`Cadangan ditolak, tidak ada yang berubah. ${error.message}`) : error;
    }
  }

  // ---------- Log ----------
  function logs(number, nomor) {
    const record = ownBot(number, nomor);
    if (record.utama) return [];
    const id = numberOf(record);
    const file = path.join(manager.logsRoot, `${id.replace(/\D/g, '')}.log`);
    if (!fs.existsSync(file)) return [];
    const size = fs.statSync(file).size;
    const length = Math.min(size, 64 * 1024);
    const buffer = Buffer.alloc(length);
    const handle = fs.openSync(file, 'r');
    fs.readSync(handle, buffer, 0, length, size - length);
    fs.closeSync(handle);
    const since = Number(readRules(id).logSejak || 0);
    return buffer.toString('utf8').split('\n').map((line) => {
      try {
        // Rincian teknis sengaja tidak dikirim karena bisa memuat data sesi.
        const { at, level, message } = JSON.parse(line);
        return { at: Date.parse(at), level, pesan: String(message).slice(0, 200) };
      } catch {
        return null;
      }
    }).filter((item) => item && item.at > since).slice(-80).reverse();
  }

  // ---------- Kendali ----------
  const check = (result) => {
    if (!result.ok) throw new WebError(result.error);
  };
  const control = {
    restart: async (record) => check(await manager.restartInstance(record.key)),
    putuskan: async (record) => check(await manager.unlinkInstance(record.key)),
    async 'hapus-bot'(record) {
      if (Number(record.expiresAt || 0) > now()) throw new WebError('Masa aktif bot ini masih berjalan, jadi belum bisa dihapus.');
      if (db.listJbOrders().some((item) => item.number === numberOf(record) && item.status === 'PENDING' && (item.proofPath || item.method === 'auto'))) throw new WebError('Masih ada pembayaran yang menunggu untuk bot ini.');
      await manager.unlinkInstance(record.key);
      clearRules(numberOf(record));
      db.removeJbInstance(record.key);
      flushDatabase();
    }
  };

  /** Kirim pesan teks lewat API. */
  async function send(number, { bot, tujuan, teks }) {
    const record = ownBot(number, bot);
    const socket = online(record);
    const message = text(teks, 2000);
    if (!message) throw new WebError('Teks wajib diisi.');
    let jid = String(tujuan || '');
    if (jid.endsWith('@g.us')) {
      if (!Object.hasOwn(await groups.fetchGroups(record), jid)) throw new WebError('Grup tidak ditemukan di bot ini.', 404);
    } else {
      const digits = isValidJbNumber(jid) || jid.replace(/\D/g, '');
      if (!/^\d{8,15}$/.test(digits)) throw new WebError('Nomor tujuan tidak valid.');
      jid = `${digits}@s.whatsapp.net`;
    }
    const sent = await socket.sendMessage(jid, { text: message });
    return { terkirim: true, id: sent?.key?.id || null };
  }

  return { read, save, uploadImage, image, pinSearch, pinImage, holdMedia, backup, logs, control, send };
}
