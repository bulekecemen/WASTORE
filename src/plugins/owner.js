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
const TIPS = [
  'Ketik {p}menu untuk buka katalog dan layanan',
  'Ketik {p}owner untuk menghubungi owner',
  'Ketik {p}topup untuk isi saldo',
  'Ketik {p}riwayat untuk cek pesanan',
  'Ketik {p}cari <kata> untuk cari produk'
];

const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// GIF biasa ala WhatsApp: video mp4 tanpa suara dengan gifPlayback true.
async function sendGifBubble(ctx, caption) {
  const video = fs.readFileSync(OWNER_ANIMATION);
  await ctx.sock.sendMessage(ctx.jid, { video, gifPlayback: true, caption }, { quoted: ctx.message });
}

export function wibNow(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
      .formatToParts(now)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value])
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const weekday = DAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return {
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
    date: `${weekday}, ${day} ${MONTHS[month - 1]} ${year}`
  };
}

function formatRuntimeShort(seconds = process.uptime()) {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days) return `${days}hr ${hours}jm`;
  if (hours) return `${hours}jm ${mins}mn`;
  return `${mins}mn ${secs}dt`;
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

async function sendOwnerCard(ctx) {
  const card = buildOwnerCard();
  const prefix = config.bot?.prefix || '!';
  const botNumber = String(ctx.sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
  const urlButtons = [...(card.urlButtons || [])];
  if (botNumber) {
    urlButtons.push({ text: '\u2630 Buka Menu', url: `https://wa.me/${botNumber}?text=${encodeURIComponent(`${prefix}menu`)}` });
  }
  try {
    await sendGifBubble(ctx, card.body);
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'GIF owner gagal dikirim');
    await ctx.sendText(card.body);
  }
  await ctx.sendButtons({
    title: '\u{1F451} Owner',
    body: `Tekan tombol di bawah untuk menghubungi *${card.ownerName}*.`,
    footer: card.footer,
    urlButtons,
    buttons: [
      { id: 'menu:help', text: '\u2753 Bantuan' },
      { id: 'menu:home', text: '\u{1F3E0} Menu' }
    ]
  });
  return card;
}

export default {
  name: 'owner',
  description: 'Tampilkan kontak owner dengan GIF dan tombol. Prefix: . * ? ! $ # / atau prefix bot.',

  async onMessage(ctx, { text }) {
    if (!parseOwnerCommand(text)) return false;

    await sendOwnerCard(ctx);
    return true;
  }
};
