import config from '../../config.js';
import { truncate } from '../helpers.js';
import { parseGroupCommand, resolveMember, userPart } from '../services/groupStore.js';
import { fetchAvatar } from '../services/welcomeCard.js';

/** Stalk tanpa API key: WhatsApp (langsung dari koneksi bot), Minecraft, dan Geometry Dash. */

const COMMANDS = ['wastalk', 'mcavatar', 'stalkgd'];
const MC_STYLES = { muka: 'avatar', kepala: 'head', badan: 'body' };
const number = (value) => Number(value || 0).toLocaleString('id-ID');

class NotFound extends Error {}

async function request(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (response.status === 404) throw new NotFound();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function wastalk(ctx, args) {
  const typed = args.join('').replace(/\D/g, '').replace(/^0/, '62');
  const picked = ctx.quoted?.sender || ctx.mentionedJids?.[0];
  const jid = picked ? resolveMember(ctx.participants, [picked])?.mentionJid || picked : typed.length >= 8 && `${typed}@s.whatsapp.net`;
  if (!jid) return ctx.sendText(`Gunakan: *${config.bot.prefix}wastalk 628xxx*, tag orangnya, atau balas pesannya.`);
  if (!picked) {
    const [found] = (await ctx.sock.onWhatsApp(jid)) || [];
    if (!found?.exists) return ctx.sendText('❌ Nomor itu tidak terdaftar di WhatsApp.');
  }
  const [avatar, statuses, business] = await Promise.all([
    fetchAvatar(ctx.sock, [jid]),
    ctx.sock.fetchStatus?.(jid).catch(() => null),
    ctx.sock.getBusinessProfile?.(jid).catch(() => null)
  ]);
  const status = statuses?.[0]?.status?.status;
  const isPhone = jid.endsWith('@s.whatsapp.net');
  const text = [
    '*📱 Profil WhatsApp*',
    isPhone ? `Nomor: +${userPart(jid)}\nLink: wa.me/${userPart(jid)}` : 'Nomor: disembunyikan WhatsApp',
    `Info: ${status || 'disembunyikan atau kosong'}`,
    `Akun: ${business ? 'bisnis' : 'biasa'}`,
    business?.category && `Kategori: ${business.category}`,
    business?.description && `Deskripsi: ${truncate(business.description, 300)}`,
    business?.address && `Alamat: ${business.address}`,
    business?.website?.length && `Situs: ${[].concat(business.website).join(', ')}`,
    !avatar && 'Foto profil: disembunyikan atau kosong'
  ].filter(Boolean).join('\n');
  return avatar ? ctx.sendImage(avatar, text) : ctx.sendText(text);
}

async function mcavatar(ctx, [name = '', style = 'badan']) {
  const kind = MC_STYLES[style.toLowerCase()];
  if (!/^\w{2,16}$/.test(name) || !kind) return ctx.sendText(`Gunakan: *${config.bot.prefix}mcavatar <username> [badan|kepala|muka]*\nContoh: *${config.bot.prefix}mcavatar Notch kepala*`);
  const { id, name: exact } = await (await request(`https://api.mojang.com/users/profiles/minecraft/${name}`)).json();
  const image = Buffer.from(await (await request(`https://mc-heads.net/${kind}/${id}/512`)).arrayBuffer());
  return ctx.sendImage(image, `*⛏️ Minecraft Java*\nUsername: *${exact}*\nUUID: ${id}`);
}

async function stalkgd(ctx, args) {
  const name = args.join(' ');
  if (!name) return ctx.sendText(`Gunakan: *${config.bot.prefix}stalkgd <username>*`);
  const data = await (await request(`https://gdbrowser.com/api/profile/${encodeURIComponent(name)}`)).json();
  if (!data?.username) throw new NotFound();
  return ctx.sendText(
    [
      '*🔺 Geometry Dash*',
      `Username: *${data.username}*`,
      `Peringkat: ${data.rank ? `#${number(data.rank)}` : 'belum ada'}`,
      `⭐ Bintang: ${number(data.stars)}`,
      `🌙 Bulan: ${number(data.moons)}`,
      `💎 Berlian: ${number(data.diamonds)}`,
      `🪙 Koin: ${number(data.coins)} (buatan pemain: ${number(data.userCoins)})`,
      `😈 Demon: ${number(data.demons)}`,
      `🛠️ Creator point: ${number(data.cp)}`
    ].join('\n')
  );
}

const HANDLERS = { wastalk, mcavatar, stalkgd };

export default {
  name: 'profileLookup',
  description: 'Stalk WhatsApp, Minecraft, dan Geometry Dash.',
  commands: COMMANDS,

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    if (!parsed || !COMMANDS.includes(parsed.cmd)) return false;
    try {
      await HANDLERS[parsed.cmd](ctx, parsed.args);
    } catch (error) {
      if (!(error instanceof NotFound)) ctx.logger?.warn?.({ cmd: parsed.cmd, error: error.message }, 'Stalk gagal');
      await ctx.sendText(error instanceof NotFound ? '❌ Akun tidak ditemukan. Periksa lagi namanya.' : '❌ Data tidak bisa diambil sekarang. Coba lagi nanti.');
    }
    return true;
  }
};
