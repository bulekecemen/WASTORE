import config from '../../config.js';
import { formatRupiah, splitText, truncate } from '../helpers.js';
import { imagesToPdf, mergePdfs, qrisInfo, readPdf, readQr } from '../services/dokumen.js';
import { parseGroupCommand } from '../services/groupStore.js';
import { downloadMedia, findMedia } from '../services/mediaSource.js';
import { createCollector } from '../services/mediaTerkumpul.js';

/** Baca QR, baca PDF, foto jadi PDF, dan gabung PDF. */

const ALIASES = { readqr: 'bacaqr', scanqr: 'bacaqr', readpdf: 'bacapdf', img2pdf: 'topdf', fotopdf: 'topdf', mergepdf: 'gabungpdf' };
const MAX_PHOTOS = 30;
const MAX_PDFS = 10;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;
const MAX_CHAT_TEXT = 6000;
const photos = createCollector(MAX_PHOTOS);
const pdfs = createCollector(MAX_PDFS);

/** Dokumen ber-caption dibungkus WhatsApp; buka dulu bungkusnya. */
const open = (source) => (source?.message?.documentWithCaptionMessage ? { ...source, message: source.message.documentWithCaptionMessage.message } : source);
const find = (ctx, types) => findMedia({ quoted: open(ctx.quoted), message: open(ctx.message) }, types);
const isPdf = (source) => /pdf/i.test(source?.media?.mimetype || '') || /\.pdf$/i.test(source?.media?.fileName || '');
const ownPdf = (ctx) => [find({ message: ctx.message }, ['documentMessage'])].filter(isPdf)[0];

function collect(ctx) {
  const photo = findMedia({ message: ctx.message }, ['imageMessage']);
  if (photo) photos.add(ctx, photo);
  const pdf = ownPdf(ctx);
  if (pdf) pdfs.add(ctx, pdf);
}
/** Yang sudah dikirim, atau satu yang sedang dibalas. */
function gathered(ctx, collector, types, valid = () => true) {
  const list = collector.list(ctx);
  const quoted = ctx.quoted?.message && findMedia({ message: open(ctx.quoted) }, types);
  if (quoted && valid(quoted) && !list.some((item) => item.key?.id && item.key.id === quoted.key?.id)) list.push(quoted);
  return list;
}
async function downloadAll(ctx, sources) {
  const files = [];
  let total = 0;
  for (const source of sources) {
    const buffer = await downloadMedia(ctx, source, MAX_BYTES);
    total += buffer.length;
    if (total > MAX_TOTAL_BYTES) throw new Error(`Semua file digabung maksimal ${MAX_TOTAL_BYTES / 1048576} MB.`);
    files.push(buffer);
  }
  return files;
}
const fileName = (value, fallback) => `${truncate(value.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || fallback, 60)}.pdf`;
const sendPdf = (ctx, document, name, caption) => ctx.sock.sendMessage(ctx.jid, { document, mimetype: 'application/pdf', fileName: name, caption }, { quoted: ctx.message });

const COMMANDS = {
  async bacaqr(ctx, { p }) {
    const source = find(ctx, ['imageMessage', 'stickerMessage']);
    if (!source) return ctx.sendText(`Kirim atau balas foto QR dengan *${p}bacaqr*.`);
    const text = await readQr(await downloadMedia(ctx, source, MAX_BYTES));
    if (!text) return ctx.sendText('❌ QR tidak terbaca. Kirim foto yang lebih dekat, lurus, dan terang.');
    const qris = qrisInfo(text);
    if (qris) {
      const nominal = qris.nominal ? formatRupiah(qris.nominal) : 'diisi saat membayar';
      return ctx.sendText(`*🔳 Ini QRIS pembayaran*\n\nPenerima: *${qris.nama}*\nKota: ${qris.kota || '-'}\nNominal: ${nominal}\n\nPastikan nama penerimanya benar sebelum membayar.`);
    }
    const warning = /^https?:/i.test(text) ? '\n\nPeriksa alamatnya dulu sebelum dibuka.' : '';
    return ctx.sendText(`*🔳 Isi QR*\n\n${truncate(text, 3000)}${warning}`);
  },
  async bacapdf(ctx, { p }) {
    const source = [find(ctx, ['documentMessage'])].filter(isPdf)[0];
    if (!source) return ctx.sendText(`Balas file PDF dengan *${p}bacapdf*.`);
    const { text, total, read } = await readPdf(await downloadMedia(ctx, source, MAX_BYTES));
    if (!text) return ctx.sendText('❌ PDF ini tidak berisi teks. Kemungkinan isinya foto hasil scan.');
    const head = `*📄 ${truncate(source.media.fileName || 'PDF', 60)}*\n${total} halaman${read < total ? `, dibaca ${read} halaman pertama` : ''}`;
    if (text.length > MAX_CHAT_TEXT) {
      return ctx.sock.sendMessage(ctx.jid, { document: Buffer.from(text, 'utf8'), mimetype: 'text/plain', fileName: 'isi-pdf.txt', caption: `${head}\nTeksnya panjang, jadi dikirim sebagai file.` }, { quoted: ctx.message });
    }
    for (const part of splitText(`${head}\n\n${text}`)) await ctx.sendText(part);
  },
  async topdf(ctx, { value, p }) {
    const sources = gathered(ctx, photos, ['imageMessage']);
    if (!sources.length) return ctx.sendText(`*📄 Foto jadi PDF*\n\n1. Kirim satu atau beberapa foto\n2. Ketik *${p}topdf <nama file>* dalam 10 menit\n\nMaksimal ${MAX_PHOTOS} foto.`);
    const document = await imagesToPdf(await downloadAll(ctx, sources));
    await sendPdf(ctx, document, fileName(value, 'Foto'), `${sources.length} halaman`);
    return photos.clear(ctx);
  },
  async gabungpdf(ctx, { value, p }) {
    const sources = gathered(ctx, pdfs, ['documentMessage'], isPdf);
    if (sources.length < 2) return ctx.sendText(`*📎 Gabung PDF*\n\n1. Kirim 2 sampai ${MAX_PDFS} file PDF sesuai urutan\n2. Ketik *${p}gabungpdf <nama file>* dalam 10 menit`);
    const { buffer, pages } = await mergePdfs(await downloadAll(ctx, sources));
    await sendPdf(ctx, buffer, fileName(value, 'Gabungan'), `${sources.length} file, ${pages} halaman`);
    return pdfs.clear(ctx);
  }
};

export default {
  name: 'dokumen',
  description: 'Baca QR, baca PDF, foto jadi PDF, dan gabung PDF.',
  commands: Object.keys(COMMANDS),
  aliases: ALIASES,

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    const cmd = parsed && (ALIASES[parsed.cmd] || parsed.cmd);
    if (!cmd || !Object.hasOwn(COMMANDS, cmd)) {
      if (!parsed) collect(ctx);
      return false;
    }
    // Foto atau PDF yang membawa caption perintah ikut diproses.
    collect(ctx);
    try {
      await COMMANDS[cmd](ctx, { value: parsed.rest.trim(), p: config.bot.prefix });
    } catch (error) {
      ctx.logger?.warn?.({ cmd, error: error.message }, 'Dokumen gagal diproses');
      await ctx.sendText(`❌ ${truncate(error.message, 200)}`);
    }
    return true;
  }
};
