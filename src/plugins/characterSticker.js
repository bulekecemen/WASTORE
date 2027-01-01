import path from 'node:path';
import fs from 'node:fs/promises';
import config from '../../config.js';
import { truncate, userJidOf } from '../helpers.js';
import { runFfmpeg, withTempDir } from '../services/ffmpeg.js';
import { parseGroupCommand, resolveMember, userPart } from '../services/groupStore.js';
import { downloadMedia, findMedia } from '../services/mediaSource.js';
import { QC_COLORS, renderMemeOverlay, renderQuote } from '../services/qcStiker.js';
import { addStickerExif, framesToSticker, imageToSticker, isWebp, videoToSticker } from '../services/sticker.js';
import { TEMPLATES, renderTemplate } from '../services/templateStiker.js';
import { fetchAvatar } from '../services/welcomeCard.js';
import { getSession, setSession } from '../state.js';

/** Stiker karakter, gelembung chat, meme video, tempel stiker, dan kunci stiker. */

const CANVAS_MISSING = '❌ Paket gambar belum terpasang. Jalankan *npm install* di folder bot.';
const SAVED_MS = 24 * 60 * 60_000;
const savedKey = (ctx) => `tempelstiker:${userPart(ctx.sender || userJidOf(ctx))}`;
const textOf = (message = {}) => message.conversation || message.extendedTextMessage?.text || message.imageMessage?.caption || '';
const brand = (sticker) => addStickerExif(sticker, { packname: config.bot.name, author: config.owner.name });

async function template(ctx, { cmd, rest }, p) {
  const animated = !TEMPLATES[cmd];
  const name = animated ? cmd.slice(0, -3) : cmd;
  const text = (rest || textOf(ctx.quoted?.message)).trim();
  if (!text) return ctx.sendText(`Gunakan: *${p}${cmd} <teks>* atau balas pesan teks.\nVersi ${animated ? `diam: *${p}${name}*` : `bergerak: *${p}${name}vid*`}`);
  const frames = await renderTemplate(name, text, { animated });
  if (!frames) return ctx.sendText(CANVAS_MISSING);
  return sendSticker(ctx, animated ? await framesToSticker(frames, 2) : await imageToSticker(frames[0], 'image/png'));
}

const sendSticker = (ctx, sticker) => ctx.sock.sendMessage(ctx.jid, { sticker: brand(sticker) }, { quoted: ctx.message });

async function quote(ctx, { args, rest }, p) {
  const picked = QC_COLORS[args[0]?.toLowerCase()] ? args[0].toLowerCase() : '';
  const typed = picked ? rest.slice(args[0].length).trim() : rest;
  // Teks yang diketik milik pengirim; tanpa teks, yang dikutip adalah pesan yang dibalas.
  const text = typed || textOf(ctx.quoted?.message);
  if (!text) return ctx.sendText(`Gunakan: *${p}qc [warna] <teks>* atau balas pesan dengan *${p}qc [warna]*.\n\nWarna: ${Object.keys(QC_COLORS).join(', ')}`);
  const quotedJid = !typed && ctx.quoted?.sender;
  const jid = quotedJid ? resolveMember(ctx.participants, [quotedJid])?.mentionJid || quotedJid : ctx.sender || userJidOf(ctx);
  const name = quotedJid ? (jid.endsWith('@s.whatsapp.net') ? `+${userPart(jid)}` : 'Member') : ctx.message?.pushName;
  const image = await renderQuote({ name, text, color: picked || 'putih', avatar: await fetchAvatar(ctx.sock, [jid]) });
  return image ? sendSticker(ctx, await imageToSticker(image, 'image/png')) : ctx.sendText(CANVAS_MISSING);
}

async function memeVideo(ctx, { rest }, p) {
  const source = findMedia(ctx, ['videoMessage']);
  if (!source || !rest) return ctx.sendText(`Balas video atau GIF dengan *${p}smemevid teks atas | teks bawah*.`);
  const [top = '', bottom = ''] = rest.split('|');
  const overlay = await renderMemeOverlay(top, bottom);
  if (!overlay) return ctx.sendText(CANVAS_MISSING);
  const video = await downloadMedia(ctx, source, 20 * 1024 * 1024);
  const merged = await withTempDir(async (dir) => {
    const [input, layer, output] = ['in.mp4', 'teks.png', 'out.mp4'].map((file) => path.join(dir, file));
    await Promise.all([fs.writeFile(input, video), fs.writeFile(layer, overlay)]);
    await runFfmpeg(['-y', '-i', input, '-i', layer, '-filter_complex', '[0:v]scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=white[v];[v][1:v]overlay=0:0', '-t', '8', '-an', '-pix_fmt', 'yuv420p', output], { timeout: 90_000 });
    return fs.readFile(output);
  });
  return sendSticker(ctx, await videoToSticker(merged, 'video/mp4'));
}

async function attach(ctx, { args }, p) {
  const key = savedKey(ctx);
  const sticker = ctx.quoted?.message?.stickerMessage && findMedia(ctx, ['stickerMessage']);
  if (args[0]?.toLowerCase() === 'simpan') {
    if (!sticker) return ctx.sendText(`Balas stikernya dengan *${p}tempelstiker simpan*.`);
    setSession(key, { sticker: await downloadMedia(ctx, sticker, 2 * 1024 * 1024) }, SAVED_MS);
    return ctx.sendText(`✅ Stiker disimpan 24 jam. Balas pesan mana pun dengan *${p}tempelstiker*.`);
  }
  const image = findMedia({ message: ctx.message }, ['imageMessage']);
  const saved = getSession(key)?.sticker;
  if (!ctx.quoted?.key?.id || (!image && !saved)) {
    return ctx.sendText(`*📌 Tempel Stiker*\nMenempelkan stiker ke sebuah pesan.\n\n1. Balas stiker dengan *${p}tempelstiker simpan*\n2. Balas pesan tujuan dengan *${p}tempelstiker*\n\nAtau balas pesan tujuan dengan foto bercaption *${p}tempelstiker*.`);
  }
  const data = image ? brand(await imageToSticker(await downloadMedia(ctx, image), image.media.mimetype)) : saved;
  const { id, participant, fromMe } = ctx.quoted.key;
  return ctx.sock.sendMessage(ctx.jid, {
    stickerReaction: { key: { remoteJid: ctx.jid, id, fromMe: Boolean(fromMe), ...(ctx.isGroup ? { participant: participant || ctx.quoted.sender } : {}) }, sticker: data }
  });
}

async function lock(ctx, parsed, p) {
  const source = findMedia(ctx, ['stickerMessage']);
  if (!source) return ctx.sendText(`Balas stiker dengan *${p}kuncistiker*.`);
  const sticker = await downloadMedia(ctx, source, 2 * 1024 * 1024);
  if (!isWebp(sticker)) return ctx.sendText('❌ Jenis stiker ini tidak bisa dikunci.');
  const locked = addStickerExif(sticker, { packname: config.bot.name, author: config.owner.name, avatar: true });
  return ctx.sock.sendMessage(ctx.jid, { sticker: locked }, { quoted: ctx.message });
}

const HANDLERS = {
  ...Object.fromEntries(Object.keys(TEMPLATES).flatMap((name) => [[name, template], [`${name}vid`, template]])),
  qc: quote,
  smemevid: memeVideo,
  tempelstiker: attach,
  kuncistiker: lock
};
// Nama perintah dari paket V10.
const ALIASES = { qcstick: 'qc', memevid: 'smemevid', stickerreply: 'tempelstiker', slock: 'kuncistiker', bratanya: 'bratkarakter', bratwhite: 'bratkertas' };

export default {
  name: 'characterSticker',
  description: 'Stiker karakter, qc, smemevid, tempelstiker, kuncistiker.',
  commands: Object.keys(HANDLERS).filter((name) => !name.endsWith('vid') || name === 'smemevid'),
  aliases: ALIASES,

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    const cmd = parsed && (ALIASES[parsed.cmd] || parsed.cmd);
    if (!cmd || !Object.hasOwn(HANDLERS, cmd)) return false;
    try {
      await HANDLERS[cmd](ctx, { ...parsed, cmd }, config.bot.prefix);
    } catch (error) {
      ctx.logger?.warn?.({ cmd, error: error.message }, 'Stiker gagal dibuat');
      await ctx.sendText(/^FFmpeg gagal/.test(error.message) ? '❌ File itu tidak bisa diproses. Coba file lain.' : `❌ ${truncate(error.message, 160)}`);
    }
    return true;
  }
};
