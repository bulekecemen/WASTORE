import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../config.js';
import { formatUptime, truncate } from '../helpers.js';
import { groupCommandPrefixes } from '../services/groupStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OWNER_ANIMATION = path.resolve(__dirname, '../../assets/owner-card.mp4');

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

async function sendGifBubble(ctx, caption) {
  const video = fs.readFileSync(OWNER_ANIMATION);
  await ctx.sock.sendMessage(ctx.jid, { video, gifPlayback: true, caption }, { quoted: ctx.message });
}

async function sendOwnerCard(ctx) {
  const card = buildOwnerCard();
  let gifSent = false;

  try {
    await sendGifBubble(ctx, card.body);
    gifSent = true;
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'GIF owner gagal dikirim, pakai teks');
  }

  if (!gifSent) {
    await ctx.sendText(card.body);
  }

  await ctx.sendButtons({
    title: '👑 Owner',
    body: `Tekan tombol di bawah untuk menghubungi *${card.ownerName}*.`,
    footer: card.footer,
    urlButtons: card.urlButtons,
    buttons: [
      { id: 'menu:help', text: '❓ Bantuan' },
      { id: 'menu:home', text: '🏠 Menu' }
    ]
  });
}

export default {
  name: 'owner',
  description: 'Tampilkan kontak owner dengan GIF dan tombol. Prefix: . * ? ! $ # / atau prefix bot.',

  async onMessage(ctx, { text }) {
    if (!parseOwnerCommand(text)) return false;

    try {
      await sendOwnerCard(ctx);
    } catch (error) {
      ctx.logger?.error?.({ error: error.message }, 'Gagal kirim kartu owner');
      const card = buildOwnerCard();
      await ctx.sendText(card.body);
    }
    return true;
  }
};
