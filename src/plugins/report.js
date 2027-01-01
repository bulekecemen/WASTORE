import config from '../../config.js';
import { cleanNumber, formatUptime, truncate } from '../helpers.js';
import { getBotMode } from '../services/botSettings.js';
import { parseGroupCommand, userPart } from '../services/groupStore.js';

/** Lapor ke owner, lama bot menyala, dan ID chat. */

const COMMANDS = ['lapor', 'runtime', 'cekid'];
const COOLDOWN_MS = 60_000;
const lastReport = new Map();

async function report(ctx, rest) {
  const quoted = ctx.quoted?.message?.conversation || ctx.quoted?.message?.extendedTextMessage?.text || '';
  const text = [rest, quoted && `Pesan yang dibalas: ${quoted}`].filter(Boolean).join('\n\n').trim();
  if (text.length < 5) return ctx.sendText(`Gunakan: *${config.bot.prefix}lapor <masalah atau saran>*`);
  const sender = ctx.senderNumber || userPart(ctx.jid);
  const wait = COOLDOWN_MS - (Date.now() - (lastReport.get(sender) || 0));
  if (wait > 0) return ctx.sendText(`⏳ Tunggu ${Math.ceil(wait / 1000)} detik sebelum melapor lagi.`);
  if (lastReport.size > 1000) lastReport.clear();
  lastReport.set(sender, Date.now());
  const message = `📩 *Laporan baru*\nDari: ${ctx.message?.pushName || '-'} (${sender})\nChat: ${ctx.isGroup ? ctx.groupMetadata?.subject || 'grup' : 'pribadi'}\n\n${truncate(text, 2000)}`;
  const owners = config.owner.numbers.map(cleanNumber).filter(Boolean);
  const results = await Promise.allSettled(owners.map((owner) => ctx.sock.sendMessage(`${owner}@s.whatsapp.net`, { text: message })));
  if (results.some((result) => result.status === 'fulfilled')) return ctx.sendText('✅ Laporanmu sudah dikirim ke owner.');
  lastReport.delete(sender);
  return ctx.sendText('❌ Laporan gagal dikirim. Coba lagi nanti.');
}

export default {
  name: 'report',
  description: 'Lapor ke owner, runtime, dan cekid.',
  commands: COMMANDS,

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    if (!parsed || !COMMANDS.includes(parsed.cmd)) return false;
    if (parsed.cmd === 'lapor') await report(ctx, parsed.rest);
    else if (parsed.cmd === 'runtime') await ctx.sendText(`⏱️ Bot menyala selama *${formatUptime(process.uptime())}*\nMode: ${getBotMode()}`);
    else await ctx.sendText([`🆔 ID chat: ${ctx.jid}`, ctx.isGroup && `ID kamu: ${ctx.sender}`, ctx.quoted?.sender && `ID yang dibalas: ${ctx.quoted.sender}`].filter(Boolean).join('\n'));
    return true;
  }
};
