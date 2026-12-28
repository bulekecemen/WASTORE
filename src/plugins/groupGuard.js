import config from '../../config.js';
import { formatUptime, truncate } from '../helpers.js';
import {
  DEFAULT_TOXIC_WORDS,
  addWarn,
  checkSlowmode,
  clearAfk,
  containsLink,
  containsToxic,
  digitsOf,
  findParticipant,
  getAfk,
  getGroupSettings,
  listWarns,
  parseGroupCommand,
  participantJid,
  resolveMember,
  resetWarn,
  setAfk,
  updateGroupSettings,
  userPart,
  warnCount
} from '../services/groupStore.js';

/**
 * Penjaga grup (akszyn): antilink, antitoxic, antisticker, antidocument,
 * antimedia, slowmode, warn, afk.
 */

function pickTarget(ctx) {
  if (ctx.quoted?.sender) return ctx.quoted.sender;
  if (ctx.mentionedJids.length) return ctx.mentionedJids[0];
  const arg = ctx.args.find((item) => /\d{6,}/.test(item));
  if (arg) return `${arg.replace(/\D/g, '')}@s.whatsapp.net`;
  return null;
}

function senderOf(ctx) {
  const member =
    ctx.senderMember ||
    resolveMember(ctx.participants, [ctx.sender, ctx.senderActionJid, ...(ctx.senderIds || [])].filter(Boolean));
  return {
    member,
    mentionJid: member?.mentionJid || ctx.sender,
    actionJid: member?.actionJid || ctx.senderActionJid || ctx.sender
  };
}

function tag(jid) {
  return `@${userPart(jid)}`;
}

async function deleteAndWarn(ctx, reason, { silent = false } = {}) {
  const settings = getGroupSettings(ctx.jid);
  const sender = senderOf(ctx);
  const senderJid = sender.mentionJid;
  try {
    await ctx.sock.sendMessage(ctx.jid, { delete: ctx.message.key });
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal hapus pesan');
  }

  const result = addWarn(ctx.jid, senderJid, reason);
  if (result.kick && ctx.botIsAdmin) {
    const targetId = sender.actionJid || senderJid;
    try {
      await ctx.sock.groupParticipantsUpdate(ctx.jid, [targetId], 'remove');
      await ctx.reply(
        `🚫 ${tag(senderJid)} mencapai ${result.count}/${result.max} warning dan dikeluarkan dari grup.\nAlasan terakhir: ${truncate(reason, 120)}`,
        { mentions: [senderJid] }
      );
      resetWarn(ctx.jid, senderJid);
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal kick setelah warning');
    }
    return;
  }

  await ctx.reply(
    `⚠️ ${tag(senderJid)} mendapat warning ${result.count}/${result.max}.\nAlasan: ${truncate(reason, 200)}\n\nKetik *${config.bot.prefix}listwarn* untuk melihat daftar.`,
    { mentions: [senderJid] }
  );
  return settings;
}

export default {
  name: 'groupGuard',
  description: 'Penjaga grup: antilink, antitoxic, antisticker, antidocument, antimedia, slowmode, warn, afk.',

  async onMessage(ctx, { text }) {
    if (!ctx.isGroup) return false;
    if (!config.features.groupGuard) return false;
    const prefix = config.bot.prefix || '!';
    const raw = String(text || '').trim();
    const parsed = parseGroupCommand(raw, prefix);
    const cmd = parsed?.cmd || '';
    const rest = parsed?.rest || '';
    const args = parsed?.args || [];
    const guardCommands = [
      'afk',
      'antilink',
      'antitoxic',
      'antisticker',
      'antidocument',
      'antimedia',
      'addtoxic',
      'deltoxic',
      'listtoxic',
      'warn',
      'listwarn',
      'resetwarn',
      'setmaxwarn',
      'slowmode'
    ];
    if (parsed && guardCommands.includes(cmd) && !ctx.groupMetadata) {
      await ctx.reply('❌ Info grup belum bisa diambil dari WhatsApp. Coba lagi sebentar.');
      return true;
    }
    if (!ctx.groupMetadata) return false;
    const settings = getGroupSettings(ctx.jid);

    const adminOnly = async () => {
      await ctx.reply('❌ Perintah ini khusus admin grup.');
      return true;
    };

    // ---------- AFK ----------
    if (cmd === 'afk') {
      setAfk(ctx.jid, ctx.sender, rest || 'Tidak ada alasan');
      await ctx.reply(`💤 *AFK aktif*\n\n${tag(ctx.sender)} sedang AFK.\nAlasan: ${rest || 'Tidak ada alasan'}`, {
        mentions: [ctx.sender]
      });
      return true;
    }

    // ---------- Perintah admin ----------
    if (['antilink', 'antitoxic', 'antisticker', 'antidocument', 'antimedia'].includes(cmd)) {
      if (!ctx.isAdmin) return adminOnly();
      const mode = (args[0] || '').toLowerCase();
      if (mode !== 'on' && mode !== 'off') {
        await ctx.reply(
          `Status *${cmd}*: ${settings[cmd] ? '✅ ON' : '❌ OFF'}\n\nGunakan: *${prefix}${cmd} on* atau *${prefix}${cmd} off*`
        );
        return true;
      }
      updateGroupSettings(ctx.jid, { [cmd]: mode === 'on' });
      await ctx.reply(`✅ *${cmd}* ${mode === 'on' ? 'diaktifkan' : 'dinonaktifkan'}.`);
      return true;
    }

    if (cmd === 'addtoxic' || cmd === 'deltoxic') {
      if (!ctx.isAdmin) return adminOnly();
      const word = args[0]?.toLowerCase();
      if (!word) {
        await ctx.reply(`Gunakan: *${prefix}${cmd} <kata>*`);
        return true;
      }
      const words = new Set(settings.toxicWords || []);
      if (cmd === 'addtoxic') words.add(word);
      else words.delete(word);
      updateGroupSettings(ctx.jid, { toxicWords: [...words] });
      await ctx.reply(cmd === 'addtoxic' ? `✅ Kata *${word}* ditambahkan ke daftar toxic.` : `✅ Kata *${word}* dihapus dari daftar toxic.`);
      return true;
    }

    if (cmd === 'listtoxic') {
      await ctx.reply(`🚫 *Daftar Kata Toxic (${settings.toxicWords.length})*\n\n${settings.toxicWords.join(', ') || '-'}`);
      return true;
    }

    if (cmd === 'warn') {
      if (!ctx.isAdmin) return adminOnly();
      const target = pickTarget(ctx);
      if (!target) {
        await ctx.reply(`❌ Target tidak ditemukan.\nGunakan: *${prefix}warn @user <alasan>*`);
        return true;
      }
      const reason = args.filter((item) => !/\d{6,}/.test(item)).join(' ') || rest.replace(/@\S+/g, '').trim() || 'Tanpa alasan';
      const targetMember = resolveMember(ctx.participants, [target]);
      if (!targetMember) {
        // Target di luar grup: tolak agar warning tidak nyasar.
        await ctx.reply('❌ Target tidak ditemukan di grup ini.');
        return true;
      }
      const targetJid = targetMember?.mentionJid || target;
      const result = addWarn(ctx.jid, targetJid, reason || 'Tanpa alasan');
      if (result.kick && ctx.botIsAdmin) {
        const targetId = targetMember?.actionJid || targetJid;
        try {
          await ctx.sock.groupParticipantsUpdate(ctx.jid, [targetId], 'remove');
          await ctx.reply(`🚫 ${tag(targetJid)} mencapai ${result.count}/${result.max} warning dan dikeluarkan dari grup.`, {
            mentions: [targetJid]
          });
          resetWarn(ctx.jid, targetJid);
        } catch (error) {
          await ctx.reply(`❌ Gagal kick ${tag(targetJid)}: ${error.message}`);
        }
        return true;
      }
      await ctx.reply(`⚠️ ${tag(targetJid)} mendapat warning ${result.count}/${result.max}.\nAlasan: ${truncate(reason || 'Tanpa alasan', 200)}`, {
        mentions: [targetJid]
      });
      return true;
    }

    if (cmd === 'listwarn') {
      const warns = listWarns(ctx.jid);
      if (!warns.length) {
        await ctx.reply('✅ Belum ada member yang punya warning.');
        return true;
      }
      const lines = warns
        .slice(0, 30)
        .map((item, index) => `${index + 1}. ${tag(item.user)} — ${item.count}/${settings.maxWarn} warning`);
      await ctx.reply(`📋 *Daftar Warning*\n\n${lines.join('\n')}`, { mentions: warns.map((item) => item.user) });
      return true;
    }

    if (cmd === 'resetwarn') {
      if (!ctx.isAdmin) return adminOnly();
      const target = pickTarget(ctx);
      if (!target) {
        await ctx.reply(`Gunakan: *${prefix}resetwarn @user*`);
        return true;
      }
      const targetMember = resolveMember(ctx.participants, [target]);
      const targetJid = targetMember?.mentionJid || target;
      const removed = resetWarn(ctx.jid, targetJid);
      await ctx.reply(removed ? `✅ Warning ${tag(targetJid)} direset.` : `ℹ️ ${tag(targetJid)} tidak punya warning.`, {
        mentions: [targetJid]
      });
      return true;
    }

    if (cmd === 'setmaxwarn') {
      if (!ctx.isAdmin) return adminOnly();
      const value = Number(args[0]);
      if (!Number.isInteger(value) || value < 1 || value > 20) {
        await ctx.reply(`Gunakan: *${prefix}setmaxwarn <1-20>*`);
        return true;
      }
      updateGroupSettings(ctx.jid, { maxWarn: value });
      await ctx.reply(`✅ Maksimal warning diset ke ${value}.`);
      return true;
    }

    if (cmd === 'slowmode') {
      if (!ctx.isAdmin) return adminOnly();
      const sub = (args[0] || '').toLowerCase();
      const min = config.group?.slowmodeMinSec ?? 5;
      const max = config.group?.slowmodeMaxSec ?? 600;
      if (!sub || sub === 'status') {
        await ctx.reply(
          `🐢 *SLOWMODE*\n\nStatus: ${settings.slowmode.enabled ? `✅ ON (${settings.slowmode.delay}s, ${settings.slowmode.mode})` : '❌ OFF'}\n\n` +
            `Gunakan:\n• *${prefix}slowmode on 30* — semua pesan\n• *${prefix}slowmode onlycommand 30* — hanya command\n• *${prefix}slowmode off*`
        );
        return true;
      }
      if (sub === 'off') {
        updateGroupSettings(ctx.jid, { slowmode: { ...settings.slowmode, enabled: false } });
        await ctx.reply('✅ Slowmode dinonaktifkan.');
        return true;
      }
      let mode = 'all';
      let delayArg = args[1];
      if (sub === 'onlycommand' || sub === 'oc') {
        mode = 'onlycommand';
      } else if (sub === 'on' || sub === 'set') {
        delayArg = args[1];
      } else {
        delayArg = sub;
      }
      const delay = Number.parseInt(delayArg, 10);
      if (!Number.isFinite(delay) || delay < min || delay > max) {
        await ctx.reply(`❌ Delay harus antara ${min}-${max} detik.\nContoh: *${prefix}slowmode on 30*`);
        return true;
      }
      updateGroupSettings(ctx.jid, { slowmode: { enabled: true, delay, mode } });
      await ctx.reply(`✅ Slowmode aktif.\nDelay: ${delay} detik\nMode: ${mode}\n\n_Admin dan owner tidak terkena slowmode._`);
      return true;
    }

    // ---------- Pemeriksaan otomatis ----------
    if (!raw && !ctx.quoted && !ctx.message?.message) {
      // tanpa isi, tetap lanjut ke pemeriksaan media
    }

    // Sender AFK menulis pesan: hapus status AFK.
    if (!cmd) {
      const previousAfk = clearAfk(ctx.jid, ctx.sender);
      if (previousAfk) {
        await ctx.reply(`👋 ${tag(ctx.sender)} kembali dari AFK (${formatUptime((Date.now() - previousAfk.at) / 1000)}).`, {
          mentions: [ctx.sender]
        });
      }
    }

    // Notifikasi jika ada member AFK yang disebut atau dibalas.
    const notifyTargets = [...ctx.mentionedJids];
    if (ctx.quoted?.sender) notifyTargets.push(ctx.quoted.sender);
    for (const target of [...new Set(notifyTargets)]) {
      const afk = getAfk(ctx.jid, target);
      if (afk) {
        await ctx.reply(
          `💤 ${tag(target)} sedang AFK sejak ${formatUptime((Date.now() - afk.at) / 1000)} lalu.\nAlasan: ${afk.reason}`,
          { mentions: [target] }
        );
      }
    }

    if (ctx.senderIsBot) return false;
    if (ctx.isAdmin || ctx.isOwner) return false;

    const content = ctx.message?.message || {};
    const senderJid = senderOf(ctx).mentionJid;

    if (settings.antilink && raw && containsLink(raw)) {
      await deleteAndWarn(ctx, 'Mengirim link', { silent: true });
      return true;
    }

    if (settings.antitoxic && raw && containsToxic(raw, settings.toxicWords)) {
      await deleteAndWarn(ctx, 'Kata toxic', { silent: true });
      return true;
    }

    if (settings.antisticker && content.stickerMessage) {
      await deleteAndWarn(ctx, 'Mengirim sticker', { silent: true });
      return true;
    }

    if (settings.antidocument && content.documentMessage) {
      await deleteAndWarn(ctx, 'Mengirim dokumen', { silent: true });
      return true;
    }

    if (
      settings.antimedia &&
      (content.imageMessage || content.videoMessage || content.audioMessage || content.stickerMessage || content.documentMessage)
    ) {
      await deleteAndWarn(ctx, 'Mengirim media', { silent: true });
      return true;
    }

    const blocked = checkSlowmode({
      jid: ctx.jid,
      userId: senderJid,
      isCommand: ctx.isCommand,
      isAdmin: false
    });
    if (blocked) {
      if (blocked.mode === 'onlycommand' && ctx.isCommand) {
        await ctx.reply(`🐢 Slowmode aktif. Tunggu ${blocked.remaining} detik lagi.`);
        return true;
      }
      if (blocked.mode === 'all') {
        try {
          await ctx.sock.sendMessage(ctx.jid, { delete: ctx.message.key });
        } catch (error) {
          ctx.logger?.warn?.({ error: error.message }, 'akszyn: gagal hapus pesan slowmode');
        }
        if (ctx.isCommand) {
          await ctx.reply(`🐢 Slowmode aktif. Tunggu ${blocked.remaining} detik lagi.`);
        }
        return true;
      }
    }

    return false;
  }
};
