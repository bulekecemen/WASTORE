/**
 * Pembungkus socket untuk plugin migrasi. Helper di sini (sendMedia, sendButton,
 * sendImageAsSticker, dst.) tidak ada di Baileys, tetapi dipakai plugin sumber.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  addStickerExif,
  imageExtension,
  imageToSticker,
  isWebp,
  videoToSticker
} from '../../services/sticker.js';
import { fetchBuffer, parseMention } from '../compat/lib/utils.js';
import sourceConfig from './config.js';

const BODY_LIMIT = 1024;
const isHttpUrl = (value) => typeof value === 'string' && /^https?:\/\//i.test(value.trim());

function localPath(value) {
  const file = path.resolve(String(value));
  const allowed = [os.tmpdir(), process.cwd()].map((dir) => path.resolve(dir) + path.sep);
  if (!allowed.some((dir) => file.startsWith(dir))) throw new Error('Lokasi berkas media tidak diizinkan.');
  return file;
}

function toMedia(source) {
  if (source instanceof Uint8Array) return Buffer.isBuffer(source) ? source : Buffer.from(source);
  if (isHttpUrl(source)) return { url: source.trim() };
  if (typeof source === 'string' && source) return { url: localPath(source) };
  if (source && typeof source === 'object' && (source.url || source.stream)) return source;
  throw new Error('Media kosong atau tidak valid.');
}

async function toBuffer(source) {
  const media = toMedia(source);
  if (Buffer.isBuffer(media)) return media;
  if (!media.url) throw new Error('Media kosong atau tidak valid.');
  return isHttpUrl(media.url) ? fetchBuffer(media.url) : fs.readFile(localPath(media.url));
}

function mediaKind(type = 'image') {
  const value = String(type || 'image').toLowerCase();
  const kind = value.split('/')[0];
  return ['image', 'video', 'audio', 'sticker'].includes(kind) ? kind : 'document';
}

const sendOptions = (quoted, extra) => {
  const message = quoted?.key ? quoted : extra?.quoted;
  return message ? { quoted: message } : {};
};

function withContext(payload, { mentions, contextInfo } = {}) {
  if (Array.isArray(mentions) && mentions.length) payload.mentions = mentions;
  if (contextInfo) payload.contextInfo = contextInfo;
  return payload;
}

/** Kenali format dari magic bytes; nama berkas dan header dari luar tidak dipercaya. */
export function sniffMime(buffer) {
  const head = buffer.subarray(0, 12);
  const ascii = head.toString('latin1');
  if (isWebp(buffer)) return 'image/webp';
  if (head[0] === 0xff && head[1] === 0xd8) return 'image/jpeg';
  if (ascii.startsWith('\x89PNG')) return 'image/png';
  if (ascii.startsWith('GIF8')) return 'image/gif';
  if (ascii.slice(4, 8) === 'ftyp') return 'video/mp4';
  if (head.readUInt32BE?.(0) === 0x1a45dfa3) return 'video/webm';
  return '';
}

export async function createStickerBuffer(source, { packname, author } = {}, fallbackMime = '') {
  const buffer = await toBuffer(source);
  const mime = sniffMime(buffer) || fallbackMime;
  const webp = isWebp(buffer)
    ? buffer
    : imageExtension(mime)
      ? await imageToSticker(buffer, mime)
      : await videoToSticker(buffer, mime);
  return addStickerExif(webp, {
    packname: packname || sourceConfig.sticker.packname,
    author: author || sourceConfig.sticker.author
  });
}

/**
 * Bentuk `interactiveButtons` milik sumber tidak dikenal Baileys sehingga
 * tombolnya hilang. Ubah ke `interactive` yang didukung.
 */
export function toInteractive(payload) {
  const { interactiveButtons, text, caption, title, footer, image, video, mentions, contextInfo } = payload;
  const buttons = (interactiveButtons || []).filter((button) => button?.name || button?.type);
  if (!buttons.length) return null;
  const media = image ? { image } : video ? { video } : null;
  const header = media || title ? { ...(title ? { title: String(title) } : {}), ...media } : undefined;
  return withContext(
    {
      interactive: {
        header,
        body: String(text || caption || ''),
        footer: footer ? String(footer) : undefined,
        nativeFlow: { buttons }
      }
    },
    { mentions, contextInfo }
  );
}

export function wrapSock(rawSock) {
  if (!rawSock) return rawSock;

  const sendMessage = async (jid, payload, options) => {
    const interactive = payload?.interactiveButtons ? toInteractive(payload) : null;
    if (!interactive) return rawSock.sendMessage(jid, payload, options);
    if (interactive.interactive.body.length > BODY_LIMIT) {
      const { interactiveButtons, title, footer, ...plain } = payload;
      await rawSock.sendMessage(jid, plain, options);
      return rawSock.sendMessage(
        jid,
        {
          interactive: {
            body: String(footer || title || 'Pilih tombol di bawah.'),
            nativeFlow: interactive.interactive.nativeFlow
          }
        },
        options
      );
    }
    return rawSock.sendMessage(jid, interactive, options);
  };

  const sendText = (jid, text, quoted, options = {}) =>
    sendMessage(jid, withContext({ text: String(text ?? '') }, options), sendOptions(quoted, options));

  const sendSticker = async (jid, source, quoted, options = {}, fallbackMime = '') =>
    sendMessage(jid, { sticker: await createStickerBuffer(source, options, fallbackMime) }, sendOptions(quoted, options));

  const helpers = {
    sendMessage,
    sendText,
    reply: sendText,

    async sendMedia(jid, source, caption, quoted, options = {}) {
      const kind = mediaKind(options.type);
      const payload = withContext({ [kind]: toMedia(source) }, options);
      const text = caption || options.caption;
      if (text && kind !== 'audio' && kind !== 'sticker') payload.caption = String(text);
      const mimetype = options.mimetype || (String(options.type || '').includes('/') ? options.type : '');
      if (mimetype) payload.mimetype = mimetype;
      else if (kind === 'audio') payload.mimetype = 'audio/mpeg';
      else if (kind === 'document') payload.mimetype = 'application/octet-stream';
      for (const key of ['fileName', 'ptt', 'gifPlayback']) {
        if (options[key] !== undefined) payload[key] = options[key];
      }
      return sendMessage(jid, payload, sendOptions(quoted, options));
    },

    async sendButton(jid, image, text, quoted, options = {}) {
      const { buttons = [], footer, title, type } = options;
      const payload = withContext({ text: String(text ?? ''), footer, title, interactiveButtons: buttons }, options);
      if (image) {
        payload[mediaKind(type) === 'video' ? 'video' : 'image'] = toMedia(image);
        payload.caption = payload.text;
        delete payload.text;
      }
      return sendMessage(jid, payload, sendOptions(quoted, options));
    },

    sendImageAsSticker: (jid, source, quoted, options) => sendSticker(jid, source, quoted, options, 'image/jpeg'),
    sendVideoAsSticker: (jid, source, quoted, options) => sendSticker(jid, source, quoted, options, 'video/mp4'),

    sendTable(jid, title, headers = [], rows = [], quoted, options = {}) {
      const lines = rows.map((row) => `• ${(Array.isArray(row) ? row : [row]).map((cell) => String(cell ?? '-')).join(' | ')}`);
      const text = [`*${title}*`, options.headerText, headers.length ? `_${headers.join(' | ')}_` : '', lines.join('\n'), options.footer]
        .filter(Boolean)
        .join('\n\n');
      return sendText(jid, text, quoted, options);
    },

    sendCodeBlock: (jid, code, quoted, options) => sendText(jid, `\`\`\`${String(code ?? '')}\`\`\``, quoted, options),

    sendPreview(jid, data = {}, options = {}) {
      const text = [data.title, data.description, data.caption].filter(Boolean).join('\n');
      return sendText(jid, text, null, options);
    },

    parseMention,

    getName: async (jid) => String(jid || '').split('@')[0].split(':')[0],

    async cekIDSaluran(link) {
      const value = String(link || '').trim();
      if (/@newsletter$/.test(value)) return rawSock.newsletterMetadata('jid', value);
      const code = /channel\/([\w-]+)/i.exec(value)?.[1] || value;
      return rawSock.newsletterMetadata('invite', code);
    }
  };

  return new Proxy(rawSock, {
    get(target, prop) {
      if (Object.hasOwn(helpers, prop)) return helpers[prop];
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}
