import config from '../../config.js';
import { fillTemplate } from '../helpers.js';
import db from '../db.js';
import { clearSession } from '../state.js';

const MENU_COMMANDS = (prefix) => [
  `${prefix}menu`,
  `${prefix}start`,
  '/menu',
  '/start',
  'menu',
  'start',
  'mulai'
];

const HELP_COMMANDS = (prefix) => [
  `${prefix}help`,
  `${prefix}bantuan`,
  '/help',
  '/bantuan',
  'help',
  'bantuan'
];

export default {
  name: 'menu',
  description: 'Menu utama, bantuan, dan navigasi tombol.',

  async onMessage(ctx, { text }) {
    const command = text.trim().toLowerCase();
    const prefix = config.bot.prefix;

    if (MENU_COMMANDS(prefix).includes(command)) {
      // Menu selalu menghentikan flow yang sedang menunggu input.
      clearSession(`validate:${ctx.jid}`);
      clearSession(`topup:${ctx.jid}`);
      await ctx.plugins.store?.cancelForMenu?.(ctx);
      db.setOptOut(ctx.jid, false);
      await ctx.sendMenu();
      return true;
    }

    if (HELP_COMMANDS(prefix).includes(command)) {
      await ctx.sendText(helpText());
      return true;
    }

    return false;
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;
    if (!id.startsWith('menu:')) return false;

    if (id === 'menu:catalog') {
      await ctx.plugins.store?.showCategories?.(ctx);
      return true;
    }

    if (id === 'menu:balance') {
      await ctx.plugins.balance?.showBalance?.(ctx);
      return true;
    }

    if (id === 'menu:help') {
      await ctx.sendText(helpText());
      return true;
    }

    if (id === 'menu:topup') {
      await ctx.plugins.topup?.showChannels?.(ctx);
      return true;
    }

    if (id === 'menu:favorites') {
      await ctx.plugins.store?.showFavorites?.(ctx);
      return true;
    }

    if (id === 'menu:history' || id === 'menu:trx') {
      await ctx.plugins.transactions?.showHistory?.(ctx);
      return true;
    }

    if (id === 'menu:search') {
      await ctx.sendText(`Ketik: *${config.bot.prefix}cari <kata>*\nContoh: ${config.bot.prefix}cari netflix`);
      return true;
    }

    if (id === 'menu:home' || id === 'menu:menu') {
      await ctx.sendMenu();
      return true;
    }

    await ctx.sendMenu();
    return true;
  }
};

export function helpText() {
  const p = config.bot.prefix;
  return [
    `*${config.bot.name} — Bantuan*`,
    '',
    'Gunakan tombol menu untuk navigasi. Kamu juga bisa mengetik:',
    `• ${p}menu — tampilkan menu`,
    `• ${p}katalog — lihat produk per kategori`,
    `• ${p}cari <kata> — cari produk`,
    `• ${p}favorit — produk favorit`,
    `• ${p}topup — isi saldo reseller`,
    `• ${p}riwayat — riwayat pesanan`,
    `• ${p}trx <ref_id> — cek status transaksi`,
    `• ${p}saldo — cek saldo reseller (admin)`,
    `• ${p}admin — panel admin: saldo, mutasi, statistik (owner)`,
    `• ${p}stop — berhenti menerima broadcast`,
    '',
    'Cara order: pilih produk, isi target/ID jika diminta, konfirmasi, lalu bot membuat transaksi.',
    'Tekan tombol *Check ID* sebelum order untuk produk game/e-wallet yang mendukung cek ID.'
  ].join('\n');
}

export function welcomeText() {
  return fillTemplate(config.bot.welcome, { name: config.bot.name });
}
