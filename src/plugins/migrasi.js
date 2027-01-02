/**
 * Jembatan perintah hasil migrasi (format plugin sumber) ke pipeline bot ini.
 * Dimuat di bot utama dan bot instance.
 */
import config from '../../config.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import { IZIN_PEMILIK_JADIBOT } from '../services/jadibot/izinPemilik.js';
import { isFeatureClosed } from '../services/maintenanceFitur.js';
import sourceConfig from '../migrasi/adapters/config.js';
import { createMessage } from '../migrasi/adapters/message.js';
import { getDatabase } from '../migrasi/compat/lib/database.js';
import { getMigrasiPlugin, loadMigrasiPlugins, getMigrasiPlugins } from '../migrasi/loader.js';
import { getSession } from '../migrasi/compat/lib/game-data.js';

const cooldowns = new Map();

function parseCommand(rawText) {
  const trimmed = String(rawText || '').trim();
  const prefix = config.bot.prefix;
  const prefixes = groupCommandPrefixes(prefix);
  const matched = prefixes.find((item) => trimmed.startsWith(item));
  if (!matched) return null;
  const rest = trimmed.slice(matched.length).trim();
  if (!rest) return null;
  const match = /^([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(rest);
  if (!match) return null;
  const text = (match[2] || '').trim();
  return {
    prefix,
    command: match[1].toLowerCase(),
    text,
    args: text ? text.split(/\s+/) : []
  };
}

async function sendSafe(ctx, text) {
  if (typeof ctx.reply === 'function') return ctx.reply(text);
  try {
    return await ctx.sock?.sendMessage(ctx.jid, { text }, { quoted: ctx.message });
  } catch {
    return null;
  }
}

function friendlyError(parsed, ctx, error) {
  const message = String(error?.message || '');
  if (/belum tersedia|belum dipasang|belum dikonfigurasi|butuh API|dependensi/i.test(message)) {
    return `⚠️ Fitur *${parsed.prefix}${parsed.command}* belum tersedia di bot ini: ${message.replace(/^Fitur migrasi\s*/i, '')}`.slice(0, 1000);
  }
  return `⚠️ Perintah *${parsed.prefix}${parsed.command}* gagal dijalankan. Coba lagi nanti atau hubungi owner bot.`;
}

/** Syarat akses dari config plugin. Mengembalikan alasan penolakan atau null. */
export function accessDenied(pluginConfig, ctx) {
  if (pluginConfig.isOwner && !ctx.isOwner) return '❌ Perintah ini khusus owner.';
  // Penyewa adalah owner di jadibotnya, tetapi bukan owner server. Berlaku juga untuk owner utama di chat
  // jadibot, karena jawabannya ikut terlihat oleh pemilik nomor itu.
  if (pluginConfig.isOwner && ctx.isInstance && !IZIN_PEMILIK_JADIBOT.has(String(pluginConfig.name).toLowerCase())) return '❌ Perintah ini khusus bot utama.';
  if (pluginConfig.isGroup && !ctx.isGroup) return '❌ Perintah ini hanya untuk grup.';
  if (pluginConfig.isPrivate && ctx.isGroup) return '❌ Perintah ini hanya untuk chat pribadi.';
  if (pluginConfig.isAdmin && ctx.isGroup && !ctx.isAdmin && !ctx.isOwner) return '❌ Perintah ini khusus admin grup.';
  if (pluginConfig.isBotAdmin && ctx.isGroup && !ctx.botIsAdmin) return '❌ Jadikan bot admin grup dulu.';
  return null;
}

/** Plugin sumber menganggap data pengguna dan grup sudah ada saat handler jalan. */
function prepareDatabase(ctx, sender) {
  const db = getDatabase();
  if (!db.getUser(sender)) db.setUser(sender, { name: ctx.message?.pushName });
  if (ctx.isGroup && !db.getGroup(ctx.jid)) db.setGroup(ctx.jid, { name: ctx.groupMetadata?.subject || '' });
  return db;
}

/** Plugin yang menyimpan sesi jawabannya sendiri, bukan lewat game-data. */
const OWN_SESSION_PLUGINS = ['daftar', 'tembak', 'suitpvp', 'dungeon', 'kyubigame', 'sulap', 'confess'];

/** Teruskan pesan biasa ke plugin yang sedang menunggu jawaban di chat ini. */
async function handleAnswer(ctx, rawText) {
  if (!rawText) return false;
  const session = getSession(ctx.jid);
  const gameType = String(session?.gameType || '').toLowerCase();
  const candidates = [
    session && getMigrasiPlugins().find((item) => item.answerHandler && String(item.config.name).toLowerCase() === gameType),
    ...OWN_SESSION_PLUGINS.map((name) => getMigrasiPlugin(name))
  ].filter((plugin) => typeof plugin?.answerHandler === 'function' && !isFeatureClosed(ctx, plugin.config.name));
  if (!candidates.length) return false;
  const m = createMessage(ctx, { command: '', prefix: config.bot.prefix, text: rawText, args: rawText.split(/\s+/) });
  m.body = rawText;
  for (const plugin of candidates) {
    try {
      if (await plugin.answerHandler(m, m.sock)) return true;
    } catch (error) {
      console.warn(`[migrasi] jawaban ${plugin.config.name} gagal: ${error.message}`);
    }
  }
  return false;
}

export default {
  name: 'migrasi',
  description: 'Perintah tambahan hasil migrasi fitur bot (format plugin adaptor).',

  async init() {
    await loadMigrasiPlugins();
  },

  async onMessage(ctx, { text }) {
    await loadMigrasiPlugins();
    const parsed = parseCommand(text);
    if (!parsed) {
      return handleAnswer(ctx, String(text || '').trim());
    }
    const plugin = getMigrasiPlugin(parsed.command);
    if (!plugin) return false;
    const denied = accessDenied(plugin.config, ctx);
    if (denied) {
      await sendSafe(ctx, denied);
      return true;
    }

    const senderKey = ctx.sender || ctx.userJid || ctx.jid;
    const cooldownMs = Number(plugin.config.cooldown || 0) * 1000;
    if (cooldownMs > 0) {
      const key = `${senderKey}:${plugin.config.name}`;
      const now = Date.now();
      const last = cooldowns.get(key) || 0;
      if (now - last < cooldownMs) {
        await sendSafe(ctx, '⏳ Tunggu sebentar sebelum memakai perintah ini lagi.');
        return true;
      }
      cooldowns.set(key, now);
      if (cooldowns.size > 2000) {
        for (const [entryKey, at] of cooldowns.entries()) {
          if (now - at > 10 * 60_000) cooldowns.delete(entryKey);
        }
      }
    }

    const m = createMessage(ctx, parsed);
    try {
      await plugin.handler(m, {
        sock: m.sock,
        conn: m.sock,
        store: null,
        db: prepareDatabase(ctx, m.sender),
        config: sourceConfig,
        args: parsed.args,
        text: parsed.text,
        usedPrefix: parsed.prefix,
        prefix: parsed.prefix,
        command: parsed.command,
        m,
        quoted: ctx.quoted || null,
        mentionedJid: m.mentionedJid,
        groupMetadata: ctx.groupMetadata || null,
        participants: ctx.groupMetadata?.participants || []
      });
    } catch (error) {
      await sendSafe(ctx, friendlyError(parsed, ctx, error)).catch(() => {});
    }
    return true;
  }
};
