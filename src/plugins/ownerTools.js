import config from '../../config.js';
import { footerText, truncate } from '../helpers.js';
import { getBotMode, setBotMode } from '../services/botSettings.js';
import { groupCommandPrefixes } from '../services/groupStore.js';

/**
 * Alat owner (akszyn): mode bot (publik/pribadi), bio bot, daftar plugin.
 * Hanya bisa dipakai nomor owner.
 */

const COMMANDS = new Set(['mode', 'setbio', 'plugins', 'pluginlist']);
const BIO_MAX = 139;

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

export default {
  name: 'ownerTools',
  description: 'Alat owner: mode bot (publik/pribadi), setbio, dan daftar plugin aktif.',

  async onMessage(ctx, { text }) {
    if (!config.features.ownerTools) return false;
    const parsed = parseCommand(text);
    if (!parsed || !COMMANDS.has(parsed.cmd)) return false;
    if (!ctx.isOwner) {
      await ctx.sendText('❌ Perintah ini khusus owner bot.');
      return true;
    }
    const { cmd, body, prefix } = parsed;

    if (cmd === 'mode') {
      if (!body) {
        const mode = getBotMode();
        await ctx.sendText(
          `🤖 *Mode Bot*: ${mode === 'Pribadi' ? '🔒 Pribadi' : '🔓 Publik'}\n\n` +
            `• *${prefix}mode public* — semua user dilayani.\n` +
            `• *${prefix}mode self* — hanya owner yang dilayani.\n\n${footerText()}`
        );
        return true;
      }
      if (!/^(public|publik|self|pribadi|private)$/i.test(body)) {
        await ctx.sendText(`Gunakan: *${prefix}mode public* atau *${prefix}mode self*`);
        return true;
      }
      const mode = setBotMode(body);
      await ctx.sendText(
        mode === 'Pribadi'
          ? '🔒 Mode bot diubah ke *Pribadi*. Hanya owner yang dilayani.'
          : '🔓 Mode bot diubah ke *Publik*. Semua user dilayani.'
      );
      return true;
    }

    if (cmd === 'setbio') {
      const bio = body.replace(/\s+/g, ' ').trim();
      if (!bio) {
        await ctx.sendText(`Gunakan: *${prefix}setbio <teks>* (maks ${BIO_MAX} karakter)`);
        return true;
      }
      if (bio.length > BIO_MAX) {
        await ctx.sendText(`❌ Bio terlalu panjang (${bio.length}/${BIO_MAX} karakter).`);
        return true;
      }
      if (typeof ctx.sock?.updateProfileStatus !== 'function') {
        await ctx.sendText('❌ Perangkat ini tidak mendukung ubah bio.');
        return true;
      }
      try {
        await ctx.sock.updateProfileStatus(bio);
        await ctx.sendText(`✅ Bio bot diperbarui:\n${truncate(bio, BIO_MAX)}`);
      } catch (error) {
        await ctx.sendText(`❌ Gagal ubah bio: ${truncate(error.message, 160)}`);
      }
      return true;
    }

    // plugins / pluginlist
    const names = Object.keys(ctx.plugins || {}).sort();
    if (!names.length) {
      await ctx.sendText('Belum ada plugin yang dimuat.');
      return true;
    }
    const lines = names.map((name, index) => {
      const active = ctx.config?.features?.[name] !== false;
      return `${index + 1}. ${name} — ${active ? '✅ aktif' : '❌ nonaktif'}`;
    });
    await ctx.sendText(`🧩 *Plugin (${names.length})*\n\n${lines.join('\n')}`);
    return true;
  }
};
