import config from '../../config.js';
import { isOwner, truncate } from '../helpers.js';
import {
  collectBotIds, isBotGroupAdmin, isBotIdentity, isParticipantAdmin, parseGroupCommand, participantCandidates,
  participantJid, resolveMember, sameUser, getGroupSettings, userPart
} from '../services/groupStore.js';
import { BATAS_BAWAAN, BATAS_RENTANG } from '../services/audioTajam.js';
import { isFfmpegAvailable } from '../services/ffmpeg.js';
import { inspectSound, soundHistory } from '../services/penjagaAudio.js';
import { isTrusted } from '../services/groupSecurity.js';
import { getExtra, isForeign, isGamblingPromo, isSpamming, isStatusTag, phoneOf, updateExtra } from '../services/penjagaGrup.js';
import { isFeatureClosed } from '../services/maintenanceFitur.js';
import { createSessions, shuffle } from '../services/permainan/sesi.js';
import { downloadMedia, findMedia } from '../services/mediaSource.js';
import { imageToSticker, videoToSticker } from '../services/sticker.js';
import { deleteAndWarn } from './groupGuard.js';

/** Fitur grup tambahan. Semuanya nonaktif sampai admin grup menyalakannya. */

const TOGGLES = {
  antifake: { title: 'Anti nomor asing', info: 'Member baru dengan kode negara di luar daftar dikeluarkan. Member yang ditambahkan admin aman.', needsBotAdmin: true },
  antikudeta: { title: 'Anti kudeta', info: 'Member yang menurunkan atau mengeluarkan admin lain langsung diturunkan. Pembuat grup, owner bot, dan member trusted dikecualikan.', needsBotAdmin: true },
  antispam: { title: 'Anti spam', info: '7 pesan dalam 8 detik: pesan dihapus dan diberi warning.', needsBotAdmin: true },
  antitagsw: { title: 'Anti tag status', info: 'Pemberitahuan tag grup dari status dihapus dan diberi warning.', needsBotAdmin: true },
  antijudol: { title: 'Anti judi online', info: 'Promosi judi online dihapus dan diberi warning.', needsBotAdmin: true },
  antiaudiohf: { title: 'Anti Audio HF', info: 'Voice note dan stiker bersuara yang melengking tajam dihapus dan diberi warning.', needsBotAdmin: true },
  autosticker: { title: 'Stiker otomatis', info: 'Foto dan video pendek langsung dijadikan stiker.' },
  notifgrup: { title: 'Notifikasi grup', info: 'Bot mengabarkan saat ada admin baru atau admin diturunkan.' }
};
const COMMANDS = new Set([...Object.keys(TOGGLES), 'autoreply', 'votekick', 'undi', 'cekmember', 'teswelcome', 'tesgoodbye', 'swgc']);

const VOTES_NEEDED = 5;
const votes = createSessions(10 * 60_000);
const replyCooldown = new Map();
// Admin terakhir per grup, supaya admin yang dikeluarkan masih bisa dikenali.
const knownAdmins = new Map();

const rememberAdmins = (jid, participants) =>
  knownAdmins.set(jid, new Set(participants.filter(isParticipantAdmin).flatMap(participantCandidates)));

const messageText = (ctx) => {
  const content = ctx.message?.message || {};
  return content.conversation || content.extendedTextMessage?.text || content.imageMessage?.caption || content.videoMessage?.caption || '';
};

/** Penjagaan pesan biasa. Mengembalikan true bila pesan sudah ditindak. */
async function guard(ctx, extra) {
  if (ctx.isAdmin || !ctx.botIsAdmin) return false;
  const text = messageText(ctx);
  const reason =
    (extra.antitagsw && isStatusTag(ctx.message?.message) && 'Menandai grup di status') ||
    (extra.antijudol && isGamblingPromo(text) && 'Promosi judi online') ||
    (extra.antispam && isSpamming(ctx.jid, ctx.sender) && 'Mengirim pesan beruntun');
  if (!reason) return false;
  await deleteAndWarn(ctx, reason);
  return true;
}

/** Pemeriksaan berjalan di belakang supaya pesan lain tidak menunggu. */
function checkSound(ctx, extra) {
  if (!extra.antiaudiohf || ctx.isAdmin || ctx.isOwner || !ctx.botIsAdmin || isFeatureClosed(ctx, 'antiaudiohf')) return;
  if (isTrusted(getGroupSettings(ctx.jid), ctx.senderMember?.candidates || ctx.senderIds || [ctx.sender])) return;
  void inspectSound(ctx, { batas: extra.batasHf, punish: ({ tinggi }) => deleteAndWarn(ctx, `Audio melengking tajam (${tinggi.toFixed(1)} dB)`) });
}

async function handleSoundLimit(ctx, args, p) {
  const value = Number(String(args[1] || '').replace(',', '.'));
  const [min, max] = BATAS_RENTANG;
  if (!Number.isFinite(value) || value < min || value > max) return ctx.reply(`Gunakan: *${p}antiaudiohf batas ${BATAS_BAWAAN}*\nIsi antara ${min} dan ${max}. Makin kecil angkanya (mis. -25), makin ketat.`);
  updateExtra(ctx.jid, { batasHf: value });
  return ctx.reply(`✅ Batas Anti Audio HF: *${value} dB*.`);
}

function soundReport(ctx) {
  const list = soundHistory().filter((item) => item.grup === ctx.jid).slice(0, 10);
  const label = { dihapus: '🔴 dihapus', aman: '🟢 aman', gagal: '⚪ gagal diperiksa' };
  return ctx.reply(`*🔊 Riwayat Audio HF*\n${list.map((item) => `• ${new Date(item.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'short' })}: ${item.db === null ? '-' : `${item.db} dB`}, ${label[item.keputusan]}`).join('\n') || 'Belum ada audio yang diperiksa.'}`);
}

async function autoSticker(ctx) {
  const content = ctx.message?.message || {};
  const source = content.imageMessage || content.videoMessage ? findMedia({ message: ctx.message }, ['imageMessage', 'videoMessage']) : null;
  if (!source || source.media.caption?.trim() || Number(source.media.seconds || 0) > 10) return;
  try {
    const buffer = await downloadMedia(ctx, source, 10 * 1024 * 1024);
    const convert = source.type === 'videoMessage' ? videoToSticker : imageToSticker;
    await ctx.sock.sendMessage(ctx.jid, { sticker: await convert(buffer, source.media.mimetype) }, { quoted: ctx.message });
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'Stiker otomatis gagal');
  }
}

async function autoReply(ctx, replies) {
  const words = ` ${messageText(ctx).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const keyword = Object.keys(replies).find((item) => words.includes(` ${item} `));
  if (!keyword) return false;
  const key = `${ctx.jid}|${keyword}`;
  if (Date.now() - (replyCooldown.get(key) || 0) < 10_000) return false;
  replyCooldown.set(key, Date.now());
  await ctx.reply(replies[keyword]);
  return true;
}

async function handleToggle(ctx, { cmd, args }, p) {
  const { title, info, needsBotAdmin } = TOGGLES[cmd];
  const extra = getExtra(ctx.jid);
  const choice = (args[0] || '').toLowerCase();
  if (cmd === 'antifake' && choice === 'kode') {
    const codes = [...new Set(args.slice(1).join(' ').split(/[\s,]+/).map((code) => code.replace(/\D/g, '')).filter((code) => /^[1-9]\d{0,2}$/.test(code)))];
    if (!codes.length) return ctx.reply(`Gunakan: *${p}antifake kode 62 60 65*`);
    updateExtra(ctx.jid, { antifakeAllow: codes });
    return ctx.reply(`✅ Kode negara yang boleh masuk: ${codes.map((code) => `+${code}`).join(', ')}`);
  }
  if (cmd === 'antiaudiohf') {
    if (choice === 'batas') return handleSoundLimit(ctx, args, p);
    if (choice === 'riwayat') return soundReport(ctx);
    if (choice === 'on' && !(await isFfmpegAvailable())) return ctx.reply('❌ FFmpeg belum terpasang di server, jadi audio tidak bisa diperiksa.');
  }
  if (choice !== 'on' && choice !== 'off') {
    const codes = cmd === 'antiaudiohf' ? `\nBatas: ${extra.batasHf} dB. Ubah: *${p}antiaudiohf batas ${BATAS_BAWAAN}*\nHasil: *${p}antiaudiohf riwayat*` : cmd === 'antifake' ? `\nKode yang boleh: ${extra.antifakeAllow.map((code) => `+${code}`).join(', ')}\nUbah: *${p}antifake kode 62 60*` : '';
    return ctx.reply(`*${title}*: ${extra[cmd] ? '✅ aktif' : '❌ nonaktif'}\n${info}${codes}\n\nGunakan: *${p}${cmd} on* / *off*`);
  }
  updateExtra(ctx.jid, { [cmd]: choice === 'on' });
  if (cmd === 'antikudeta') rememberAdmins(ctx.jid, ctx.participants);
  const warning = choice === 'on' && needsBotAdmin && !ctx.botIsAdmin ? '\n⚠️ Jadikan bot admin agar fitur ini bekerja.' : '';
  return ctx.reply(`${title}: ${choice === 'on' ? '✅ aktif' : '❌ nonaktif'}${warning}`);
}

async function handleAutoReply(ctx, { args, rest }, p) {
  const replies = { ...getExtra(ctx.jid).autoreply };
  const action = (args[0] || '').toLowerCase();
  const value = rest.slice(action.length).trim();
  if (action === 'add') {
    const cut = value.indexOf('|');
    const keyword = value.slice(0, Math.max(cut, 0)).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const answer = value.slice(cut + 1).trim();
    if (!keyword || !answer) return ctx.reply(`Gunakan: *${p}autoreply add <kata> | <balasan>*`);
    if (!Object.hasOwn(replies, keyword) && Object.keys(replies).length >= 30) return ctx.reply('❌ Maksimal 30 balasan otomatis per grup.');
    updateExtra(ctx.jid, { autoreply: { ...replies, [keyword]: truncate(answer, 1000) } });
    return ctx.reply(`✅ Bot akan membalas saat ada yang menulis *${keyword}*.`);
  }
  if (action === 'del') {
    const keyword = value.toLowerCase();
    if (!Object.hasOwn(replies, keyword)) return ctx.reply('❌ Kata itu tidak ada di daftar.');
    delete replies[keyword];
    updateExtra(ctx.jid, { autoreply: replies });
    return ctx.reply(`✅ Balasan untuk *${keyword}* dihapus.`);
  }
  const list = Object.entries(replies).map(([keyword, answer]) => `• *${keyword}*: ${truncate(answer, 60)}`).join('\n');
  return ctx.reply(`*💬 Balasan otomatis*\n${list || 'Belum ada.'}\n\nTambah: *${p}autoreply add <kata> | <balasan>*\nHapus: *${p}autoreply del <kata>*`);
}

function pickTarget(ctx, args) {
  const number = args.find((arg) => /^@?\d{8,}$/.test(arg))?.replace(/\D/g, '');
  const jid = ctx.quoted?.sender || ctx.mentionedJids?.[0] || (number && `${number}@s.whatsapp.net`);
  return jid ? resolveMember(ctx.participants, [jid]) : null;
}

async function handleVoteKick(ctx, { args }, p) {
  const choice = (args[0] || '').toLowerCase();
  const { votekick } = getExtra(ctx.jid);
  if (['on', 'off', 'batal'].includes(choice)) {
    if (!ctx.isAdmin) return ctx.reply('❌ Perintah ini khusus admin grup.');
    votes.delete(ctx.jid);
    if (choice === 'batal') return ctx.reply('✅ Vote kick dibatalkan.');
    updateExtra(ctx.jid, { votekick: choice === 'on' });
    return ctx.reply(`Vote kick: ${choice === 'on' ? '✅ aktif' : '❌ nonaktif'}`);
  }
  if (!votekick) return ctx.reply(`Vote kick belum aktif di grup ini. Admin bisa menyalakannya dengan *${p}votekick on*.`);
  if (!ctx.botIsAdmin) return ctx.reply('❌ Bot harus jadi admin grup untuk perintah ini.');
  const running = votes.get(ctx.jid);
  const target = pickTarget(ctx, args) || running?.target;
  if (!target) return ctx.reply(`Gunakan: *${p}votekick @user*. Butuh ${VOTES_NEEDED} suara dalam 10 menit.`);
  if (target.isAdmin || isOwner(target.candidates) || isBotIdentity(ctx.sock, target.candidates)) return ctx.reply('❌ Admin, owner, dan bot tidak bisa divote.');
  // Dibandingkan lewat kunci karena data peserta dimuat ulang di tiap pesan.
  if (running && running.target.key !== target.key) return ctx.reply(`Masih ada vote untuk @${userPart(running.target.mentionJid)}. Selesaikan dulu atau minta admin ketik *${p}votekick batal*.`, { mentions: [running.target.mentionJid] });
  const state = running || votes.set(ctx.jid, { target, voters: new Set() });
  const voter = userPart(ctx.senderMember?.mentionJid || ctx.sender);
  if (voter === userPart(target.mentionJid)) return ctx.reply('❌ Kamu tidak bisa memvote diri sendiri.');
  if (state.voters.has(voter)) return ctx.reply('ℹ️ Suaramu sudah tercatat.');
  state.voters.add(voter);
  const mentions = [target.mentionJid];
  if (state.voters.size < VOTES_NEEDED) {
    return ctx.reply(`🗳️ Vote keluarkan @${userPart(target.mentionJid)}: *${state.voters.size}/${VOTES_NEEDED}*\nIkut memilih: *${p}votekick*`, { mentions });
  }
  votes.delete(ctx.jid);
  await ctx.sock.groupParticipantsUpdate(ctx.jid, [target.actionJid], 'remove');
  return ctx.reply(`🚪 @${userPart(target.mentionJid)} dikeluarkan lewat vote anggota.`, { mentions });
}

async function handleSwgc(ctx, { rest }, p) {
  const source = findMedia(ctx, ['imageMessage', 'videoMessage', 'audioMessage']);
  const quotedText = ctx.quoted?.message?.conversation || ctx.quoted?.message?.extendedTextMessage?.text || '';
  const text = rest || quotedText;
  if (!source && !text) return ctx.reply(`Gunakan: *${p}swgc <teks>* atau balas foto, video, atau audio dengan *${p}swgc [caption]*.`);
  let content = { text };
  if (source) {
    const buffer = await downloadMedia(ctx, source, 16 * 1024 * 1024);
    const { mimetype } = source.media;
    content = {
      imageMessage: { image: buffer, caption: rest },
      videoMessage: { video: buffer, caption: rest },
      audioMessage: { audio: buffer, mimetype, ptt: true }
    }[source.type];
  }
  await ctx.sock.sendMessage(ctx.jid, content, { groupStatus: true });
  return ctx.reply('✅ Status grup dikirim.');
}

async function handleCheckMembers(ctx) {
  const counts = new Map();
  for (const member of ctx.participants) {
    const phone = phoneOf(participantCandidates(member));
    const label = !phone ? 'Nomor disembunyikan' : phone.startsWith('62') ? 'Indonesia (+62)' : 'Luar negeri';
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const admins = ctx.participants.filter(isParticipantAdmin).length;
  return ctx.reply(`*👥 Cek Member*\nTotal: *${ctx.participants.length}*\nAdmin: ${admins}\n\n${[...counts].map(([label, count]) => `• ${label}: ${count}`).join('\n')}`);
}

async function handleDraw(ctx, { args }) {
  const members = ctx.participants.filter((member) => !isBotIdentity(ctx.sock, participantCandidates(member)));
  const count = Math.min(Math.max(1, Number.parseInt(args[0], 10) || 1), 20, members.length);
  const winners = shuffle(members).slice(0, count).map((member) => resolveMember([member], [participantJid(member)]).mentionJid);
  return ctx.reply(`🎲 *Hasil undian*\n\n${winners.map((jid, i) => `${i + 1}. @${userPart(jid)}`).join('\n')}`, { mentions: winners });
}

async function handleWelcomeTest(ctx, { cmd }, p) {
  const kind = cmd.slice(3);
  if (!getGroupSettings(ctx.jid)[kind].enabled) return ctx.reply(`Fitur ini belum aktif. Nyalakan dulu dengan *${p}${kind} on*.`);
  return ctx.plugins.groupWelcome.onGroupParticipants({
    sock: ctx.sock,
    logger: ctx.logger,
    groupJid: ctx.jid,
    action: kind === 'welcome' ? 'add' : 'remove',
    participants: [ctx.senderMember?.participant || { id: ctx.sender }],
    groupMetadata: ctx.groupMetadata
  });
}

async function runCommand(ctx, parsed) {
  const p = config.bot.prefix;
  const { cmd } = parsed;
  // Undian, cek member, dan vote boleh untuk semua member.
  if (!ctx.isAdmin && !['votekick', 'undi', 'cekmember'].includes(cmd)) return ctx.reply('❌ Perintah ini khusus admin grup.');
  if (TOGGLES[cmd]) return handleToggle(ctx, parsed, p);
  const handlers = { autoreply: handleAutoReply, votekick: handleVoteKick, undi: handleDraw, cekmember: handleCheckMembers, teswelcome: handleWelcomeTest, tesgoodbye: handleWelcomeTest, swgc: handleSwgc };
  return handlers[cmd](ctx, parsed, p);
}

async function punishCoup({ sock, groupJid, action, author, participants, groupMetadata }, previousAdmins) {
  const members = groupMetadata?.participants || [];
  const actor = resolveMember(members, [author]);
  if (!actor || isOwner(actor.candidates) || isBotIdentity(sock, actor.candidates)) return;
  if ([groupMetadata.owner, groupMetadata.ownerPn].some((creator) => actor.candidates.some((id) => sameUser(id, creator)))) return;
  if (isTrusted(getGroupSettings(groupJid), actor.candidates)) return;
  const victims = participants.filter((member) => {
    const ids = [participantJid(member), ...participantCandidates(member)];
    if (ids.some((id) => actor.candidates.some((other) => sameUser(id, other)))) return false;
    return action === 'demote' || ids.some((id) => previousAdmins?.has(id));
  });
  if (!victims.length) return;
  await sock.groupParticipantsUpdate(groupJid, [actor.actionJid], 'demote');
  if (action === 'demote') await sock.groupParticipantsUpdate(groupJid, victims.map(participantJid), 'promote');
  await sock.sendMessage(groupJid, {
    text: `🛡️ *Anti kudeta*\n@${userPart(actor.mentionJid)} diturunkan karena ${action === 'demote' ? 'menurunkan admin lain. Admin tersebut sudah dikembalikan.' : 'mengeluarkan admin lain.'}`,
    mentions: [actor.mentionJid]
  });
}

async function rejectForeign({ sock, groupJid, author, participants, groupMetadata }, allowed) {
  for (const member of participants) {
    const jid = participantJid(member);
    const found = resolveMember(groupMetadata?.participants, [jid]) || resolveMember([member], [jid]);
    const ids = found?.candidates || [jid];
    // Ditambahkan atau disetujui admin: biarkan masuk.
    if (author && !ids.some((id) => sameUser(id, author))) continue;
    if (isOwner(ids) || !isForeign(phoneOf(ids), allowed)) continue;
    await sock.groupParticipantsUpdate(groupJid, [found?.actionJid || jid], 'remove');
    await sock.sendMessage(groupJid, { text: `🌐 @${userPart(jid)} dikeluarkan: kode negaranya tidak diizinkan di grup ini.`, mentions: [jid] });
  }
}

export default {
  name: 'groupExtra',
  description: 'Penjaga grup tambahan, balasan otomatis, vote kick, undian, dan status grup.',
  commands: [...COMMANDS],

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    const isCommand = parsed && COMMANDS.has(parsed.cmd);
    if (!ctx.isGroup) {
      if (!isCommand) return false;
      await ctx.sendText('ℹ️ Perintah ini hanya untuk grup.');
      return true;
    }
    const extra = getExtra(ctx.jid);
    if (extra.antikudeta) rememberAdmins(ctx.jid, ctx.participants || []);
    if (!ctx.senderIsBot && (await guard(ctx, extra))) return true;
    if (isCommand) {
      try {
        await runCommand(ctx, parsed);
      } catch (error) {
        ctx.logger?.warn?.({ cmd: parsed.cmd, error: error.message }, 'Fitur grup gagal');
        await ctx.reply(`❌ ${truncate(error.message, 160)}`);
      }
      return true;
    }
    if (!ctx.senderIsBot) checkSound(ctx, extra);
    if (ctx.senderIsBot || ctx.guardOnly || parsed) return false;
    if (extra.autosticker && !isFeatureClosed(ctx, 'autosticker') && !isFeatureClosed(ctx, 'sticker')) await autoSticker(ctx);
    return isFeatureClosed(ctx, 'autoreply') ? false : autoReply(ctx, extra.autoreply);
  },

  async onGroupParticipants(event) {
    const { sock, groupJid, action, participants, groupMetadata } = event;
    const extra = getExtra(groupJid);
    const members = groupMetadata?.participants || [];
    const previousAdmins = knownAdmins.get(groupJid);
    if (extra.antikudeta) rememberAdmins(groupJid, members);
    if (extra.notifgrup && (action === 'promote' || action === 'demote')) {
      const mentions = participants.map((member) => resolveMember(members, [participantJid(member)])?.mentionJid || participantJid(member));
      await sock.sendMessage(groupJid, { text: `${action === 'promote' ? '⬆️ Admin baru' : '⬇️ Bukan admin lagi'}: ${mentions.map((jid) => `@${userPart(jid)}`).join(' ')}`, mentions });
    }
    if (!isBotGroupAdmin(members, collectBotIds(sock))) return;
    if (extra.antifake && action === 'add') await rejectForeign(event, extra.antifakeAllow);
    if (extra.antikudeta && (action === 'demote' || action === 'remove') && event.author) await punishCoup(event, previousAdmins);
  }
};
