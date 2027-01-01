import crypto from 'node:crypto';
import config from '../../config.js';
import { userJidOf } from '../helpers.js';
import { getDatabase } from '../migrasi/compat/lib/database.js';
import { parseGroupCommand, resolveMember, userPart } from '../services/groupStore.js';
import { renderProfileCard } from '../services/profileCard.js';
import { fetchAvatar } from '../services/welcomeCard.js';

/** Kartu profil, peringkat pemain, dan kode undangan (referral). */

const COMMANDS = new Set(['profil', 'podium', 'referral']);
const EXP_PER_LEVEL = 10_000;
const REFERRAL_KOIN = 1000;
const MAX_INVITES = 50;
const number = (value) => Number(value || 0).toLocaleString('id-ID');
const levelOf = (exp) => Math.floor(Number(exp || 0) / EXP_PER_LEVEL) + 1;

function targetJid(ctx) {
  const jid = ctx.quoted?.sender || ctx.mentionedJids?.[0];
  if (!jid) return userJidOf(ctx);
  return resolveMember(ctx.participants, [jid])?.mentionJid || jid;
}

async function showProfile(ctx) {
  const jid = targetJid(ctx);
  const user = getDatabase().getUser(jid) || {};
  const own = userPart(jid) === userPart(userJidOf(ctx));
  const known = user.name && user.name !== 'Unknown' ? user.name : '';
  const name = known || (own && ctx.message?.pushName) || 'Member';
  const exp = Number(user.exp || 0);
  const inLevel = exp % EXP_PER_LEVEL;
  const energy = user.energi === -1 ? 'Tanpa batas' : number(user.energi ?? 25);
  const koin = user.koin === -1 ? 'Tanpa batas' : number(user.koin);
  const caption = `*👤 Profil*\nNama: *${name}*\nLevel: *${levelOf(exp)}* (${number(exp)} exp)\nKoin: ${koin}\nEnergi: ${energy}\nUndangan: ${number(user.referral?.count)}`;
  const card = await renderProfileCard({
    name,
    level: levelOf(exp),
    progress: inLevel / EXP_PER_LEVEL,
    expText: `${number(inLevel)} / ${number(EXP_PER_LEVEL)} exp`,
    stats: [['Koin', koin], ['Energi', energy], ['Undangan', number(user.referral?.count)]],
    avatar: await fetchAvatar(ctx.sock, [jid])
  }).catch((error) => {
    ctx.logger?.warn?.({ error: error.message }, 'Kartu profil gagal dibuat');
    return null;
  });
  return card ? ctx.sendImage(card, caption) : ctx.sendText(caption);
}

function showPodium(ctx, [kind = '']) {
  const field = kind.toLowerCase() === 'koin' ? 'koin' : 'exp';
  const top = getDatabase().getTopUsers(field, 10).filter((user) => Number(user[field]) > 0);
  if (!top.length) return ctx.sendText('ℹ️ Belum ada pemain di peringkat.');
  const lines = top.map((user, i) => {
    const id = String(user.number || user.jid || '');
    // Nomor disamarkan karena peringkat bisa dilihat siapa saja.
    const name = user.name && user.name !== 'Unknown' ? user.name : `${id.slice(0, 4)}****${id.slice(-3)}`;
    return `${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} *${name}*: ${field === 'koin' ? `${number(user.koin)} koin` : `level ${levelOf(user.exp)} (${number(user.exp)} exp)`}`;
  });
  return ctx.sendText(`*🏆 Podium ${field === 'koin' ? 'Koin' : 'Level'}*\n\n${lines.join('\n')}\n\nLihat juga: *${config.bot.prefix}podium ${field === 'koin' ? 'level' : 'koin'}*`);
}

function handleReferral(ctx, [input = '']) {
  const store = getDatabase();
  const jid = userJidOf(ctx);
  const user = store.getUser(jid) || store.setUser(jid);
  if (!user) return ctx.sendText('❌ Nomormu tidak bisa dikenali. Coba dari chat pribadi.');
  const mine = { code: '', count: 0, usedBy: '', ...(user.referral || {}) };
  if (!mine.code) {
    mine.code = crypto.randomBytes(4).toString('hex').toUpperCase();
    store.setUser(jid, { referral: mine });
  }
  const p = config.bot.prefix;
  if (!input) return ctx.sendText(`*🎁 Kode undangan*\nKodemu: *${mine.code}*\nSudah dipakai: ${mine.count} orang\n\nTeman mengetik *${p}referral ${mine.code}*, lalu kalian berdua mendapat *${number(REFERRAL_KOIN)} koin*.`);
  if (mine.usedBy) return ctx.sendText('ℹ️ Kamu sudah pernah memakai kode undangan.');
  const code = input.toUpperCase();
  if (code === mine.code) return ctx.sendText('❌ Tidak bisa memakai kode sendiri.');
  const inviter = Object.values(store.getAllUsers()).find((item) => item.referral?.code === code);
  if (!inviter) return ctx.sendText('❌ Kode tidak ditemukan. Periksa lagi hurufnya.');
  // Dua orang tidak bisa saling memakai kode.
  if (inviter.referral.usedBy === mine.code) return ctx.sendText('❌ Orang itu sudah memakai kodemu.');
  if (inviter.referral.count >= MAX_INVITES) return ctx.sendText('❌ Kode ini sudah mencapai batas pemakaian.');
  const inviterJid = `${inviter.number}@s.whatsapp.net`;
  store.setUser(jid, { referral: { ...mine, usedBy: code } });
  store.setUser(inviterJid, { referral: { ...inviter.referral, count: inviter.referral.count + 1 } });
  store.updateKoin(jid, REFERRAL_KOIN);
  store.updateKoin(inviterJid, REFERRAL_KOIN);
  return ctx.sendText(`✅ Kode diterima. Kamu dan pengundangmu mendapat *${number(REFERRAL_KOIN)} koin*.`);
}

const HANDLERS = { profil: showProfile, podium: showPodium, referral: handleReferral };

export default {
  name: 'profile',
  description: 'Profil pemain, podium, dan referral.',
  commands: [...COMMANDS],

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    if (!parsed || !COMMANDS.has(parsed.cmd)) return false;
    await HANDLERS[parsed.cmd](ctx, parsed.args);
    return true;
  }
};
