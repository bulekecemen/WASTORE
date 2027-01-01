import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../../config.js';
import { runFfmpeg, withTempDir } from '../services/ffmpeg.js';
import { parseGroupCommand } from '../services/groupStore.js';
import { downloadMedia, findMedia } from '../services/mediaSource.js';

/** Efek audio dan voice note memakai ffmpeg, tanpa internet. (Filter diadaptasi dari paket V10, Apache-2.0.) */

export const EFFECTS = {
  bass: ['Bass lebih kuat', 'equalizer=f=94:width_type=o:width=2:g=18'],
  blown: ['Suara pecah', 'acrusher=.1:1:64:0:log'],
  chorus: ['Paduan suara', 'chorus=0.7:0.9:55:0.4:0.25:2'],
  deep: ['Suara berat', 'asetrate=44100*2/3,aresample=44100'],
  distortion: ['Distorsi gitar', 'acrusher=level_in=6:level_out=1:bits=8:mode=log:aa=1'],
  earrape: ['Sangat keras', 'volume=12'],
  echo: ['Gema', 'aecho=0.8:0.9:1000:0.3'],
  fast: ['Dipercepat', 'atempo=1.5'],
  fat: ['Suara gemuk', 'asetrate=44100*0.8,aresample=44100,atempo=1.25'],
  flanger: ['Flanger', 'flanger=delay=5:depth=4:speed=0.5'],
  nightcore: ['Nightcore', 'asetrate=44100*1.25,aresample=44100,atempo=1.06'],
  reverb: ['Ruangan besar', 'aecho=0.8:0.88:60|120|180:0.4|0.3|0.2'],
  robot: ['Suara robot', "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75"],
  slow: ['Diperlambat', 'atempo=0.75'],
  smooth: ['Suara lembut', 'highpass=f=80,lowpass=f=6000,acompressor'],
  tremolo: ['Tremolo', 'tremolo=f=6:d=0.8'],
  tupai: ['Suara tupai', 'asetrate=44100*1.6,aresample=44100'],
  audio8d: ['Suara berputar', 'apulsator=hz=0.125']
};
const TOOLS = new Set(['efekaudio', 'potongaudio', 'pitch']);
const MAX_SECONDS = 600;

/** "90", "1:30", atau "01:02:03" menjadi detik. */
export function parseTime(value = '') {
  if (!/^\d{1,2}(:\d{1,2}){0,2}$|^\d{1,4}$/.test(value)) return null;
  return value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

export async function convertAudio(buffer, filter, extra = []) {
  return withTempDir(async (dir) => {
    const input = path.join(dir, 'in');
    const output = path.join(dir, 'out.mp3');
    await fs.writeFile(input, buffer);
    await runFfmpeg(['-y', '-i', input, ...extra, '-vn', ...(filter ? ['-af', `aresample=44100,${filter}`] : []), '-t', String(MAX_SECONDS), '-c:a', 'libmp3lame', '-b:a', '128k', output], { timeout: 120_000 });
    return fs.readFile(output);
  });
}

const listText = (p) =>
  ['*🎚️ Efek Audio*', 'Balas audio atau voice note dengan:', '', ...Object.entries(EFFECTS).map(([name, [info]]) => `• *${p}${name}*: ${info}`), `• *${p}pitch 1.3*: nada 0.5 sampai 2`, `• *${p}potongaudio 0:10 0:40*: ambil sebagian`].join('\n');

export default {
  name: 'audioEffects',
  description: 'Efek audio dengan ffmpeg: bass, robot, nightcore, potongaudio, dll.',
  commands: [...Object.keys(EFFECTS), ...TOOLS],

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    if (!parsed || !(Object.hasOwn(EFFECTS, parsed.cmd) || TOOLS.has(parsed.cmd))) return false;
    const { cmd, args } = parsed;
    const p = config.bot.prefix;
    if (cmd === 'efekaudio') {
      await ctx.sendText(listText(p));
      return true;
    }
    let filter = EFFECTS[cmd]?.[1];
    let extra = [];
    if (cmd === 'pitch') {
      const factor = Number(String(args[0] || '').replace(',', '.'));
      if (!(factor >= 0.5 && factor <= 2)) {
        await ctx.sendText(`Balas audio dengan *${p}pitch <0.5-2>*, contoh: *${p}pitch 1.3*`);
        return true;
      }
      // Ubah nada tanpa mengubah durasi.
      filter = `asetrate=44100*${factor},aresample=44100,atempo=${(1 / factor).toFixed(4)}`;
    }
    if (cmd === 'potongaudio') {
      const [start, end] = args.slice(0, 2).map(parseTime);
      if (start === null || start === undefined || !(end > start)) {
        await ctx.sendText(`Balas audio dengan *${p}potongaudio <mulai> <selesai>*, contoh: *${p}potongaudio 0:10 0:40*`);
        return true;
      }
      extra = ['-ss', String(start), '-to', String(end)];
    }
    const source = findMedia(ctx, ['audioMessage', 'videoMessage']);
    if (!source) {
      await ctx.sendText(`Balas audio, voice note, atau video dengan *${p}${cmd}*.\nDaftar efek: *${p}efekaudio*`);
      return true;
    }
    try {
      await ctx.react?.('🕕');
      const audio = await convertAudio(await downloadMedia(ctx, source), filter, extra);
      await ctx.sock.sendMessage(ctx.jid, { audio, mimetype: 'audio/mpeg' }, { quoted: ctx.message });
      await ctx.react?.('✅');
    } catch (error) {
      ctx.logger?.warn?.({ cmd, error: error.message }, 'Efek audio gagal');
      await ctx.sendText(/tidak ditemukan|terlalu besar|diunduh/i.test(error.message) ? `❌ ${error.message}` : '❌ Audio tidak bisa diproses. Coba file lain.');
    }
    return true;
  }
};
