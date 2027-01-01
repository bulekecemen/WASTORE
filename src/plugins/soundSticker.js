import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../../config.js';
import { truncate } from '../helpers.js';
import { runFfmpeg, withTempDir } from '../services/ffmpeg.js';
import { parseGroupCommand, userPart } from '../services/groupStore.js';
import { downloadMedia, findMedia } from '../services/mediaSource.js';
import { addStickerExif, imageToSticker, videoToSticker } from '../services/sticker.js';
import { clearSession, getSession, setSession } from '../state.js';

/**
 * Stiker bersuara: foto, stiker, atau video digabung dengan audio.
 * Memakai opsi `sound` bawaan Baileys. (Ide dari paket V10, Apache-2.0.)
 */

const COMMANDS = ['stikeraudio', 'stickeraudio', 'audiosticker'];
const VISUAL = ['imageMessage', 'videoMessage', 'stickerMessage'];
const SESSION_MS = 2 * 60_000;
// WhatsApp menolak suara stiker lebih dari 30 detik.
const MAX_SOUND_SECONDS = 29;

const sessionKey = (ctx) => `stikeraudio:${ctx.jid}:${userPart(ctx.sender || ctx.userJid || ctx.jid)}`;

async function toSound(buffer) {
  return withTempDir(async (dir) => {
    const input = path.join(dir, 'in');
    const output = path.join(dir, 'out.ogg');
    await fs.writeFile(input, buffer);
    await runFfmpeg(['-y', '-i', input, '-map', '0:a:0', '-vn', '-t', String(MAX_SOUND_SECONDS), '-ac', '2', '-ar', '48000', '-c:a', 'libopus', '-b:a', '64k', output], { timeout: 60_000 });
    return fs.readFile(output);
  });
}

async function toSticker(buffer, source) {
  const { mimetype } = source.media;
  const webp = { imageMessage: () => imageToSticker(buffer, mimetype), videoMessage: () => videoToSticker(buffer, mimetype), stickerMessage: () => buffer }[source.type];
  return addStickerExif(await webp(), { packname: config.bot.name, author: config.owner.name });
}

const send = (ctx, sticker, sound) => ctx.sock.sendMessage(ctx.jid, { sticker, sound }, { quoted: ctx.message });

async function create(ctx, arg, p) {
  const key = sessionKey(ctx);
  if (/^batal$/i.test(arg)) {
    clearSession(key);
    return ctx.sendText('✅ Pembuatan stiker audio dibatalkan.');
  }
  const own = { message: ctx.message };
  const visual = findMedia(own, VISUAL) || findMedia(ctx, VISUAL);
  const audio = findMedia(ctx, ['audioMessage']);
  const waiting = getSession(key);
  if (!visual && audio && waiting) {
    const sound = await toSound(await downloadMedia(ctx, audio));
    await send(ctx, waiting.sticker, sound);
    return clearSession(key);
  }
  if (!visual) {
    return ctx.sendText(
      audio
        ? `Fotonya belum ada. Kirim foto dengan caption *${p}stikeraudio* sambil membalas audio itu.`
        : `*🔊 Stiker Audio*\n\n*Dari foto atau stiker*\n1. Balas foto atau stiker dengan *${p}stikeraudio*\n2. Kirim voice note atau lagu\n\n*Dari video*\nBalas video dengan *${p}stikeraudio*. Suaranya ikut otomatis.\n\nSuara maksimal ${MAX_SOUND_SECONDS} detik.`
    );
  }
  const buffer = await downloadMedia(ctx, visual);
  const sticker = await toSticker(buffer, visual);
  // Video tanpa suara diperlakukan seperti foto: bot menunggu audionya.
  const sound = audio ? await toSound(await downloadMedia(ctx, audio)) : visual.type === 'videoMessage' ? await toSound(buffer).catch(() => null) : null;
  if (sound) {
    clearSession(key);
    return send(ctx, sticker, sound);
  }
  setSession(key, { sticker }, SESSION_MS);
  return ctx.sendText(`✅ Gambarnya siap. Sekarang kirim *voice note atau lagu* dalam 2 menit.\nBatal: *${p}stikeraudio batal*`);
}

export default {
  name: 'soundSticker',
  description: 'Stiker bersuara: stikeraudio.',
  commands: COMMANDS,

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    try {
      if (parsed && COMMANDS.includes(parsed.cmd)) {
        await create(ctx, parsed.rest, config.bot.prefix);
        return true;
      }
      if (!ctx.message?.message?.audioMessage) return false;
      const key = sessionKey(ctx);
      const waiting = getSession(key);
      if (!waiting) return false;
      const sound = await toSound(await downloadMedia(ctx, findMedia({ message: ctx.message }, ['audioMessage'])));
      await send(ctx, waiting.sticker, sound);
      clearSession(key);
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'Stiker audio gagal');
      await ctx.sendText(/^FFmpeg gagal/.test(error.message) ? '❌ File itu tidak bisa diproses. Coba file lain.' : `❌ ${truncate(error.message, 160)}`);
    }
    return true;
  }
};
