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
  if (!a || !b) return false;
  if (a === b) return true;
  const da = digitsOf(a);
  const db_ = digitsOf(b);
  return Boolean(da && db_ && da === db_);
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
  return isGroupAdmin(participants, botIds);
}

// ---------- Warning ----------
export function addWarn(jid, userJid, reason = '') {
  const settings = getGroupSettings(jid);
  const key = userPart(userJid) || String(userJid);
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
  const key = userPart(userJid) || String(userJid);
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
  const key = userPart(userJid) || String(userJid);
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
  const key = `${jid}:${userPart(userId)}`;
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

export function clearGroupCache() {
  slowmodeLast.clear();
}
