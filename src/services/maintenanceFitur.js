/** Maintenance per fitur dan per menu. Maintenance seluruh bot ada di aksesBot.js. */
import { FEATURE_GROUPS, findMenuGroup } from '../plugins/menu.js';
import { getMigrasiPlugin } from '../migrasi/loader.js';
import { COMMAND_CATALOG } from './commandCatalog.js';
import { PREFIX } from './prefix.js';
import { bareCommand, getAccess, noteWaiting, updateAccess } from './aksesBot.js';

// Nama lain perintah bawaan, supaya fitur tidak bisa dibuka lewat nama lainnya.
const ALIASES = {
  stiker: 'sticker', hitung: 'calc', b64: 'base64', bilang: 'terbilang', convert: 'konversi', qr: 'qrcode', jamdunia: 'worldclock',
  remove: 'kick', tendang: 'kick', addmember: 'add', all: 'tagall', ht: 'hidetag', connect4: 'c4', minesweeper: 'ranjau', snake: 'ular',
  s: 'sticker', sgif: 'sticker', stickergif: 'sticker', stikergif: 'sticker', take: 'swm', colong: 'swm', stickerwm: 'swm', toimage: 'toimg', tomp4: 'tovideo', togif: 'tovideo',
  bratblack: 'brathitam', bratgreen: 'brathijau', bratgif: 'bratvid', bratvideo: 'bratvid', bratremovebg: 'bratrb',
  qcstick: 'qc', memevid: 'smemevid', stickerreply: 'tempelstiker', slock: 'kuncistiker', bratanya: 'bratkarakter', bratwhite: 'bratkertas',
  albumpack: 'tostickerpack', img2sp: 'tostickerpack', pack: 'tostickerpack', caristiker: 'stly', stickersearch: 'stly', telegramsticker: 'fstik',
  splitbill: 'patungan', pengingat: 'ingatkan', remind: 'ingatkan', readqr: 'bacaqr', scanqr: 'bacaqr', readpdf: 'bacapdf', img2pdf: 'topdf', fotopdf: 'topdf', mergepdf: 'gabungpdf', txt2vid: 'aivideo', img2vid: 'gerakfoto', mastermind: 'tebakkode', stickeraudio: 'stikeraudio', audiosticker: 'stikeraudio', start: 'menu', mulai: 'menu', bantuan: 'help'
};
// Awalan ID tombol yang namanya berbeda dari perintahnya.
const BUTTON_COMMANDS = { jb: 'jadibot', catalog: 'katalog', fav: 'favorit' };
const MENU_BUTTONS = { 'menu:grouphelp': 'group', 'menu:gc': 'group', 'menu:ownerhelp': 'owner', 'admin:open': 'admin' };

/** Nama utama sebuah perintah dari nama lain atau aliasnya. */
export const normalizeCommand = (name) => canonical(name);

const canonical = (name) => {
  const cmd = String(name || '').toLowerCase();
  if (/^brat\w+vid$/.test(cmd)) return cmd.slice(0, -3);
  return ALIASES[cmd] || getMigrasiPlugin(cmd)?.config?.name?.toLowerCase() || cmd;
};
const groupOf = (cmd) => FEATURE_GROUPS.find((group) => group.commands.some((entry) => entry.cmd.toLowerCase() === cmd));

/** True bila teks diawali tanda perintah dan nama perintahnya memang ada. */
export function isKnownCommand(text) {
  const word = String(text || '').trim().split(/\s+/)[0];
  return PREFIX.test(word) && Boolean(findMaintenanceTarget([word]));
}

/** Cari sasaran dari kata owner: ['sticker'] atau ['menu', 'sticker']. */
export function findMaintenanceTarget(words) {
  if (words.length === 2 && words[0].toLowerCase() === 'menu') {
    const group = findMenuGroup(words[1]);
    return group && { type: 'menu', key: group.key, label: group.title };
  }
  if (words.length !== 1) return null;
  const word = words[0].toLowerCase().replace(/^[^a-z0-9]+/, '');
  const group = word.startsWith('menu') && word !== 'menu' ? findMenuGroup(word) : null;
  if (group) return { type: 'menu', key: group.key, label: group.title };
  const cmd = canonical(word);
  const exists = groupOf(cmd) || getMigrasiPlugin(cmd) || COMMAND_CATALOG.some((entry) => entry.cmd === cmd);
  return exists ? { type: 'fitur', key: cmd, label: cmd } : null;
}

export function setMaintenance({ type, key }, on) {
  const list = getAccess()[type].filter((item) => item !== key);
  updateAccess({ [type]: on ? [...list, key] : list });
}

/** Perintah dan menu yang dituju sebuah pesan atau tombol. */
function requested(ctx, interaction) {
  if (interaction) {
    const [head, second = '', third = ''] = interaction.id.split(':');
    if (head === 'menu' && second === 'features') return { menu: third };
    if (head === 'menu' && second === 'cmd') return { cmd: canonical(third) };
    const menu = MENU_BUTTONS[`${head}:${second}`];
    if (menu) return { menu };
    return { cmd: canonical(head === 'mg' ? second.split(' ')[0] : BUTTON_COMMANDS[head] || head) };
  }
  // Tanda perintah dibuang dulu; "! sticker" dengan spasi juga perintah.
  const words = String(ctx.text || '').trim().toLowerCase().replace(ctx.isCommand ? /^[^a-z0-9]+/ : '', '').split(/\s+/);
  // Di chat pribadi, satu kata seperti "sticker" atau "jadibot" juga dianggap perintah.
  const name = ctx.isCommand ? words[0] : !ctx.isGroup && words.length === 1 && words[0] ? bareCommand(ctx) || words[0] : bareCommand(ctx);
  if (!name) return {};
  const menu = name === 'menu' && words[1] ? findMenuGroup(words[1]) : name.startsWith('menu') ? findMenuGroup(name) : null;
  return menu ? { menu: menu.key } : { cmd: canonical(name) };
}

/** Nama utama perintah yang dituju sebuah pesan atau tombol, atau ''. */
export const requestedCommand = (ctx, interaction = null) => requested(ctx, interaction).cmd || '';

/** Dipakai proses tanpa perintah: jawaban game yang sedang berjalan dan fitur otomatis grup. */
export function isFeatureClosed(ctx, name) {
  if (ctx.isOwner) return false;
  const { fitur, menu } = getAccess();
  const cmd = canonical(name);
  return fitur.includes(cmd) || menu.includes(groupOf(cmd)?.key);
}

/** Pesan maintenance bila fitur atau menunya sedang ditutup, atau ''. Owner tetap bisa memakai. */
export function maintenanceNotice(ctx, interaction = null) {
  if (ctx.isOwner) return '';
  const { fitur, menu } = getAccess();
  if (!fitur.length && !menu.length) return '';
  const target = requested(ctx, interaction);
  const group = target.menu ? FEATURE_GROUPS.find((item) => item.key === target.menu) : target.cmd && groupOf(target.cmd);
  const closed = (what, key) => {
    noteWaiting(key, ctx.jid);
    return `🛠️ *${what}* sedang maintenance.\nPerbaikan sedang berjalan dan waktu selesainya belum bisa ditentukan.`;
  };
  if (target.cmd && fitur.includes(target.cmd)) return closed(`Fitur ${target.cmd}`, `fitur:${target.cmd}`);
  if (group && menu.includes(group.key)) return closed(group.title, `menu:${group.key}`);
  return '';
}
