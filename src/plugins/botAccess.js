import db from '../db.js';
import config from '../../config.js';
import { isOwner, truncate } from '../helpers.js';
import { banUser, getAccess, unbanUser, updateAccess } from '../services/aksesBot.js';
import { isBotGroupAdmin, collectBotIds, isBotIdentity, parseGroupCommand, participantCandidates, participantJid, resolveMember, userPart } from '../services/groupStore.js';
import { getAutoReadStatus, setAutoReadStatus } from '../services/botSettings.js';
import { listBotGroups } from './jpm.js';

/** Kendali akses bot untuk owner: banned, perbaikan, khusus grup/pribadi, anti culik, daftar grup. */

const COMMANDS = ['ban', 'unban', 'listban', 'maintenance', 'onlygc', 'onlypc', 'listgrup', 'anticulik', 'autoreadsw'];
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
    const choice = (args[0] || '').toLowerCase();
    if (choice === 'on') updateAccess({ maintenance: truncate(rest.slice(2).trim(), 300) || 'Bot sedang dalam perbaikan. Coba lagi nanti ya.' });
    else if (choice === 'off') updateAccess({ maintenance: '' });
    else return ctx.sendText(`*Mode perbaikan*: ${onOff(getAccess().maintenance)}\nGunakan: *${p}maintenance on [pesan]* / *off*`);
    return ctx.sendText(choice === 'on' ? `🛠️ Mode perbaikan aktif. Hanya owner yang dilayani.\nPesan: ${getAccess().maintenance}` : '✅ Mode perbaikan dimatikan.');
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
    if (!parsed || !COMMANDS.includes(parsed.cmd)) return false;
    if (!ctx.isOwner) {
      await ctx.sendText('❌ Perintah ini khusus owner bot.');
      return true;
    }
    try {
      await HANDLERS[parsed.cmd](ctx, parsed, config.bot.prefix);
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
