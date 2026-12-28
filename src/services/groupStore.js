/**
 * Penyimpanan dan logika fitur grup (akszyn).
 * Semua setelan grup disimpan di database JSON lewat db.js.
 */
import config from '../../config.js';
import db from '../db.js';

export const DEFAULT_TOXIC_WORDS = [
  'anjing',
  'anjir',
  'bangsat',
  'babi',
  'goblok',
  'tolol',
  'kontol',
  'memek',
  'ngentot',
  'jancok',
  'fuck',
  'shit'
];

const DEFAULT_WELCOME = 'Halo {name}, selamat datang di *{group}*! 👋';
const DEFAULT_GOODBYE = 'Selamat tinggal {name}, sampai jumpa lagi! 👋';

export function defaultGroupSettings() {
  return {
    antilink: false,
    antitoxic: false,
    antisticker: false,
    antidocument: false,
    antimedia: false,
    slowmode: { enabled: false, delay: 30, mode: 'all' },
    welcome: { enabled: false, text: DEFAULT_WELCOME },
    goodbye: { enabled: false, text: DEFAULT_GOODBYE },
    rules: '',
    toxicWords: [...DEFAULT_TOXIC_WORDS],
    warns: {},
    maxWarn: config.group?.maxWarn ?? 3,
    afk: {}
  };
}

export function getGroupSettings(jid) {
  const defaults = defaultGroupSettings();
  const saved = db.getGroup(jid) || {};
  return {
    ...defaults,
    ...saved,
    slowmode: { ...defaults.slowmode, ...(saved.slowmode || {}) },
    welcome: { ...defaults.welcome, ...(saved.welcome || {}) },
    goodbye: { ...defaults.goodbye, ...(saved.goodbye || {}) },
    toxicWords: Array.isArray(saved.toxicWords) ? saved.toxicWords : defaults.toxicWords,
    warns: saved.warns && typeof saved.warns === 'object' ? saved.warns : {},
    afk: saved.afk && typeof saved.afk === 'object' ? saved.afk : {}
  };
}

export function updateGroupSettings(jid, patch = {}) {
  const next = typeof patch === 'function' ? patch(getGroupSettings(jid)) : patch;
  return db.setGroup(jid, next);
}

// ---------- Peserta grup ----------
export function userPart(jid = '') {
  return String(jid || '').split('@')[0].split(':')[0];
}

export function digitsOf(jid = '') {
  return userPart(jid).replace(/\D/g, '');
}

/**
 * Normalisasi JID: buang suffix perangkat (:12) dan samakan @c.us ke @s.whatsapp.net.
 * Nomor polos dianggap JID telepon. Grup (@g.us) dan LID (@lid) dipertahankan.
 */
export function normalizeJid(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const [left, domainRaw] = raw.split('@');
  const user = left.split(':')[0];
  if (!user) return '';
  if (!domainRaw) return /^\d+$/.test(user) ? `${user}@s.whatsapp.net` : '';
  const domain = domainRaw.toLowerCase();
  if (domain === 'c.us') return `${user}@s.whatsapp.net`;
  return `${user}@${domain}`;
}

export function isGroupJid(jid = '') {
  return normalizeJid(jid).endsWith('@g.us');
}

export function participantCandidates(participant) {
  if (!participant) return [];
  if (typeof participant === 'string') return [participant];
  return [participant.id, participant.jid, participant.lid, participant.phoneNumber].filter(Boolean);
}

export function participantJid(participant) {
  if (!participant) return '';
  if (typeof participant === 'string') return participant;
  return participant.jid || participant.phoneNumber || participant.id || participant.lid || '';
}

export function isParticipantAdmin(participant) {
  if (!participant || typeof participant !== 'object') return false;
  return (
    participant.admin === 'admin' ||
    participant.admin === 'superadmin' ||
    participant.isAdmin === true ||
    participant.isSuperAdmin === true
  );
}

export function sameUser(a, b) {
  const na = normalizeJid(a);
  const nb = normalizeJid(b);
  if (!na || !nb) return false;
  // JID telepon hanya cocok dengan JID telepon; LID hanya cocok dengan LID.
  // Jangan bandingkan angka saja, karena LID dan nomor telepon bisa salah dianggap sama.
  return na === nb;
}

/**
 * Ubah daftar ID menjadi satu anggota grup yang terdaftar.
 * mentionJid dipakai untuk @mention dan kunci warning/AFK (utamakan nomor telepon),
 * actionJid dipakai untuk groupParticipantsUpdate (utamakan id peserta, bisa LID).
 */
export function resolveMember(participants = [], ids = []) {
  const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
  const participant = findParticipant(participants, list);
  if (!participant) return null;
  const candidates = participantCandidates(participant);
  const mentionJid = participant.jid || participant.phoneNumber || participant.id || participant.lid || candidates[0] || null;
  const actionJid = participant.id || participant.lid || participant.jid || participant.phoneNumber || candidates[0] || null;
  const key = userPart(mentionJid) || userPart(actionJid);
  return {
    participant,
    candidates,
    mentionJid,
    actionJid,
    key,
    isAdmin: isParticipantAdmin(participant)
  };
}

export function sameMember(a, b) {
  if (!a || !b) return false;
  if (a.participant && b.participant) return a.participant === b.participant;
  if (a.actionJid && b.actionJid && sameUser(a.actionJid, b.actionJid)) return true;
  return (a.candidates || []).some((x) => (b.candidates || []).some((y) => sameUser(x, y)));
}

/** Kumpulkan semua ID milik bot (nomor telepon dan LID, termasuk dari creds). */
export function collectBotIds(sock) {
  const ids = [
    sock?.user?.id,
    sock?.user?.lid,
    sock?.authState?.creds?.me?.id,
    sock?.authState?.creds?.me?.lid,
    sock?.creds?.me?.id,
    sock?.creds?.me?.lid
  ].filter(Boolean);
  return [...new Set(ids.map(normalizeJid).filter(Boolean))];
}

export function isBotIdentity(sock, ids = []) {
  const botIds = collectBotIds(sock);
  return (Array.isArray(ids) ? ids : [ids]).filter(Boolean).some((id) => botIds.some((botId) => sameUser(botId, id)));
}

export function findParticipant(participants = [], ids = []) {
  const wanted = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
  for (const participant of participants || []) {
    const candidates = participantCandidates(participant);
    if (candidates.some((candidate) => wanted.some((id) => sameUser(candidate, id)))) {
      return participant;
    }
  }
  return null;
}

export function isGroupAdmin(participants = [], ids = []) {
  const participant = findParticipant(participants, ids);
  return isParticipantAdmin(participant);
}

export function isBotGroupAdmin(participants = [], botIds = []) {
  return botIds.some((id) => {
    const botId = normalizeJid(id);
    if (!botId) return false;
    const member = resolveMember(participants, [botId]);
    return Boolean(member?.isAdmin);
  });
}

// ---------- Warning ----------
function warnKey(userJid) {
  const key = userPart(userJid);
  if (!key) return String(userJid || '');
  // Kunci warning selalu nomor pengguna (bukan digit LID) bila tersedia.
  return key;
}

export function addWarn(jid, userJid, reason = '') {
  const settings = getGroupSettings(jid);
  const key = warnKey(userJid);
  const current = settings.warns[key] || { count: 0, reasons: [] };
  const next = {
    count: current.count + 1,
    reasons: [...(current.reasons || []), String(reason || 'Tanpa alasan').slice(0, 200)].slice(-5),
    at: Date.now()
  };
  const warns = { ...settings.warns, [key]: next };
  updateGroupSettings(jid, { warns });
  return { count: next.count, max: settings.maxWarn, kick: next.count >= settings.maxWarn };
}

export function resetWarn(jid, userJid) {
  const settings = getGroupSettings(jid);
  const key = warnKey(userJid);
  if (!settings.warns[key]) return false;
  const warns = { ...settings.warns };
  delete warns[key];
  updateGroupSettings(jid, { warns });
  return true;
}

export function listWarns(jid) {
  return Object.entries(getGroupSettings(jid).warns || {})
    .map(([user, info]) => ({ user, count: Number(info?.count || 0), reasons: info?.reasons || [] }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);
}

export function warnCount(jid, userJid) {
  const settings = getGroupSettings(jid);
  const key = warnKey(userJid);
  return Number(settings.warns[key]?.count || 0);
}

// ---------- Filter ----------
export function containsLink(text = '') {
  const value = String(text || '');
  return /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/|t\.me\/|[a-z0-9-]+\.(com|net|org|id|me|xyz|link|site|online|shop|store)(\/|\b))/i.test(
    value
  );
}

export function containsToxic(text = '', words = DEFAULT_TOXIC_WORDS) {
  const value = String(text || '').toLowerCase();
  return words.some((word) => {
    const clean = String(word || '').trim().toLowerCase();
    if (!clean) return false;
    return new RegExp(`(^|[^a-z0-9])${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(value);
  });
}

// ---------- Slowmode (state di memori) ----------
const slowmodeLast = new Map();

export function checkSlowmode({ jid, userId, isCommand = false, isAdmin = false }) {
  if (isAdmin) return null;
  const settings = getGroupSettings(jid);
  const sm = settings.slowmode;
  if (!sm?.enabled) return null;
  const mode = sm.mode === 'onlycommand' ? 'onlycommand' : 'all';
  if (mode === 'onlycommand' && !isCommand) return null;

  const delay = Math.max(1, Number(sm.delay) || 30);
  const key = `${jid}:${normalizeJid(userId) || userPart(userId)}`;
  const now = Date.now();
  const last = slowmodeLast.get(key) || 0;
  const elapsed = (now - last) / 1000;
  if (last && elapsed < delay) {
    return { remaining: Math.ceil(delay - elapsed), mode };
  }
  slowmodeLast.set(key, now);
  if (slowmodeLast.size > 5000) {
    for (const [entryKey, at] of slowmodeLast.entries()) {
      if (now - at > 10 * 60 * 1000) slowmodeLast.delete(entryKey);
    }
  }
  return null;
}

// ---------- AFK ----------
export function setAfk(jid, userJid, reason = '') {
  const settings = getGroupSettings(jid);
  const key = digitsOf(userJid) || userPart(userJid);
  const afk = {
    ...settings.afk,
    [key]: { reason: String(reason || 'Tidak ada alasan').slice(0, 150), at: Date.now() }
  };
  updateGroupSettings(jid, { afk });
}

export function getAfk(jid, userJid) {
  const settings = getGroupSettings(jid);
  const key = digitsOf(userJid) || userPart(userJid);
  return settings.afk?.[key] || null;
}

export function clearAfk(jid, userJid) {
  const settings = getGroupSettings(jid);
  const key = digitsOf(userJid) || userPart(userJid);
  if (!settings.afk?.[key]) return null;
  const afk = { ...settings.afk };
  const previous = afk[key];
  delete afk[key];
  updateGroupSettings(jid, { afk });
  return previous;
}

export function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Prefix perintah grup. Perintah grup menerima salah satu prefix ini,
 * ditambah prefix bot (config.bot.prefix) dan '/'.
 */
export const GROUP_PREFIXES = ['.', '*', '?', '!', '$', '#'];

export function groupCommandPrefixes(prefix = config.bot.prefix || '!') {
  return [...new Set([prefix || '!', '/', ...GROUP_PREFIXES].filter(Boolean))].sort(
    (a, b) => b.length - a.length
  );
}

export function hasGroupCommandPrefix(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return false;
  return groupCommandPrefixes().some((prefix) => raw.startsWith(prefix));
}

/**
 * Uraikan perintah grup memakai prefix bot, '/', atau prefix grup . * ? ! $ #.
 * Mengembalikan { cmd, rest, args } atau null bila teks bukan perintah.
 */
export function parseGroupCommand(text, prefix = config.bot.prefix || '!') {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const alternatives = groupCommandPrefixes(prefix).map(escapeRegex).join('|');
  const pattern = new RegExp(`^(?:${alternatives})([a-z0-9]+)(?:\\s+([\\s\\S]*))?$`, 'i');
  const match = raw.match(pattern);
  if (!match) return null;
  const rest = (match[2] || '').trim();
  return {
    cmd: match[1].toLowerCase(),
    rest,
    args: rest ? rest.split(/\s+/).filter(Boolean) : []
  };
}

export function clearGroupCache() {
  slowmodeLast.clear();
}
