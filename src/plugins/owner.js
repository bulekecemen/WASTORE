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

let animationCache = { sock: null, url: null, size: 0 };
const ownerLiveTimers = new Map();

async function uploadOwnerAnimation(sock) {
  if (animationCache.sock === sock && animationCache.url) return animationCache;
  const buffer = fs.readFileSync(OWNER_ANIMATION);
  const url = await Toolkit.resolveMedia(sock, buffer, 'video');
  if (!url) throw new Error('Gagal upload animasi owner');
  animationCache = { sock, url, size: buffer.length };
  return animationCache;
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

async function profilePic(sock, jid) {
  if (!sock || typeof sock.profilePictureUrl !== 'function' || !jid) return null;
  try {
    return (await sock.profilePictureUrl(jid, 'image')) || null;
  } catch {
    return null;
  }
}

function stopOwnerLive(jid) {
  const entry = ownerLiveTimers.get(jid);
  if (!entry) return;
  clearInterval(entry.timer);
  ownerLiveTimers.delete(jid);
}

function ownerView(session, tick = 0) {
  const {
    cleanNumber, rawOwnerName, botName, title, tag, note, featureCount, isGroup, botNumber, prefix
  } = session;
  const runtime = formatRuntimeShort(process.uptime());
  const runtimeLong = formatUptime(process.uptime());
  const clock = wibNow();
  const tip = TIPS[tick % TIPS.length].replaceAll('{p}', prefix);
  const menuUrl = botNumber
    ? `https://wa.me/${botNumber}?text=${encodeURIComponent(prefix + 'menu')}`
    : `https://wa.me/${cleanNumber}`;

  const infoText =
    `${title}\n` +
    `👋 Halo, ${rawOwnerName}! Mau dibantu apa hari ini?\n\n` +
    `▸ Nama — *[${rawOwnerName}](https://wa.me/${cleanNumber})*\n` +
    `▸ Peran — *Lead Developer*\n` +
    `▸ Bot — *${botName}*\n` +
    `▸ Nomor — wa.me/${cleanNumber}\n` +
    `▸ Status — ${note}\n` +
    `▸ Runtime — ${runtimeLong}`;

  const table = [
    ['STATUS', 'MODE'],
    [`👑 ${rawOwnerName}`, isGroup ? '👥 Grup' : '👤 Pribadi'],
    ['TOTAL FITUR', 'RUNTIME'],
    [`${featureCount} fitur`, runtime]
  ];

  return {
    runtime,
    infoText,
    table,
    clockText: `🕒 *${clock.time}*  •  ${clock.date}`,
    tipText: `💡 ${tip}`,
    footerText:
      `Tap ☰ *BUKA MENU* di tombol bawah, atau ketik ${prefix}menu\n` +
      `_${tag}_\n\n` +
      `✦ By ${rawOwnerName} • ${botName}`,
    menuUrl,
    tip
  };
}

// Satu builder dipakai ulang agar response_id tetap sama saat edit (live update).
export function createOwnerRich(sock, session) {
  const {
    cleanNumber, rawOwnerName, botName, note, ownerAvatar, media
  } = session;
  const view = ownerView(session, 0);

  const rich = new AIRich(sock, { dynamic: false })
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
      { autoFill: false, id: 'owner-video' }
    )
    .addText(view.infoText, { id: 'owner-info' })
    .addTable(view.table, { id: 'owner-table' })
    .addText(view.clockText, { id: 'owner-clock' })
    .addText(view.tipText, { id: 'owner-tip' })
    .addText(view.footerText, { id: 'owner-footer' })
    .addFooterAction({ text: '☰ BUKA MENU', url: view.menuUrl }, { id: 'owner-action' });

  if (ownerAvatar) {
    rich.addCompact({
      title: rawOwnerName,
      subtitle: `Lead Developer • ${botName}`,
      secondary_subtitle: `${note} • Runtime ${view.runtime}`,
      entity_id: cleanNumber,
      entity_url: `https://wa.me/${cleanNumber}`,
      entity_type: 'PERSON',
      action_type: 'MESSAGE',
      is_verified: true,
      image: ownerAvatar
    }, { id: 'owner-compact' });
  }

  rich.addSuggest(['menu', 'ping', 'script', 'donasi'], { id: 'owner-suggest' });
  return rich;
}

export function updateOwnerRich(rich, session, tick = 1) {
  const view = ownerView(session, tick);
  rich
    .addText(view.infoText, { id: 'owner-info', replace: 'owner-info' })
    .addTable(view.table, { id: 'owner-table', replace: 'owner-table' })
    .addText(view.clockText, { id: 'owner-clock', replace: 'owner-clock' })
    .addText(view.tipText, { id: 'owner-tip', replace: 'owner-tip' });
  return view;
}

function startOwnerLive(ctx, jid, messageId, session, rich) {
  stopOwnerLive(jid);
  const refreshMs = Math.max(2000, config.owner?.card?.refreshMs || 4000);
  const liveMs = Math.max(refreshMs, config.owner?.card?.liveMs || 300000);
  const startedAt = Date.now();
  let tick = 1;
  let failures = 0;

  const timer = setInterval(async () => {
    if (Date.now() - startedAt >= liveMs) {
      stopOwnerLive(jid);
      return;
    }
    try {
      updateOwnerRich(rich, session, tick++);
      const fresh = await rich.build(jid);
      await rich.sendEdit(jid, messageId, { msg: fresh.message });
      failures = 0;
    } catch (error) {
      failures += 1;
      ctx.logger?.warn?.({ error: error.message, code: error.code }, 'Update kartu owner gagal');
      if (failures >= 3) stopOwnerLive(jid);
    }
  }, refreshMs);

  if (typeof timer.unref === 'function') timer.unref();
  ownerLiveTimers.set(jid, { timer, messageId, startedAt });
}

async function sendRichOwner(ctx) {
  const list = (config.owner.numbers || []).map((n) => String(n).replace(/\D/g, '')).filter(Boolean);
  if (!list.length) throw new Error('OWNER_NUMBERS kosong');
  const cleanNumber = pick(list);
  const ownerJid = `${cleanNumber}@s.whatsapp.net`;
  const botName = config.bot?.name || 'AKSZYN STORE';
  const rawOwnerName = config.owner?.name || 'Owner';
  const prefix = config.bot?.prefix || '!';

  const ownerAvatar = await profilePic(ctx.sock, ownerJid);
  const media = await uploadOwnerAnimation(ctx.sock);
  const botNumber = String(ctx.sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');

  const session = {
    cleanNumber,
    ownerJid,
    rawOwnerName,
    botName,
    title: pick(TITLES),
    tag: pick(TAGS),
    note: pick(NOTES),
    ownerAvatar,
    media,
    featureCount: Object.keys(ctx.plugins || {}).length,
    isGroup: !!ctx.isGroup,
    botNumber,
    prefix
  };

  const rich = createOwnerRich(ctx.sock, session);
  const msg = await rich.send(ctx.jid, { quoted: ctx.message, mentions: [ownerJid] });
  if (msg?.key?.id) startOwnerLive(ctx, ctx.jid, msg.key.id, session, rich);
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
