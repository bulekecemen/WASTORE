import config from '../../config.js';
import { formatUptime, truncate } from '../helpers.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import AkszaynBuilder from '../lib/akszyn-builder.js';

const { AIRich } = AkszaynBuilder;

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
  const botJid = [ctx.sock?.user?.id, ctx.sock?.user?.lid].find(Boolean);
  const botAvatar = (await profilePic(ctx.sock, botJid)) || ownerAvatar;

  const botRuntime = formatUptime(process.uptime());
  const footer = `© ${botName} • Dikembangkan dengan ❤️ oleh ${rawOwnerName}`;

  const infoText =
    `${pick(TITLES)}\n\n` +
    `▸ Nama — *[${rawOwnerName}](https://wa.me/${cleanNumber})*\n` +
    `▸ Bot — *${botName}*\n` +
    `▸ Status — ${pick(NOTES)}\n` +
    `▸ Runtime — ${botRuntime}\n\n` +
    `_${pick(TAGS)}_\n\n` +
    footer;

  const productOwner = {
    title: rawOwnerName,
    brand: 'Lead Developer',
    price: 'Owner Contact',
    sale_price: 'Available',
    url: `https://wa.me/${cleanNumber}`
  };
  if (ownerAvatar) productOwner.image = ownerAvatar;

  const productBot = {
    title: botName,
    brand: 'Official Bot',
    price: 'Active System',
    sale_price: `Node ${process.version}`,
    url: 'https://whatsapp.com'
  };
  if (botAvatar) productBot.image = botAvatar;

  const rich = new AIRich(ctx.sock)
    .setTitle('👑 OWNER INFORMATION')
    .setSubtitle(`@${cleanNumber}`)
    .setFooter(botName)
    .addProduct([productOwner, productBot])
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
