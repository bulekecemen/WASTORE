import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../config.js';
import { formatUptime, truncate } from '../helpers.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import AkszaynBuilder from '../lib/akszyn-builder.js';

const { AIRich, Toolkit } = AkszaynBuilder;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER_ANIMATION = path.resolve(__dirname, '../../assets/owner-card.mp4');
const ANIMATION_DURATION = 5;

const ALIASES = new Set(['owner', 'creator', 'dev', 'developer']);

const TITLES = ['👑 *INFORMASI OWNER*', '👑 *KONTAK OWNER*', '👑 *OWNER BOT*'];
const TAGS = [
  'Punya kendala, request fitur, atau tertarik sewa/beli bot? Langsung chat owner ya!',
  'Butuh bantuan? Hubungi owner lewat tombol di bawah.',
  'Ada pertanyaan, bug, atau kerja sama? Owner siap membantu.',
  'Jangan ragu chat owner kalau ada kendala saat order.'
];
const NOTES = [
  'Fast response ✅',
  'Online & aktif 🟢',
  'Siap membantu 🚀',
  'Balas secepatnya ⚡'
];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

let animationCache = { sock: null, url: null, size: 0 };

async function uploadOwnerAnimation(sock) {
  if (animationCache.sock === sock && animationCache.url) return animationCache;
  const buffer = fs.readFileSync(OWNER_ANIMATION);
  const url = await Toolkit.resolveMedia(sock, buffer, 'video');
  if (!url) throw new Error('Gagal upload animasi owner');
  animationCache = { sock, url, size: buffer.length };
  return animationCache;
}

function parseOwnerCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (ALIASES.has(lower)) return true;
  const prefixes = groupCommandPrefixes();
  for (const prefix of prefixes) {
    if (!lower.startsWith(prefix.toLowerCase())) continue;
    const rest = lower.slice(prefix.length).trim();
    const cmd = rest.split(/\s+/)[0];
    if (ALIASES.has(cmd)) return true;
  }
  return false;
}

export function buildOwnerCard({ numbers = config.owner.numbers, name = config.owner.name, botName = config.bot.name } = {}) {
  const list = (numbers || []).map((n) => String(n).replace(/\D/g, '')).filter(Boolean);
  const cleanNumber = list.length ? pick(list) : '';
  const ownerName = truncate(name || 'Owner', 30);
  const safeBotName = botName || 'AKSZYN STORE';

  const body = [
    pick(TITLES),
    '',
    `▸ Nama : *${ownerName}*`,
    `▸ Bot : *${safeBotName}*`,
    `▸ Nomor : ${cleanNumber ? `https://wa.me/${cleanNumber}` : '-'}`,
    `▸ Status : ${pick(NOTES)}`,
    `▸ Uptime : ${formatUptime(process.uptime())}`,
    '',
    `_${pick(TAGS)}_`
  ].join('\n');

  return {
    cleanNumber,
    ownerName,
    body,
    footer: `© ${safeBotName} • ${ownerName}`,
    urlButtons: cleanNumber
      ? [{ text: '💬 Chat Owner', url: `https://wa.me/${cleanNumber}` }]
      : []
  };
}

async function profilePic(sock, jid) {
  if (!sock || typeof sock.profilePictureUrl !== 'function' || !jid) return null;
  try {
    return (await sock.profilePictureUrl(jid, 'image')) || null;
  } catch {
    return null;
  }
}

async function sendRichOwner(ctx) {
  const list = (config.owner.numbers || []).map((n) => String(n).replace(/\D/g, '')).filter(Boolean);
  if (!list.length) throw new Error('OWNER_NUMBERS kosong');
  const cleanNumber = pick(list);
  const ownerJid = `${cleanNumber}@s.whatsapp.net`;
  const botName = config.bot?.name || 'AKSZYN STORE';
  const rawOwnerName = config.owner?.name || 'Owner';

  const ownerAvatar = await profilePic(ctx.sock, ownerJid);
  const media = await uploadOwnerAnimation(ctx.sock);

  const botRuntime = formatUptime(process.uptime());
  const footer = `© ${botName} • Dikembangkan dengan ❤️ oleh ${rawOwnerName}`;
  const note = pick(NOTES);

  const infoText =
    `${pick(TITLES)}\n\n` +
    `▸ Nama — *[${rawOwnerName}](https://wa.me/${cleanNumber})*\n` +
    `▸ Peran — *Lead Developer*\n` +
    `▸ Bot — *${botName}*\n` +
    `▸ Nomor — wa.me/${cleanNumber}\n` +
    `▸ Status — ${note}\n` +
    `▸ Runtime — ${botRuntime}\n\n` +
    `_${pick(TAGS)}_\n\n` +
    footer;

  const rich = new AIRich(ctx.sock)
    .setTitle('👑 OWNER INFORMATION')
    .setSubtitle(`@${cleanNumber}`)
    .setFooter(botName)
    .addVideo(
      {
        url: media.url,
        mime_type: 'video/mp4',
        file_length: media.size,
        duration: ANIMATION_DURATION
      },
      { autoFill: false }
    )
    .addCompact({
      title: rawOwnerName,
      subtitle: `Lead Developer • ${botName}`,
      secondary_subtitle: `${note} • Runtime ${botRuntime}`,
      entity_id: cleanNumber,
      entity_url: `https://wa.me/${cleanNumber}`,
      entity_type: 'PERSON',
      action_type: 'MESSAGE',
      is_verified: true,
      ...(ownerAvatar ? { image: ownerAvatar } : {})
    })
    .addText(infoText)
    .addFooterAction({
      text: `💬 Chat Langsung ke ${rawOwnerName}`,
      url: `https://wa.me/${cleanNumber}`
    })
    .addMetadata(footer);

  rich.addSuggest(['menu', 'ping', 'script', 'donasi']);

  await rich.send(ctx.jid, { quoted: ctx.message, mentions: [ownerJid] });
  return { cleanNumber, ownerJid, rawOwnerName, botName };
}

export default {
  name: 'owner',
  description: 'Tampilkan kontak owner dengan kartu AIRich AKSZYN. Prefix: . * ? ! $ # / atau prefix bot.',

  async onMessage(ctx, { text }) {
    if (!parseOwnerCommand(text)) return false;

    try {
      await sendRichOwner(ctx);
      return true;
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'Kartu AIRich owner gagal, pakai teks biasa');
      const card = buildOwnerCard();
      await ctx.sendButtons({
        title: '👑 Owner',
        body: card.body,
        footer: card.footer,
        urlButtons: card.urlButtons,
        buttons: [
          { id: 'menu:help', text: '❓ Bantuan' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return true;
    }
  }
};
