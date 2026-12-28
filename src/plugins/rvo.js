import config from '../../config.js';
import { findViewOnce, recentViewOnceIds } from '../services/viewOnceStore.js';

/**
 * RVO (Read View Once): buka media view once dengan cara reply pesan view once
 * lalu ketik !rvo (atau rvo). Bot mengunduh media dan mengirim ulang sebagai
 * media biasa tanpa flag view once.
 */

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage'];

function unwrapMessage(message) {
  let current = message;
  let wrappedViewOnce = false;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const viewOnce =
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message;
    if (viewOnce) {
      wrappedViewOnce = true;
      current = viewOnce;
      continue;
    }
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
      continue;
    }
    if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
      continue;
    }
    break;
  }
  return { message: current, wrappedViewOnce };
}

/**
 * Ambil media dari pesan yang di-reply (quoted message).
 * Mengembalikan { type, media, quoted, stanzaId, participant, wrappedViewOnce } atau null.
 */
export function getQuotedMedia(message) {
  const content = message?.message || {};
  const contextInfo =
    content.extendedTextMessage?.contextInfo ||
    content.imageMessage?.contextInfo ||
    content.videoMessage?.contextInfo ||
    content.audioMessage?.contextInfo;
  const quoted = contextInfo?.quotedMessage;
  if (!quoted || typeof quoted !== 'object') return null;

  const { message: unwrapped, wrappedViewOnce } = unwrapMessage(quoted);
  if (!unwrapped || typeof unwrapped !== 'object') return null;

  for (const type of MEDIA_TYPES) {
    const media = unwrapped[type];
    if (media && typeof media === 'object') {
      return {
        type,
        media,
        quoted,
        stanzaId: contextInfo.stanzaId || null,
        participant: contextInfo.participant || null,
        wrappedViewOnce
      };
    }
  }
  return null;
}

function isRvoCommand(text) {
  const command = String(text || '').trim().toLowerCase();
  const prefix = config.bot.prefix || '!';
  return [`${prefix}rvo`, 'rvo', '/rvo'].includes(command);
}

async function downloadQuotedMedia(ctx, message, quotedInfo) {
  // Quoted view once sering tidak punya url/directPath. Utamakan pesan asli yang
  // tersimpan di cache (saat pesan view once masuk), lalu coba quoted message.
  const cached = findViewOnce({
    id: quotedInfo.stanzaId,
    mediaKey: quotedInfo.media?.mediaKey,
    jid: ctx.jid
  });
  if (cached?.buffer) return cached.buffer;
  if (cached?.pending) {
    const prefetched = await cached.pending;
    if (prefetched) return prefetched;
  }
  const candidates = [];
  if (cached?.message) candidates.push(cached.message);
  candidates.push({
    key: {
      ...(message?.key || {}),
      ...(quotedInfo.stanzaId ? { id: quotedInfo.stanzaId } : {})
    },
    // Kirim hanya konten media yang sudah di-unwrap agar kompatibel dengan
    // pesan view once yang dibungkus viewOnceMessage/viewOnceMessageV2.
    message: { [quotedInfo.type]: quotedInfo.media }
  });

  if (typeof ctx.downloadMediaMessage === 'function') {
    let lastError = null;
    for (const target of candidates) {
      try {
        return await ctx.downloadMediaMessage({ message: target, quoted: quotedInfo });
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('Media view once tidak ditemukan');
  }

  const baileys = await import('baileys');
  let lastError = null;
  for (const target of candidates) {
    try {
      return await baileys.downloadMediaMessage(
        target,
        'buffer',
        {},
        { logger: ctx.logger, reuploadRequest: ctx.sock?.updateMediaMessage }
      );
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Media view once tidak ditemukan');
}

function buildMediaPayload(quotedInfo, buffer) {
  const { type, media } = quotedInfo;
  const caption = media.caption ? String(media.caption) : '';

  if (type === 'imageMessage') {
    return {
      image: buffer,
      mimetype: media.mimetype || 'image/jpeg',
      caption
    };
  }
  if (type === 'videoMessage') {
    return {
      video: buffer,
      mimetype: media.mimetype || 'video/mp4',
      caption,
      gifPlayback: Boolean(media.gifPlayback)
    };
  }
  return {
    audio: buffer,
    mimetype: media.mimetype || 'audio/ogg; codecs=opus',
    ptt: Boolean(media.ptt)
  };
}

export default {
  name: 'rvo',
  description: 'Buka media view once dengan reply pesan lalu ketik !rvo.',

  async onMessage(ctx, { text, message }) {
    if (!isRvoCommand(text)) return false;

    const sourceMessage = message || ctx.message;
    const quotedInfo = getQuotedMedia(sourceMessage);
    if (!quotedInfo) {
      await ctx.sendText(
        `Reply pesan *view once* (foto, video, atau audio) dengan *${config.bot.prefix}rvo*.`
      );
      return true;
    }

    if (!ctx.sock || typeof ctx.sock.sendMessage !== 'function') {
      await ctx.sendText('Bot belum terhubung ke WhatsApp. Coba lagi sebentar.');
      return true;
    }

    try {
      const buffer = await downloadQuotedMedia(ctx, sourceMessage, quotedInfo);
      if (!buffer) throw new Error('Buffer media kosong');
      const payload = buildMediaPayload(quotedInfo, buffer);
      await ctx.sock.sendMessage(ctx.jid, payload, { quoted: sourceMessage });
    } catch (error) {
      const cached = findViewOnce({
        id: quotedInfo.stanzaId,
        mediaKey: quotedInfo.media?.mediaKey,
        jid: ctx.jid
      });
      ctx.logger?.warn?.(
        {
          error: error.message,
          type: quotedInfo.type,
          stanzaId: quotedInfo.stanzaId,
          hasCache: Boolean(cached),
          hasMediaKey: Boolean(quotedInfo.media?.mediaKey),
          hasUrl: Boolean(quotedInfo.media?.url || quotedInfo.media?.directPath),
          recentCache: recentViewOnceIds(5)
        },
        'Gagal membuka pesan view once'
      );
      await ctx.sendText(
        'Gagal membuka pesan view once. Media mungkin sudah kedaluwarsa atau bukan media view once.'
      );
    }
    return true;
  }
};
