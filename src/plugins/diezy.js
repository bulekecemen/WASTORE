import config from '../../config.js';
import { splitText, stickerBrand, truncate, userJidOf } from '../helpers.js';
import { diezy, diezyReady } from '../services/diezy.js';
import { parseGroupCommand, userPart } from '../services/groupStore.js';
import { downloadMedia, findMedia } from '../services/mediaSource.js';
import { hostImage } from '../services/mediaSementara.js';
import { addStickerExif, imageToSticker } from '../services/sticker.js';
import { uploadImage } from '../migrasi/compat/lib/uploader.js';

/** AI, gambar, video, dan stiker lewat API Diezy. Seluruhnya tidak aktif dan tidak tampil bila DIEZY_API_KEY kosong. */

const RATIOS = ['1:1', '9:16', '16:9', '3:4', '4:3'];
const BAHASA = { indonesia: 'id', inggris: 'en', jepang: 'ja', korea: 'ko', mandarin: 'zh', cina: 'zh', arab: 'ar', jerman: 'de', prancis: 'fr', spanyol: 'es', belanda: 'nl', rusia: 'ru', turki: 'tr', italia: 'it', portugis: 'pt' };
/** Hanya kode yang dikenal, supaya "di mana" atau "ke pasar" tidak dianggap memilih bahasa. */
const KODE_BAHASA = new Set(Object.values(BAHASA));
const IMAGE_TYPES = ['imageMessage', 'stickerMessage'];
const MAX_TEXT = 3000;
const ALIASES = { ds: 'deepseek', rmbg: 'removebg', nobg: 'removebg', hapusbg: 'removebg', txt2vid: 'aivideo', img2vid: 'gerakfoto' };
/** Sudah ada versi lamanya. Bila API ini gagal, versi lama yang menjawab. */
const HAS_FALLBACK = new Set(['deepseek', 'removebg']);
const SLOW = new Set(['aivideo', 'gerakfoto', 'veo']);
const working = new Set();
/** Pekerjaan yang berjalan di latar belakang. Dipakai tes untuk menunggu selesai. */
export const jobs = new Set();

const quotedText = (ctx) => {
  const quoted = ctx.quoted?.message || {};
  return quoted.conversation || quoted.extendedTextMessage?.text || quoted.imageMessage?.caption || '';
};
/** "9:16 kucing di bulan" menjadi rasio dan isinya. */
function takeRatio(value, fallback) {
  const [first, ...rest] = value.split(/\s+/);
  return RATIOS.includes(first) ? [first, rest.join(' ')] : [fallback, value];
}
class Usage extends Error {}
const usage = (text) => { throw new Usage(text); };

/** Foto dari pesan ini atau yang dibalas, sebagai alamat yang bisa dibuka layanan AI. */
async function photoUrl(ctx, example) {
  const source = findMedia(ctx, IMAGE_TYPES);
  if (!source) usage(`Kirim atau balas foto dengan *${example}*.`);
  const buffer = await downloadMedia(ctx, source, 8 * 1024 * 1024);
  const type = source.media.mimetype || 'image/jpeg';
  return hostImage(buffer, type) || uploadImage(buffer, type.includes('png') ? 'foto.png' : type.includes('webp') ? 'foto.webp' : 'foto.jpg');
}

const ask = (name) => async (ctx, { value, p }) => {
  const extra = quotedText(ctx);
  if (!value && !extra) usage(`Gunakan: *${p}${name} pertanyaan*, atau balas sebuah pesan.`);
  const answer = await diezy[name](truncate([value, extra].filter(Boolean).join('\n\n'), MAX_TEXT));
  for (const part of splitText(answer)) await ctx.sendText(part);
};
const send = (ctx, content) => ctx.sock.sendMessage(ctx.jid, content, { quoted: ctx.message });

const COMMANDS = {
  gemini: ask('gemini'),
  atomesus: ask('atomesus'),
  deepseek: ask('deepseek'),
  async deepl(ctx, { value, p }) {
    const [first = '', ...rest] = value.split(/\s+/);
    const code = BAHASA[first.toLowerCase()] || (KODE_BAHASA.has(first.toLowerCase()) ? first.toLowerCase() : '');
    const content = (code ? rest.join(' ') : value) || quotedText(ctx);
    if (!content) usage(`Gunakan: *${p}deepl en Selamat pagi*\nAtau balas pesan dengan *${p}deepl jepang*.`);
    await ctx.sendText(await diezy.terjemah(truncate(content, MAX_TEXT), code || 'id'));
  },
  async suara(ctx, { value, p }) {
    const content = value || quotedText(ctx);
    if (!content) usage(`Gunakan: *${p}suara Halo semuanya*, atau balas pesan teks.`);
    await send(ctx, { audio: await diezy.suara(truncate(content, 500)), mimetype: 'audio/mpeg' });
  },
  async flux(ctx, { value, p }) {
    const [ratio, prompt] = takeRatio(value, '1:1');
    if (!prompt) usage(`Gunakan: *${p}flux kucing naik sepeda*\nUkuran lain: *${p}flux 9:16 pemandangan malam*`);
    await ctx.sendText('🎨 Sedang digambar. Bila ada antrean, bisa sampai 2 menit.');
    await send(ctx, { image: await diezy.flux(truncate(prompt, 800), ratio), caption: truncate(prompt, 200) });
  },
  async aivideo(ctx, { value, p }) {
    const [ratio, prompt] = takeRatio(value, '9:16');
    if (!prompt) usage(`Gunakan: *${p}aivideo kucing berjalan di pantai*\nUkuran lain: *${p}aivideo 16:9 mobil di jalan hujan*`);
    await send(ctx, { video: await diezy.video(truncate(prompt, 800), ratio), caption: truncate(prompt, 200) });
  },
  async gerakfoto(ctx, { p }) {
    await send(ctx, { video: await diezy.gerakkan(await photoUrl(ctx, `${p}gerakfoto`)) });
  },
  async veo(ctx, { value, p }) {
    if (!value) usage(`Kirim atau balas foto dengan *${p}veo gerakannya*.\nContoh: *${p}veo orangnya melambaikan tangan*`);
    await send(ctx, { video: await diezy.veo(await photoUrl(ctx, `${p}veo gerakannya`), truncate(value, 800)) });
  },
  async removebg(ctx, { p }) {
    await send(ctx, { image: await diezy.hapusLatar(await photoUrl(ctx, `${p}removebg`)), caption: 'Latar sudah dihapus.' });
  },
  /** !fakewa teks, atau !fakewa nama | nomor | teks. Foto profil dari foto yang dibalas atau foto pengirim. */
  async fakewa(ctx, { value, p }) {
    const parts = value.split('|').map((part) => part.trim());
    const pesan = (parts.length >= 3 ? parts.slice(2).join(' | ') : parts.length === 1 ? parts[0] : '') || (parts.length === 1 ? quotedText(ctx) : '');
    if (!pesan) usage(`Gunakan: *${p}fakewa Halo semua*\nNama dan nomor sendiri: *${p}fakewa Wonok | 08123456789 | Halo semua*`);
    const own = userPart(ctx.senderNumber || userJidOf(ctx));
    const nama = truncate((parts.length >= 3 && parts[0]) || ctx.pushName || 'Pengguna', 30);
    const nomor = ((parts.length >= 3 && parts[1]) || (/^628\d+$/.test(own) ? `0${own.slice(2)}` : own)).replace(/[^\d+ -]/g, '').slice(0, 20);
    const foto = findMedia(ctx, ['imageMessage'])
      ? await photoUrl(ctx, `${p}fakewa`)
      : parts.length >= 3 ? '' : await Promise.resolve(ctx.sock.profilePictureUrl?.(ctx.sender || userJidOf(ctx), 'image')).catch(() => '');
    const image = await diezy.fakewa({ nama, nomor, pesan: truncate(pesan, 300), foto: foto || '' });
    await send(ctx, { sticker: addStickerExif(await imageToSticker(image, 'image/png'), stickerBrand()) });
  }
};

const canStart = (ctx, cmd, value) => (cmd === 'aivideo' ? value : findMedia(ctx, IMAGE_TYPES) && (cmd === 'gerakfoto' || value));

/** @returns false bila versi lama perlu menjawab. Tidak pernah melempar. */
async function work(ctx, cmd, value) {
  try {
    if (SLOW.has(cmd) && canStart(ctx, cmd, value)) await ctx.sendText('🎬 Sedang dibuat. Biasanya 1 sampai 3 menit.');
    await COMMANDS[cmd](ctx, { value, p: config.bot.prefix });
  } catch (error) {
    const wrongUse = error instanceof Usage;
    if (!wrongUse) {
      ctx.logger?.warn?.({ cmd, error: error.message }, 'API Diezy gagal');
      if (HAS_FALLBACK.has(cmd)) return false;
    }
    await Promise.resolve(ctx.sendText(wrongUse ? error.message : `❌ ${truncate(error.message, 200)}`)).catch(() => {});
  }
  return true;
}

export default {
  name: 'diezy',
  description: 'AI, gambar, video, dan stiker WhatsApp tiruan lewat API Diezy.',
  commands: Object.keys(COMMANDS),
  aliases: ALIASES,

  async onMessage(ctx, { text }) {
    if (!diezyReady()) return false;
    const parsed = parseGroupCommand(text);
    const cmd = parsed && (ALIASES[parsed.cmd] || parsed.cmd);
    if (!cmd || !Object.hasOwn(COMMANDS, cmd)) return false;
    const key = `${userPart(ctx.sender || userJidOf(ctx))}|${SLOW.has(cmd) ? 'berat' : cmd}`;
    if (working.has(key)) {
      await ctx.sendText('⏳ Permintaanmu yang tadi masih dikerjakan. Tunggu sampai selesai, ya.');
      return true;
    }
    working.add(key);
    const job = work(ctx, cmd, parsed.rest.trim()).finally(() => working.delete(key));
    if (HAS_FALLBACK.has(cmd)) return job;
    // Pesan satu chat diproses berurutan. Jangan ditunggu, supaya penjaga grup tetap jalan selama AI bekerja.
    jobs.add(job);
    void job.finally(() => jobs.delete(job));
    return true;
  }
};
