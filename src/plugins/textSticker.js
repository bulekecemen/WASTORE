import config from '../../config.js';
import { truncate } from '../helpers.js';
import { parseGroupCommand } from '../services/groupStore.js';
import { addStickerExif, framesToSticker, imageToSticker } from '../services/sticker.js';
import { renderBrat, renderBratFrames, renderOutlined, renderRainbowFrames } from '../services/teksStiker.js';

/** Stiker teks yang digambar sendiri, tanpa server luar. */

const brat = (theme) => async (text) => {
  const image = await renderBrat(text, theme);
  return image && imageToSticker(image, 'image/png');
};
const COMMANDS = {
  brat: brat('putih'),
  brathitam: brat('hitam'),
  brathijau: brat('hijau'),
  bratpink: brat('pink'),
  async bratrb(text) {
    const image = await renderOutlined(text);
    return image && imageToSticker(image, 'image/png');
  },
  async bratvid(text) {
    const frames = await renderBratFrames(text);
    return frames && framesToSticker(frames, 2);
  },
  async attp(text) {
    const frames = await renderRainbowFrames(text);
    return frames && framesToSticker(frames, 8);
  }
};

const ALIASES = { bratblack: 'brathitam', bratgreen: 'brathijau', bratgif: 'bratvid', bratvideo: 'bratvid', bratremovebg: 'bratrb' };

export default {
  name: 'textSticker',
  description: 'Stiker teks: brat, brathitam, brathijau, bratvid, attp.',
  commands: Object.keys(COMMANDS),
  aliases: ALIASES,

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    const cmd = parsed && (ALIASES[parsed.cmd] || parsed.cmd);
    if (!cmd || !Object.hasOwn(COMMANDS, cmd)) return false;
    const quoted = ctx.quoted?.message || {};
    const value = parsed.rest || quoted.conversation || quoted.extendedTextMessage?.text || '';
    if (!value.trim()) {
      await ctx.sendText(`Gunakan: *${config.bot.prefix}${cmd} <teks>* atau balas pesan teks.`);
      return true;
    }
    try {
      const sticker = await COMMANDS[cmd](value);
      if (!sticker) {
        await ctx.sendText('❌ Paket gambar belum terpasang. Jalankan *npm install* di folder bot.');
        return true;
      }
      await ctx.sock.sendMessage(ctx.jid, { sticker: addStickerExif(sticker, { packname: config.bot.name, author: config.owner.name }) }, { quoted: ctx.message });
    } catch (error) {
      await ctx.sendText(`❌ ${truncate(error.message, 160)}`);
    }
    return true;
  }
};
