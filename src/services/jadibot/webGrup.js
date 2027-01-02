/** Pengaturan grup jadibot dari web. Setelannya sama dengan yang diubah lewat perintah di grup. */
import { collectBotIds, getGroupSettings, isBotGroupAdmin, updateGroupSettings } from '../groupStore.js';
import { MAX_FILTER_WORDS, MAX_WHITELIST_DOMAINS, clearGroupSchedule, normalizeClock, normalizeDomain, rescheduleGroupSchedule } from '../groupSecurity.js';
import { BATAS_RENTANG } from '../audioTajam.js';
import { TEMA, TEMA_BAWAAN } from '../kartuJuara.js';
import { soundHistory } from '../penjagaAudio.js';
import { getExtra, updateExtra } from '../penjagaGrup.js';
import { runInScope } from '../scope.js';
import { instanceScopeFor } from './instancePipeline.js';
import { WebError } from './webError.js';

const CACHE_MS = 60_000;
const MAX_WORDS = 1000;
const PLAIN = ['antilink', 'antitoxic', 'antisticker', 'antidocument', 'antimedia', 'antidelete', 'antiedit', 'antivirtex'];
const EXTRA = ['antispam', 'antijudol', 'antitagsw', 'antiaudiohf', 'antifake', 'antikudeta', 'autosticker', 'notifgrup', 'votekick'];
/** Nama di web -> nama setelan grup yang punya daftar sendiri. */
const LISTED = { filterkata: 'filterKata', whitelistlink: 'whitelistLink' };
const NESTED = ['welcome', 'goodbye', 'captcha', 'antiraid', 'slowmode'];

const text = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);

export function readGroup(jid) {
  const settings = getGroupSettings(jid);
  const extra = getExtra(jid);
  const aktif = {};
  for (const key of PLAIN) aktif[key] = Boolean(settings[key]);
  for (const key of NESTED) aktif[key] = Boolean(settings[key].enabled);
  for (const key of EXTRA) aktif[key] = Boolean(extra[key]);
  for (const [key, name] of Object.entries(LISTED)) aktif[key] = Boolean(settings[name].enabled);
  return {
    aktif,
    sambutan: settings.welcome.text,
    perpisahan: settings.goodbye.text,
    aturan: settings.rules,
    jeda: Number(settings.slowmode.delay) || 30,
    kata: settings.toxicWords,
    saring: settings.filterKata.words,
    link: settings.whitelistLink.domains,
    maksPeringatan: Number(settings.maxWarn) || 3,
    kodeNegara: extra.antifakeAllow,
    balasan: Object.entries(extra.autoreply).map(([kata, jawaban]) => ({ kata, jawaban })),
    batasHf: extra.batasHf,
    temaJuara: extra.temaJuara || TEMA_BAWAAN,
    jadwal: { aktif: Boolean(settings.gcSchedule.enabled), buka: settings.gcSchedule.openAt, tutup: settings.gcSchedule.closeAt }
  };
}

export function setToggle(jid, fitur, on) {
  if (PLAIN.includes(fitur)) updateGroupSettings(jid, { [fitur]: on });
  else if (NESTED.includes(fitur)) updateGroupSettings(jid, { [fitur]: { ...getGroupSettings(jid)[fitur], enabled: on } });
  else if (EXTRA.includes(fitur)) updateExtra(jid, { [fitur]: on });
  else if (Object.hasOwn(LISTED, fitur)) updateGroupSettings(jid, { [LISTED[fitur]]: { ...getGroupSettings(jid)[LISTED[fitur]], enabled: on } });
  else throw new WebError('Fitur grup tidak dikenal.');
}

export function saveSection(jid, bagian, data) {
  const settings = getGroupSettings(jid);
  if (bagian === 'pesan') {
    const sambutan = text(data.sambutan, 1000);
    const perpisahan = text(data.perpisahan, 1000);
    if (!sambutan || !perpisahan) throw new WebError('Teks sambutan dan perpisahan tidak boleh kosong.');
    updateGroupSettings(jid, { welcome: { ...settings.welcome, text: sambutan }, goodbye: { ...settings.goodbye, text: perpisahan }, rules: text(data.aturan, 2000) });
  } else if (bagian === 'kata') {
    const words = [...new Set(text(data.kata, 40_000).toLowerCase().split(/[\n,]+/).map((word) => word.trim()).filter(Boolean))];
    if (words.length > MAX_WORDS || words.some((word) => word.length > 30)) throw new WebError(`Paling banyak ${MAX_WORDS} kata, masing-masing 30 huruf.`);
    updateGroupSettings(jid, { toxicWords: words });
  } else if (bagian === 'saring') {
    const words = [...new Set(text(data.saring, 10_000).toLowerCase().split(/[\n,]+/).map((word) => word.trim()).filter(Boolean))];
    if (words.length > MAX_FILTER_WORDS || words.some((word) => word.length > 30)) throw new WebError(`Paling banyak ${MAX_FILTER_WORDS} kata, masing-masing 30 huruf.`);
    updateGroupSettings(jid, { filterKata: { ...settings.filterKata, words } });
  } else if (bagian === 'link') {
    const wanted = text(data.link, 10_000).split(/[\s,]+/).filter(Boolean);
    const wrong = wanted.find((item) => !normalizeDomain(item));
    if (wrong) throw new WebError(`"${wrong.slice(0, 40)}" bukan alamat situs. Contoh: youtube.com`);
    const domains = [...new Set(wanted.map(normalizeDomain))];
    if (domains.length > MAX_WHITELIST_DOMAINS) throw new WebError(`Paling banyak ${MAX_WHITELIST_DOMAINS} situs.`);
    updateGroupSettings(jid, { whitelistLink: { ...settings.whitelistLink, domains } });
  } else if (bagian === 'peringatan') {
    const value = Number(data.maksPeringatan);
    if (!Number.isInteger(value) || value < 1 || value > 20) throw new WebError('Batas peringatan harus 1 sampai 20.');
    updateGroupSettings(jid, { maxWarn: value });
  } else if (bagian === 'negara') {
    const codes = [...new Set(text(data.kodeNegara, 300).split(/[\s,]+/).map((code) => code.replace(/\D/g, '')).filter((code) => /^[1-9]\d{0,2}$/.test(code)))];
    if (!codes.length) throw new WebError('Isi minimal satu kode negara. Contoh: 62');
    updateExtra(jid, { antifakeAllow: codes });
  } else if (bagian === 'jeda') {
    const delay = Number(data.jeda);
    if (!Number.isInteger(delay) || delay < 1 || delay > 3600) throw new WebError('Jeda harus 1 sampai 3600 detik.');
    updateGroupSettings(jid, { slowmode: { ...settings.slowmode, delay } });
  } else if (bagian === 'audio') {
    const batas = Number(data.batas);
    if (!Number.isFinite(batas) || batas < BATAS_RENTANG[0] || batas > BATAS_RENTANG[1]) throw new WebError(`Batas harus ${BATAS_RENTANG[0]} sampai ${BATAS_RENTANG[1]} dB.`);
    updateExtra(jid, { batasHf: batas });
  } else if (bagian === 'tema') {
    if (!Object.hasOwn(TEMA, data.tema)) throw new WebError('Tema tidak dikenal.');
    updateExtra(jid, { temaJuara: data.tema });
  } else if (bagian === 'jadwal') {
    const openAt = normalizeClock(data.buka);
    const closeAt = normalizeClock(data.tutup);
    if (data.aktif === true && !openAt && !closeAt) throw new WebError('Isi jam buka atau jam tutup.');
    if (openAt && openAt === closeAt) throw new WebError('Jam buka dan jam tutup tidak boleh sama.');
    updateGroupSettings(jid, { gcSchedule: { enabled: data.aktif === true, openAt, closeAt } });
    if (data.aktif === true) rescheduleGroupSchedule(jid);
    else clearGroupSchedule(jid);
  } else if (bagian === 'balasan') {
    const replies = { ...getExtra(jid).autoreply };
    const key = text(data.kata, 60).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (data.hapus === true) delete replies[text(data.kata, 60)];
    else {
      const answer = text(data.jawaban, 1000);
      if (!key || !answer) throw new WebError('Isi kata pemicu dan balasannya.');
      if (!Object.hasOwn(replies, key) && Object.keys(replies).length >= 30) throw new WebError('Paling banyak 30 balasan otomatis per grup.');
      replies[key] = answer;
    }
    updateExtra(jid, { autoreply: replies });
  } else throw new WebError('Bagian tidak dikenal.');
}

export function createGroupWeb({ ownBot, instanceOf }) {
  const cache = new Map(); // nomor bot -> { at, groups }

  async function fetchGroups(record) {
    const inst = instanceOf(record);
    if (!inst?.ready) throw new WebError('Bot harus menyala untuk mengatur grup.');
    const saved = cache.get(record.key);
    if (saved && Date.now() - saved.at < CACHE_MS) return saved.groups;
    let groups;
    try {
      groups = await inst.socket.groupFetchAllParticipating();
    } catch {
      throw new WebError('Daftar grup gagal dimuat. Coba lagi sebentar.', 502);
    }
    if (cache.size > 200) cache.clear();
    cache.set(record.key, { at: Date.now(), groups: groups || {} });
    return groups || {};
  }

  const inScope = (record, fn) => runInScope(record.utama ? null : instanceScopeFor(record, instanceOf(record)?.socket), fn);

  async function target(number, { nomor, grup }) {
    const record = ownBot(number, nomor);
    const groups = await fetchGroups(record);
    if (!Object.hasOwn(groups, String(grup))) throw new WebError('Grup tidak ditemukan di bot ini.', 404);
    return { record, jid: String(grup) };
  }

  async function list(number, nomor) {
    const record = ownBot(number, nomor);
    const groups = await fetchGroups(record);
    const ids = collectBotIds(instanceOf(record)?.socket);
    return Object.entries(groups)
      .map(([id, meta]) => ({ id, nama: String(meta.subject || 'Grup tanpa nama'), anggota: meta.participants?.length || 0, admin: isBotGroupAdmin(meta.participants || [], ids) }))
      .sort((a, b) => Number(b.admin) - Number(a.admin) || a.nama.localeCompare(b.nama, 'id'));
  }

  async function detail(number, query) {
    const { record, jid } = await target(number, query);
    return inScope(record, () => readGroup(jid));
  }

  async function toggle(number, { fitur, nyala, ...query }) {
    const { record, jid } = await target(number, query);
    return inScope(record, () => {
      setToggle(jid, fitur, nyala === true);
      return readGroup(jid);
    });
  }

  async function save(number, { bagian, isi, ...query }) {
    const { record, jid } = await target(number, query);
    return inScope(record, () => {
      saveSection(jid, bagian, isi && typeof isi === 'object' ? isi : {});
      return readGroup(jid);
    });
  }

  /** Buka atau tutup grup saat itu juga. */
  async function gate(number, { buka, ...query }) {
    const { record, jid } = await target(number, query);
    try {
      await instanceOf(record).socket.groupSettingUpdate(jid, buka === true ? 'not_announcement' : 'announcement');
    } catch {
      throw new WebError('Gagal mengubah grup. Pastikan bot sudah jadi admin.', 502);
    }
    return inScope(record, () => readGroup(jid));
  }

  /** Riwayat Anti Audio HF semua grup milik satu bot. */
  const sounds = (number, nomor) => {
    const record = ownBot(number, nomor);
    return inScope(record, () => soundHistory());
  };

  return { sounds, list, detail, toggle, save, gate, fetchGroups, forget: (key) => cache.delete(key) };
}
