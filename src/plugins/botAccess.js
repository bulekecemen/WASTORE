import db from '../db.js';
import config from '../../config.js';
import { isOwner, truncate } from '../helpers.js';
import { banUser, getAccess, unbanUser, updateAccess } from '../services/aksesBot.js';
import { isBotGroupAdmin, collectBotIds, isBotIdentity, parseGroupCommand, participantCandidates, participantJid, resolveMember, userPart } from '../services/groupStore.js';
import { getAutoReadStatus, setAutoReadStatus } from '../services/botSettings.js';
import { findMaintenanceTarget, setMaintenance } from '../services/maintenanceFitur.js';
import { addRepairNotes, finishAnnouncement, rememberVersion, reopenedAnnouncement, sendAnnouncement, takeWaiting } from '../services/kabarPerbaikan.js';
import { jpmConfig, jpmTargets, listBotGroups } from './jpm.js';
import { findMenuGroup } from './menu.js';

/** Kendali akses bot untuk owner: banned, perbaikan, khusus grup/pribadi, anti culik, daftar grup. */

const COMMANDS = ['ban', 'unban', 'listban', 'maintenance', 'onlygc', 'onlypc', 'listgrup', 'anticulik', 'autoreadsw'];
const DEFAULT_MAINTENANCE = 'Bot sedang maintenance.\nPerbaikan sedang berjalan dan waktu selesainya belum bisa ditentukan.';
// Salah ketik yang sering terjadi.
const TYPOS = { maintence: 'maintenance', maintenace: 'maintenance', maintanance: 'maintenance', maintenence: 'maintenance' };
const ANTI_KIDNAP = 'bot.anticulik';

function targetIds(ctx, args) {
  const number = args.find((arg) => /^\+?[\d-]{8,}$/.test(arg))?.replace(/\D/g, '');
  const jid = ctx.quoted?.sender || ctx.mentionedJids?.[0] || (number && `${number}@s.whatsapp.net`);
  if (!jid) return [];
  return [...new Set([...(resolveMember(ctx.participants, [jid])?.candidates || []), jid])];
}

const onOff = (value) => (value ? '✅ aktif' : '❌ nonaktif');

async function toggle(ctx, args, { label, usage, get, set }) {
  const choice = (args[0] || '').toLowerCase();
  if (choice !== 'on' && choice !== 'off') return ctx.sendText(`*${label}*: ${onOff(get())}\nGunakan: *${usage} on* / *off*`);
  set(choice === 'on');
  return ctx.sendText(`${label}: ${onOff(choice === 'on')}`);
}

/**
 * Umumkan selesai perbaikan. Chat tempat owner mengetik dijawab langsung, sisanya dikirim
 * di belakang layar dengan jeda supaya owner tidak menunggu.
 */
async function announce(ctx, text, chats) {
  const others = [...new Set(chats)].filter((jid) => jid !== ctx.jid);
  const info = others.length ? `\n\n_Pesan ini dikirim juga ke ${others.length} chat lain._` : '';
  await ctx.sendText(ctx.isGroup ? text : `${text}${info}`);
  ctx.announcement = sendAnnouncement(ctx, others, text, jpmConfig().delayMs);
}

const HANDLERS = {
  async ban(ctx, { args }, p) {
    const ids = targetIds(ctx, args);
    if (!ids.length) return ctx.sendText(`Gunakan: *${p}ban @user [alasan]*, *${p}ban 628xxx*, atau balas pesannya.`);
    if (isOwner(ids)) return ctx.sendText('❌ Owner tidak bisa dibanned.');
    banUser(ids, args.filter((arg) => !/^[@+]?[\d-]{5,}$/.test(arg)).join(' '));
    return ctx.sendText(`🚫 ${userPart(ids[0])} tidak bisa memakai bot lagi.\nLepas dengan *${p}unban ${userPart(ids[0])}*`);
  },
  async unban(ctx, { args }, p) {
    const ids = targetIds(ctx, args);
    if (!ids.length) return ctx.sendText(`Gunakan: *${p}unban 628xxx* atau tag orangnya.`);
    return ctx.sendText(unbanUser(ids) ? `✅ ${userPart(ids[0])} bisa memakai bot lagi.` : 'ℹ️ Orang itu tidak ada di daftar banned.');
  },
  async listban(ctx) {
    const list = Object.entries(getAccess().banned);
    return ctx.sendText(list.length ? `🚫 *Daftar banned (${list.length})*\n\n${list.slice(0, 50).map(([id, { reason }], i) => `${i + 1}. ${id}${reason ? `: ${reason}` : ''}`).join('\n')}` : 'ℹ️ Tidak ada yang dibanned.');
  },
  async maintenance(ctx, { args, rest }, p) {
    if (/^catat$/i.test(args[0])) {
      const note = rest.slice(5).trim();
      if (!note) return ctx.sendText(`Gunakan: *${p}maintenance catat <yang diperbaiki>*\nContoh: *${p}maintenance catat sticker, menu grup*\nHapus catatan: *${p}maintenance catat hapus*`);
      if (/^hapus$/i.test(note)) {
        updateAccess({ catatan: [] });
        return ctx.sendText('✅ Catatan perbaikan dihapus.');
      }
      return ctx.sendText(`📝 *Catatan perbaikan*\n${addRepairNotes(note).map((item) => `• ${item}`).join('\n')}\n\nDiumumkan saat *${p}maintenance off*.`);
    }
    const isSwitch = (word = '') => /^(on|off)$/i.test(word);
    // Diterima: "on [pesan]", "sticker on", "menu sticker on", dan "on sticker".
    const last = args.length > 1 && isSwitch(args.at(-1));
    const choice = (last ? args.at(-1) : isSwitch(args[0]) ? args[0] : '').toLowerCase();
    const words = last ? args.slice(0, -1) : args.slice(1);
    const target = choice && words.length ? findMaintenanceTarget(words) : null;
    if (target) {
      const key = `${target.type}:${target.key}`;
      const wasClosed = getAccess()[target.type].includes(target.key);
      setMaintenance(target, choice === 'on');
      const name = target.type === 'menu' ? target.label : `Fitur ${target.label}`;
      const waiting = takeWaiting(key);
      if (choice === 'off' && wasClosed) {
        if (getAccess().maintenance) {
          // Seluruh bot masih ditutup: kabarnya digabung ke pengumuman nanti.
          addRepairNotes(name);
          return ctx.sendText(`✅ *${name}* selesai dan akan diumumkan saat *${p}maintenance off*.`);
        }
        return announce(ctx, reopenedAnnouncement(name), waiting);
      }
      const hint = target.type === 'fitur' && findMenuGroup(target.key) ? `\nUntuk satu menu penuh: *${p}maintenance menu ${target.key} ${choice}*` : '';
      return ctx.sendText(choice === 'on' ? `🛠️ *${name}* masuk maintenance. Selain owner tidak bisa memakainya.${hint}` : `✅ *${name}* sudah bisa dipakai lagi.${hint}`);
    }
    if (last || (choice === 'off' && words.length && !/^semua$/i.test(rest.slice(3).trim()))) return ctx.sendText(`❌ "${truncate(words.join(' '), 40)}" tidak ditemukan. Cari nama perintahnya dengan *${p}carifitur <kata>*.`);
    const { maintenance, fitur, menu } = getAccess();
    const closed = [...menu.map((key) => `• Menu ${key}`), ...fitur.map((key) => `• Fitur ${key}`)];
    if (!choice) {
      return ctx.sendText(
        `*🛠️ Maintenance*\nSeluruh bot: ${onOff(maintenance)}\n${closed.length ? `\nSedang ditutup:\n${closed.join('\n')}\n` : ''}\n` +
          `Seluruh bot: *${p}maintenance on* / *off*\nSatu fitur: *${p}maintenance sticker on* / *off*\nSatu menu: *${p}maintenance menu sticker on* / *off*\nPesan sendiri: *${p}maintenance on <pesan>*\nCatat perbaikan: *${p}maintenance catat <teks>*\nSelesai dan umumkan ke semua grup: *${p}maintenance off semua*`
      );
    }
    if (choice === 'off') {
      if (!maintenance) return ctx.sendText(`ℹ️ Maintenance seluruh bot tidak sedang aktif.${closed.length ? `\n\nMasih ditutup:\n${closed.join('\n')}` : ''}`);
      const groups = words.length ? (await jpmTargets(ctx.sock)).map((group) => group.id) : [];
      updateAccess({ maintenance: '' });
      return announce(ctx, finishAnnouncement(), [...takeWaiting('bot'), ...groups]);
    }
    if (!maintenance) takeWaiting('bot');
    rememberVersion();
    updateAccess({ maintenance: truncate(rest.slice(2).trim(), 300) || DEFAULT_MAINTENANCE });
    return ctx.sendText(`🛠️ Maintenance aktif. Hanya owner yang bisa memakai bot.\n\nPesan untuk pengguna:\n${getAccess().maintenance}`);
  },
  onlygc: (ctx, { args }, p) =>
    toggle(ctx, args, { label: 'Hanya grup', usage: `${p}onlygc`, get: () => getAccess().only === 'grup', set: (on) => updateAccess({ only: on ? 'grup' : '' }) }),
  onlypc: (ctx, { args }, p) =>
    toggle(ctx, args, { label: 'Hanya chat pribadi', usage: `${p}onlypc`, get: () => getAccess().only === 'pribadi', set: (on) => updateAccess({ only: on ? 'pribadi' : '' }) }),
  anticulik: (ctx, { args }, p) =>
    toggle(ctx, args, { label: 'Anti culik (bot keluar bila dimasukkan ke grup tanpa owner)', usage: `${p}anticulik`, get: () => db.getSetting(ANTI_KIDNAP) === true, set: (on) => db.setSetting(ANTI_KIDNAP, on) }),
  autoreadsw: (ctx, { args }, p) =>
    toggle(ctx, args, { label: 'Otomatis lihat status', usage: `${p}autoreadsw`, get: getAutoReadStatus, set: setAutoReadStatus }),
  async listgrup(ctx) {
    const groups = await listBotGroups(ctx.sock);
    const botIds = collectBotIds(ctx.sock);
    const lines = groups.slice(0, 50).map((group, i) => {
      const members = group.participants || [];
      return `${i + 1}. *${truncate(group.subject || 'Tanpa nama', 50)}*\n   ${members.length} member${isBotGroupAdmin(members, botIds) ? ', bot admin' : ''}\n   ${group.id}`;
    });
    return ctx.sendText(groups.length ? `📋 *Grup bot (${groups.length})*\n\n${lines.join('\n')}${groups.length > 50 ? '\n…' : ''}` : 'ℹ️ Bot belum ada di grup mana pun.');
  }
};

export default {
  name: 'botAccess',
  description: 'Kendali akses bot: ban, maintenance, onlygc, onlypc, anticulik, listgrup.',
  commands: COMMANDS,

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    if (!parsed) return false;
    const cmd = TYPOS[parsed.cmd] || parsed.cmd;
    if (!COMMANDS.includes(cmd)) return false;
    if (!ctx.isOwner) {
      await ctx.sendText('❌ Perintah ini khusus owner bot.');
      return true;
    }
    try {
      await HANDLERS[cmd](ctx, parsed, config.bot.prefix);
    } catch (error) {
      await ctx.sendText(`❌ ${truncate(error.message, 160)}`);
    }
    return true;
  },

  /** Bot baru masuk grup. Tetap tinggal bila owner yang memasukkan atau owner ada di grup itu. */
  async onGroupJoin({ sock, logger, groupJid, author, groupMetadata }) {
    if (db.getSetting(ANTI_KIDNAP) !== true) return;
    const participants = groupMetadata?.participants || [];
    // Tanpa data anggota, bot tidak bisa memastikan owner tidak ada di sana.
    if (!participants.length) return;
    const authorIds = [author, ...(resolveMember(participants, [author])?.candidates || [])].filter(Boolean);
    if (isOwner(authorIds) || participants.some((member) => isOwner(participantCandidates(member)))) return;
    try {
      await sock.sendMessage(groupJid, { text: '👋 Bot hanya masuk grup atas izin owner, jadi bot pamit. Hubungi owner bila ingin memakai bot di grup ini.' });
    } catch (error) {
      logger?.warn?.({ error: error.message }, 'Pesan pamit anti culik gagal');
    }
    await sock.groupLeave(groupJid);
  },

  async onGroupParticipants(event) {
    if (event.action !== 'add' || !event.participants.some((member) => isBotIdentity(event.sock, [participantJid(member), ...participantCandidates(member)]))) return;
    await this.onGroupJoin(event);
  }
};
