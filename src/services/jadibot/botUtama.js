/**
 * Bot utama di web owner. Datanya bukan jadibot: tidak punya paket atau masa aktif, dan
 * setelannya sama dengan yang dipakai perintah owner di chat.
 */
import { baseConfig } from '../../../config.js';
import db from '../../db.js';
import { banUser, getAccess, unbanUser, updateAccess } from '../aksesBot.js';
import { getAntiCall, getAutoBio, getAutoRead, getAutoReadStatus, getAutoTyping, getBotMode, setAntiCall, setAutoBio, setAutoRead, setAutoReadStatus, setAutoTyping, setBotMode } from '../botSettings.js';
import { requestedCommand } from '../maintenanceFitur.js';
import { isSewaModeEnabled, setSewaMode } from '../rental.js';
import { MAIN_BOT, runInScope } from '../scope.js';
import { ALWAYS_ON, botMessage, readRules } from './aturanBot.js';
import { WebError } from './webError.js';

export const MENU_IMAGE = 'menu.gambar';
const DAY_MS = 86_400_000;
const isOwnerNumber = (number) => Boolean(number) && baseConfig.owner.numbers.includes(number);
const inMain = (fn) => runInScope(null, fn);

/** Catatan semu supaya halaman pengaturan jadibot bisa dipakai untuk bot utama. */
export function mainRecord() {
  const image = inMain(() => db.getSetting(MENU_IMAGE));
  return { key: MAIN_BOT, number: MAIN_BOT, utama: true, botName: baseConfig.bot.name, prefix: baseConfig.bot.prefix, menuImage: image?.file || '', menuImageAt: Number(image?.at || 0) };
}
export const mainPhone = (sock) => String(sock?.user?.id || '').split(/[:@]/)[0].replace(/\D/g, '');

/** Bot utama hanya milik owner; admin biasa tidak mendapatkannya. */
export const ownsMain = (number, value, sock) => isOwnerNumber(number) && (value === MAIN_BOT || (Boolean(mainPhone(sock)) && String(value) === mainPhone(sock)));
export const showsMain = isOwnerNumber;

export const readMainRules = () => inMain(() => {
  const { only, banned } = getAccess();
  const mode = getBotMode() === 'Pribadi' ? 'owner' : only || 'semua';
  const sewa = Object.fromEntries(db.listRentals().filter((item) => String(item.key || item.groupJid).endsWith('@g.us') && !item.leftAt).map((item) => [item.key || item.groupJid, { nama: item.name || item.key || item.groupJid, sampai: Number(item.expiresAt || 0) }]));
  return { mode, antiCall: getAntiCall(), autoRead: getAutoRead(), autoBio: getAutoBio().enabled, larang: Object.keys(banned), sewa };
});

/** Bagian yang penyimpanannya berbeda dari jadibot. Sisanya memakai kode yang sama. */
export const mainSections = {
  aturan(data) {
    setBotMode(data.mode === 'owner' ? 'Pribadi' : 'Publik');
    updateAccess({ only: ['grup', 'pribadi'].includes(data.mode) ? data.mode : '' });
    setAntiCall(data.antiCall === true);
    setAutoRead(data.autoRead === true);
    setAutoBio({ enabled: data.autoBio === true, text: getAutoBio().text || `${baseConfig.bot.name} siap membantu` });
  },
  larang(target, hapus) {
    if (isOwnerNumber(target)) throw new WebError('Nomor owner tidak bisa dilarang.');
    if (hapus) unbanUser([target]);
    else banUser([`${target}@s.whatsapp.net`], 'Dilarang dari web');
  },
  sewa(jid, nama, days, now) {
    const start = Math.max(now, Number(db.getRental(jid)?.expiresAt || 0));
    db.setRental(jid, { groupJid: jid, name: nama, expiresAt: start + days * DAY_MS, remindedAt: 0, expiredNotified: false, leftAt: 0 });
  },
  'sewa-hapus': (jid) => db.removeRental(jid)
};
/** Sakelar yang hanya ada di bot utama. Kuncinya sama dengan nama perintahnya di chat. */
const ANTI_KIDNAP = 'bot.anticulik';
const SWITCHES = {
  autotyping: [getAutoTyping, setAutoTyping],
  autoreadsw: [getAutoReadStatus, setAutoReadStatus],
  anticulik: [() => db.getSetting(ANTI_KIDNAP) === true, (on) => db.setSetting(ANTI_KIDNAP, on)],
  sewamode: [isSewaModeEnabled, setSewaMode]
};
export const readMainSwitches = () => inMain(() => Object.fromEntries(Object.entries(SWITCHES).map(([key, [get]]) => [key, Boolean(get())])));
export function setMainSwitch(key, on) {
  if (!Object.hasOwn(SWITCHES, key)) throw new WebError('Setelan tidak dikenal.');
  inMain(() => SWITCHES[key][1](on));
}
export const setMainImage = (file, at) => inMain(() => db.setSetting(MENU_IMAGE, file ? { file, at } : null));

/** Teks bila perintahnya dimatikan owner lewat web, atau ''. Owner tetap bisa memakai semuanya. */
export function mainCommandNotice(ctx, interaction = null) {
  if (ctx.isOwner) return '';
  const rules = readRules(MAIN_BOT);
  if (!rules.mati.length) return '';
  const command = requestedCommand(ctx, interaction);
  return command && rules.mati.includes(command) && !ALWAYS_ON.has(command) ? botMessage(rules, 'mati', { botname: baseConfig.bot.name, user: ctx.message?.pushName || 'Kak' }) : '';
}
