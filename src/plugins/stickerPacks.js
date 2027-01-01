import config from '../../config.js';
import { footerText, stickerBrand, truncate, userJidOf } from '../helpers.js';
import { parseGroupCommand, userPart } from '../services/groupStore.js';
import { MAX_PACK, SOURCES, downloadAll } from '../services/cariPack.js';
import { downloadMedia, findMedia } from '../services/mediaSource.js';
import { imageToSticker, isWebp, videoToSticker, webpToImage } from '../services/sticker.js';
import { clearSession, getSession, setSession } from '../state.js';

/** Sticker pack asli WhatsApp: dari foto yang dikirim, atau dari pencarian online. */

const SEARCH = { stly: 'stickerly', fstik: 'telegram', pinpack: 'pinterest' };
const ALIASES = { albumpack: 'tostickerpack', img2sp: 'tostickerpack', pack: 'tostickerpack', caristiker: 'stly', stickersearch: 'stly', telegramsticker: 'fstik' };
const COLLECT_MS = 10 * 60_000;
const COLLECT_TYPES = ['imageMessage', 'videoMessage', 'stickerMessage'];
const collected = new Map();
const userKey = (ctx) => `${ctx.jid}|${userPart(ctx.sender || userJidOf(ctx))}`;

/** Ingat media terakhir tiap orang. Yang disimpan hanya pesannya; filenya baru diunduh saat diminta. */
function collect(ctx) {
  const source = findMedia({ message: ctx.message }, COLLECT_TYPES);
  if (!source) return;
  const key = userKey(ctx);
  const recent = (collected.get(key) || []).filter((item) => Date.now() - item.at < COLLECT_MS);
  collected.delete(key);
  collected.set(key, [...recent, { source, at: Date.now() }].slice(-MAX_PACK));
  if (collected.size > 200) collected.delete(collected.keys().next().value);
}

async function toSticker({ buffer, mimetype }) {
  if (isWebp(buffer) && buffer.length <= 1024 * 1024) return buffer;
  return /video|gif/.test(mimetype) ? videoToSticker(buffer, mimetype === 'image/gif' ? 'video/mp4' : mimetype) : imageToSticker(buffer, mimetype);
}

async function sendPack(ctx, name, files) {
  const stickers = [];
  for (const file of files) {
    try {
      const data = await toSticker(file);
      // WhatsApp menolak seluruh pack bila ada dua stiker yang sama.
      if (!stickers.some((item) => item.data.equals(data))) stickers.push({ data });
    } catch (error) {
      ctx.logger?.warn?.({ error: error.message }, 'Satu stiker pack dilewati');
    }
  }
  if (!stickers.length) return ctx.sendText('❌ Tidak ada gambar yang bisa dijadikan stiker.');
  const cover = await webpToImage(stickers[0].data);
  return ctx.sock.sendMessage(ctx.jid, { stickerPack: { name: truncate(name, 60), publisher: stickerBrand().packname, cover, stickers } }, { quoted: ctx.message });
}

async function makePack(ctx, { rest }, p) {
  const key = userKey(ctx);
  const items = (collected.get(key) || []).filter((item) => Date.now() - item.at < COLLECT_MS).map((item) => item.source);
  const quoted = ctx.quoted?.message && findMedia(ctx, COLLECT_TYPES);
  const sources = items.length ? items : [quoted].filter(Boolean);
  if (!sources.length) return ctx.sendText(`*📦 Buat Sticker Pack*\n\n1. Kirim beberapa foto, video pendek, atau stiker\n2. Ketik *${p}tostickerpack <nama pack>* dalam 10 menit\n\nMaksimal ${MAX_PACK} gambar.`);
  const files = [];
  for (const source of sources) {
    const buffer = await downloadMedia(ctx, source, 10 * 1024 * 1024).catch(() => null);
    if (buffer) files.push({ buffer, mimetype: source.media.mimetype || '' });
  }
  await sendPack(ctx, rest || `Stiker ${stickerBrand().packname}`, files);
  return collected.delete(key);
}

async function searchPack(ctx, { cmd, rest }, p) {
  const source = SOURCES[SEARCH[cmd]];
  if (!rest) return ctx.sendText(`Gunakan: *${p}${cmd} <kata kunci>*\nContoh: *${p}${cmd} kucing lucu*`);
  const packs = (await source.search(truncate(rest, 60))).filter((pack) => pack.id).slice(0, 10);
  if (!packs.length) return ctx.sendText('❌ Tidak ada sticker pack yang cocok. Coba kata lain.');
  if (packs.length === 1) return loadPack(ctx, SEARCH[cmd], packs[0]);
  setSession(`caripack:${userKey(ctx)}`, { source: SEARCH[cmd], packs }, 5 * 60_000);
  return ctx.sendList({
    title: `📦 ${source.title}`,
    body: `Hasil untuk *${truncate(rest, 60)}*. Pilih pack yang mau dikirim.`,
    footer: footerText(),
    buttonText: 'Pilih Pack',
    sections: [{ title: 'Sticker pack', rows: packs.map((pack, i) => ({ id: `cp:${i}`, title: truncate(pack.name || pack.id, 24), description: truncate(pack.name || '', 72) })) }]
  });
}

async function loadPack(ctx, sourceName, pack) {
  const files = await downloadAll(await SOURCES[sourceName].load(pack.id));
  if (!files.length) return ctx.sendText('❌ Isi pack ini tidak bisa diunduh. Coba pack lain.');
  return sendPack(ctx, pack.name || pack.id, files);
}

async function guard(ctx, run) {
  try {
    await run();
  } catch (error) {
    ctx.logger?.warn?.({ error: error.message }, 'Sticker pack gagal');
    await ctx.sendText('❌ Sticker pack gagal dibuat atau servernya sedang bermasalah. Coba lagi nanti.');
  }
  return true;
}

export default {
  name: 'stickerPacks',
  description: 'Sticker pack dari foto dan pencarian pack online.',
  commands: ['tostickerpack', ...Object.keys(SEARCH)],
  aliases: ALIASES,

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    const cmd = parsed && (ALIASES[parsed.cmd] || parsed.cmd);
    if (cmd === 'tostickerpack') {
      // Foto yang membawa caption perintah ikut masuk pack.
      collect(ctx);
      return guard(ctx, () => makePack(ctx, parsed, config.bot.prefix));
    }
    if (cmd && Object.hasOwn(SEARCH, cmd)) return guard(ctx, () => searchPack(ctx, { ...parsed, cmd }, config.bot.prefix));
    if (!parsed) collect(ctx);
    return false;
  },

  async onButton(ctx, interaction) {
    if (!interaction.id.startsWith('cp:')) return false;
    const key = `caripack:${userKey(ctx)}`;
    const session = getSession(key);
    const pack = session?.packs[Number(interaction.id.slice(3))];
    if (!pack) {
      await ctx.sendText('ℹ️ Pilihan ini sudah kedaluwarsa. Cari lagi packnya.');
      return true;
    }
    clearSession(key);
    return guard(ctx, () => loadPack(ctx, session.source, pack));
  }
};
