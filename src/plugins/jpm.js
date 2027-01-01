import config from '../../config.js';
import { downloadMediaMessage } from 'baileys';
import db from '../db.js';
import { footerText, truncate } from '../helpers.js';
import { digitsOf, groupCommandPrefixes, participantJid, resolveMember, userPart } from '../services/groupStore.js';

/**
 * JPM (Jualan Per Mood) / broadcast ke semua grup (akszyn).
 * jpmht menyebut member tanpa menulis daftarnya; autojpm mengulang teks tersimpan.
 * Khusus owner. Ada jeda antar grup, batas jumlah grup, dan bisa dihentikan.
 */

const COMMANDS = new Set(['jpm', 'jpmtag', 'jpmht', 'jpmstop', 'jpmlist', 'autojpm', 'blacklistjpm', 'setdelayjpm']);
const AUTO_MIN_MINUTES = 60;
let autoTimer = null;
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'documentMessage', 'audioMessage', 'stickerMessage'];
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;

let activeJob = null;

function parseCommand(text) {
  const trimmed = String(text || '').trim();
  const prefixes = groupCommandPrefixes();
  const used = prefixes.find((item) => trimmed.startsWith(item));
  if (!used) return null;
  const rest = trimmed.slice(used.length).trim();
  if (!rest) return null;
  const [head, ...others] = rest.split(/\s+/);
  return { cmd: head.toLowerCase(), body: others.join(' ').trim(), prefix: used };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function jpmConfig() {
  const source = config.broadcast?.jpm || {};
  const delayMs = Math.max(0, Math.min(Number(db.getSetting('jpm.delayMs') ?? source.delayMs) || 4000, 60_000));
  const maxGroups = Math.max(1, Math.min(Number(source.maxGroups) || 200, 1000));
  const maxTagMembers = Math.max(1, Math.min(Number(source.maxTagMembers) || 1000, 2000));
  return { delayMs, maxGroups, maxTagMembers };
}

/** Daftar grup yang diikuti bot, urut dan hanya JID grup. */
export async function listBotGroups(sock) {
  if (typeof sock?.groupFetchAllParticipating !== 'function') return [];
  const raw = await sock.groupFetchAllParticipating();
  return Object.values(raw || {})
    .filter((group) => typeof group?.id === 'string' && group.id.endsWith('@g.us'))
    .sort((a, b) => a.id.localeCompare(b.id));
}

const getBlacklist = () => db.getSetting('jpm.blacklist') || [];

/** Grup tujuan JPM: semua grup bot kecuali yang dikecualikan. */
export async function jpmTargets(sock) {
  const skipped = new Set(getBlacklist());
  return (await listBotGroups(sock)).filter((group) => !skipped.has(group.id)).slice(0, jpmConfig().maxGroups);
}

/** Kirim ke semua target dengan jeda. Hanya satu JPM yang berjalan pada satu waktu. */
async function runJpm({ sock, logger }, targets, buildPayload) {
  const job = { cancelled: false, sent: 0, failed: 0, total: targets.length };
  activeJob = job;
  const { delayMs } = jpmConfig();
  try {
    for (const [index, group] of targets.entries()) {
      if (job.cancelled) break;
      try {
        await sock.sendMessage(group.id, await buildPayload(group));
        job.sent += 1;
      } catch (error) {
        job.failed += 1;
        logger?.warn?.({ jid: group.id, error: error.message }, 'akszyn: JPM gagal kirim');
      }
      if (index < targets.length - 1 && delayMs > 0 && !job.cancelled) await sleep(delayMs);
    }
  } finally {
    activeJob = null;
  }
  return job;
}

/** Jalankan autojpm bila sudah waktunya. */
export async function runAutoJpm(runtime, now = Date.now()) {
  const auto = db.getSetting('jpm.auto');
  if (!auto?.text || activeJob || !runtime.sock || now < auto.nextAt) return null;
  // Jadwal berikutnya disimpan dulu supaya restart di tengah jalan tidak mengirim ulang.
  db.setSetting('jpm.auto', { ...auto, nextAt: now + auto.minutes * 60_000 });
  return runJpm(runtime, await jpmTargets(runtime.sock), () => ({ text: auto.text }));
}

async function handleAutoJpm(ctx, body, prefix) {
  if (/^off$/i.test(body)) {
    db.setSetting('jpm.auto', null);
    return ctx.sendText('✅ JPM otomatis dimatikan.');
  }
  const match = body.match(/^on\s+(\d+)\s*\|\s*([\s\S]+)$/i);
  if (match) {
    const minutes = Number(match[1]);
    if (minutes < AUTO_MIN_MINUTES || minutes > 10_080) return ctx.sendText(`❌ Jeda minimal ${AUTO_MIN_MINUTES} menit dan maksimal 10080 menit, supaya nomor bot tidak cepat diblokir.`);
    db.setSetting('jpm.auto', { text: truncate(match[2].trim(), 3000), minutes, nextAt: Date.now() + minutes * 60_000 });
    return ctx.sendText(`✅ JPM otomatis aktif setiap *${minutes} menit*. Kiriman pertama ${minutes} menit lagi.\nMatikan: *${prefix}autojpm off*`);
  }
  const auto = db.getSetting('jpm.auto');
  const status = auto ? `✅ aktif, tiap ${auto.minutes} menit\nTeks: ${truncate(auto.text, 200)}` : '❌ nonaktif';
  return ctx.sendText(`*🔁 JPM otomatis*: ${status}\n\nNyalakan: *${prefix}autojpm on <menit> | <teks>*\nMatikan: *${prefix}autojpm off*`);
}

async function handleBlacklist(ctx, body, prefix) {
  const [action = '', id = ''] = body.toLowerCase().split(/\s+/);
  const list = getBlacklist();
  const target = id || (ctx.isGroup ? ctx.jid : '');
  if (action === 'add' || action === 'del') {
    if (!/^[\d-]+@g\.us$/.test(target)) return ctx.sendText(`Ketik *${prefix}blacklistjpm ${action}* di dalam grupnya, atau *${prefix}blacklistjpm ${action} <id grup>*. ID ada di *${prefix}jpmlist*.`);
    db.setSetting('jpm.blacklist', action === 'add' ? [...new Set([...list, target])] : list.filter((item) => item !== target));
    return ctx.sendText(action === 'add' ? '✅ Grup ini tidak akan menerima JPM.' : '✅ Grup ini menerima JPM lagi.');
  }
  return ctx.sendText(`*🚫 Grup tanpa JPM (${list.length})*\n${list.join('\n') || '-'}\n\nAtur: *${prefix}blacklistjpm add* / *del* di dalam grup.`);
}

/** Ambil media dari pesan yang di-reply (gambar/video/dokumen/audio/stiker). */
async function buildQuotedMedia(ctx, caption) {
  const quoted = ctx.quoted;
  if (!quoted?.message) return null;
  const key = MEDIA_KEYS.find((name) => quoted.message[name]);
  if (!key) return null;
  const node = quoted.message[key];
  const size = Number(node?.fileLength || 0);
  if (size > MAX_MEDIA_BYTES) throw new Error('Media terlalu besar (maks 16 MB).');

  const buffer = await downloadMediaMessage(
    {
      key: {
        remoteJid: ctx.jid,
        id: quoted.key?.id,
        participant: quoted.key?.participant,
        fromMe: false
      },
      message: quoted.message
    },
    'buffer',
    {},
    { logger: ctx.logger, reuploadRequest: ctx.sock?.updateMediaMessage }
  );
  if (!buffer || !buffer.length) throw new Error('Media gagal diunduh.');

  const kind = key.replace('Message', '');
  if (kind === 'image') return { image: buffer, caption, mimetype: node.mimetype || undefined };
  if (kind === 'video') {
    return { video: buffer, caption, mimetype: node.mimetype || undefined, gifPlayback: Boolean(node.gifPlayback) };
  }
  if (kind === 'audio') return { audio: buffer, mimetype: node.mimetype || 'audio/mp4', ptt: Boolean(node.ptt) };
  if (kind === 'document') {
    return {
      document: buffer,
      mimetype: node.mimetype || 'application/octet-stream',
      fileName: truncate(node.fileName || 'file', 80),
      caption
    };
  }
  return { sticker: buffer };
}

/** Susun mention semua member grup untuk JPM tag. */
async function groupMentions(ctx, jid, maxMembers) {
  if (typeof ctx.sock?.groupMetadata !== 'function') return { mentions: [], labels: [] };
  try {
    const meta = await ctx.sock.groupMetadata(jid);
    const participants = Array.isArray(meta?.participants) ? meta.participants : [];
    const jids = [];
    for (const participant of participants.slice(0, maxMembers)) {
      const resolved = resolveMember([participant], [participantJid(participant)]);
      const target = resolved?.mentionJid || participantJid(participant);
      if (target) jids.push(target);
    }
    const unique = [...new Map(jids.map((item) => [userPart(item) || item, item])).values()];
    return { mentions: unique, labels: unique.map((item) => `@${digitsOf(item) || userPart(item)}`) };
  } catch {
    return { mentions: [], labels: [] };
  }
}

export default {
  name: 'jpm',
  description: 'Broadcast owner ke semua grup (JPM): jpm, jpmtag, jpmht, autojpm, blacklistjpm, setdelayjpm.',

  init({ getSock, logger }) {
    clearInterval(autoTimer);
    autoTimer = setInterval(() => {
      void runAutoJpm({ sock: getSock?.(), logger }).catch((error) => logger?.warn?.({ error: error.message }, 'JPM otomatis gagal'));
    }, 60_000);
    autoTimer.unref?.();
  },

  async onMessage(ctx, { text }) {
    if (!config.features.jpm) return false;
    const parsed = parseCommand(text);
    if (!parsed || !COMMANDS.has(parsed.cmd)) return false;
    const { cmd, body, prefix } = parsed;

    if (!ctx.isOwner) {
      await ctx.sendText('❌ Perintah JPM khusus owner bot.');
      return true;
    }

    if (cmd === 'jpmstop') {
      if (!activeJob) {
        await ctx.sendText('ℹ️ Tidak ada JPM yang sedang berjalan.');
        return true;
      }
      activeJob.cancelled = true;
      await ctx.sendText('⏹️ JPM akan dihentikan setelah pesan yang sedang dikirim selesai.');
      return true;
    }

    if (cmd === 'autojpm') {
      await handleAutoJpm(ctx, body, prefix);
      return true;
    }

    if (cmd === 'blacklistjpm') {
      await handleBlacklist(ctx, body, prefix);
      return true;
    }

    if (cmd === 'setdelayjpm') {
      const seconds = Number(body);
      if (!(seconds >= 2 && seconds <= 60)) {
        await ctx.sendText(`Jeda JPM sekarang *${jpmConfig().delayMs / 1000} detik*.\nUbah: *${prefix}setdelayjpm <2-60>*`);
        return true;
      }
      db.setSetting('jpm.delayMs', Math.round(seconds * 1000));
      await ctx.sendText(`✅ Jeda antar grup menjadi *${seconds} detik*.`);
      return true;
    }

    if (cmd === 'jpmlist') {
      let groups = [];
      try {
        groups = await listBotGroups(ctx.sock);
      } catch (error) {
        await ctx.sendText(`❌ Gagal mengambil daftar grup: ${truncate(error.message, 160)}`);
        return true;
      }
      const { delayMs, maxGroups } = jpmConfig();
      const lines = groups.slice(0, 30).map((group, index) => `${index + 1}. ${group.id}`);
      await ctx.sendText(
        `📋 *Grup Bot (${groups.length})*\n\n${lines.join('\n') || '-'}` +
          `${groups.length > 30 ? '\n…' : ''}\n\n` +
          `Target maksimal: ${Math.min(groups.length, maxGroups)} grup\nJeda: ${delayMs} ms\n\n` +
          `Kirim: *${prefix}jpm <teks>* (atau reply media) atau *${prefix}jpmtag <teks>*`
      );
      return true;
    }

    // jpm / jpmtag
    if (activeJob) {
      await ctx.sendText('⚠️ JPM lain masih berjalan. Tunggu selesai atau ketik *jpmstop*.');
      return true;
    }

    let media = null;
    if (ctx.quoted?.message) {
      try {
        media = await buildQuotedMedia(ctx, body);
      } catch (error) {
        await ctx.sendText(`❌ ${truncate(error.message, 160)}`);
        return true;
      }
    }

    if (!body && !media) {
      await ctx.sendText(
        `Gunakan: *${prefix}jpm <teks>* atau reply foto/video/dokumen/audio dengan *${prefix}jpm <caption>*.\n` +
          `Versi tag semua member: *${prefix}jpmtag <teks>*\n` +
          `Tag tanpa daftar nama: *${prefix}jpmht <teks>*\n` +
          `Lihat grup: *${prefix}jpmlist* • Hentikan: *${prefix}jpmstop*`
      );
      return true;
    }

    let targets = [];
    try {
      targets = await jpmTargets(ctx.sock);
    } catch (error) {
      await ctx.sendText(`❌ Gagal mengambil daftar grup: ${truncate(error.message, 160)}`);
      return true;
    }
    if (!targets.length) {
      await ctx.sendText('❌ Bot tidak tergabung di grup mana pun.');
      return true;
    }

    const { delayMs, maxTagMembers } = jpmConfig();
    const label = { jpmtag: 'JPM TAG', jpmht: 'JPM HIDETAG' }[cmd] || 'JPM';
    const baseText = truncate(body || '', 3000);

    await ctx.sendText(
      `*▢ PROSES ${label}*\n` +
        `• Total grup : ${targets.length}\n` +
        `• Tipe : ${media ? 'Media + Teks' : 'Teks'}\n` +
        `• Jeda : ${delayMs} ms\n` +
        `• Status : jalan (ketik *${prefix}jpmstop* untuk berhenti)`
    );

    const job = await runJpm(ctx, targets, async (group) => {
      if (cmd === 'jpm') return media ? { ...media } : { text: baseText };
      const { mentions, labels } = await groupMentions(ctx, group.id, maxTagMembers);
      const tagged = cmd === 'jpmtag' ? `${baseText}${baseText ? '\n\n' : ''}${labels.join(' ')}`.trim() : baseText;
      return media ? { ...media, caption: tagged, mentions } : { text: tagged, mentions };
    });

    await ctx.sendText(
      `*▢ ${label} ${job.cancelled ? 'DIHENTIKAN' : 'SELESAI'}*\n` +
        `• Berhasil : ${job.sent} grup\n` +
        `• Gagal : ${job.failed} grup\n` +
        `• Target : ${job.total} grup\n\n${footerText()}`
    );
    return true;
  }
};
