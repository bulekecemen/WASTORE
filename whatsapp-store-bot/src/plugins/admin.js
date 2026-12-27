import config from '../../config.js';
import { isOwner, truncate, formatDateTimeLoose } from '../helpers.js';
import { toUserMessage } from '../errors.js';
import db from '../db.js';

let broadcasting = false;

export default {
  name: 'admin',
  description: 'Perintah admin: settings, broadcast dengan opt-out, statistik, locks, leaderboard.',

  async onMessage(ctx, { text }) {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();
    const prefix = config.bot.prefix;

    // Publik: berhenti dari broadcast.
    if ([`${prefix}stop`, '/stop', 'stop', 'unsubscribe'].includes(lower)) {
      db.setOptOut(ctx.jid, true);
      await ctx.sendText('Kamu sudah berhenti menerima broadcast. Kirim *menu* kapan saja untuk mengaktifkan lagi.');
      return true;
    }

    if ([`${prefix}owner`, '/owner', 'owner', 'admin'].includes(lower)) {
      await ctx.sendText(
        isOwner(ctx)
          ? 'Kamu adalah owner bot.'
          : `Hubungi admin${config.owner.numbers.length ? ` di wa.me/${config.owner.numbers[0]}` : ' melalui nomor yang tercantum di config.js'}.`
      );
      return true;
    }

    // Perintah khusus owner.
    if (lower === `${prefix}settings` || lower === '/settings') {
      if (!isOwner(ctx)) return false;
      await ctx.sendText(settingsText());
      return true;
    }

    if (lower.startsWith(`${prefix}broadcast`) || lower.startsWith('/broadcast')) {
      if (!isOwner(ctx)) return false;
      await this.broadcast(ctx, trimmed);
      return true;
    }

    if (lower === `${prefix}stats` || lower === '/stats') {
      if (!isOwner(ctx)) return false;
      await this.showStats(ctx);
      return true;
    }

    if (lower === `${prefix}locks` || lower === '/locks') {
      if (!isOwner(ctx)) return false;
      await this.showLocks(ctx);
      return true;
    }

    if (lower === `${prefix}leaderboard` || lower === '/leaderboard' || lower === `${prefix}top`) {
      if (!isOwner(ctx)) return false;
      await this.showLeaderboard(ctx);
      return true;
    }

    return false;
  },

  async broadcast(ctx, trimmed) {
    if (broadcasting) {
      await ctx.sendText('Broadcast lain sedang berjalan. Tunggu sampai selesai.');
      return;
    }

    const match = trimmed.match(/^(?:!|\/)?broadcast\s+(confirm\s+)?([\s\S]+)$/i);
    if (!match || !match[1]) {
      await ctx.sendText(
        `Gunakan: *${config.bot.prefix}broadcast confirm <pesan>*\n\nBroadcast hanya dikirim ke user yang tidak memilih berhenti (!stop).`
      );
      return;
    }

    const message = match[2].trim();
    if (!message) {
      await ctx.sendText('Pesan broadcast kosong.');
      return;
    }

    const users = db.listBroadcastUsers();
    if (!users.length) {
      await ctx.sendText('Belum ada user yang bisa menerima broadcast.');
      return;
    }

    broadcasting = true;
    let sent = 0;
    let failed = 0;
    const footer = `\n\n_${config.bot.footer.replace('{name}', config.bot.name)} — ketik ${config.bot.prefix}stop untuk berhenti._`;
    await ctx.sendText(`📣 Broadcast dimulai ke ${users.length} user...`);

    try {
      for (const user of users) {
        try {
          await ctx.sock.sendMessage(user.jid, { text: truncate(message, 3500) + footer });
          sent += 1;
        } catch (error) {
          failed += 1;
          ctx.logger?.warn?.({ jid: user.jid, error: error.message }, 'Broadcast gagal ke user');
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    } finally {
      broadcasting = false;
    }

    await ctx.sendText(`📣 Broadcast selesai. Terkirim: ${sent}, gagal: ${failed}.`);
  },

  async showStats(ctx) {
    const stats = db.statsToday();
    const statusLines = Object.entries(stats.ordersByStatus).map(([status, count]) => `• ${status}: ${count}`);
    await ctx.sendText(
      [
        '📊 *Laporan Hari Ini*',
        '',
        `Total user terdaftar: ${stats.users}`,
        `Order hari ini: ${stats.orders}`,
        ...(statusLines.length ? statusLines : ['• Belum ada order']),
        `Top up hari ini: ${stats.topups}`
      ].join('\n')
    );
  },

  async showLocks(ctx) {
    try {
      const response = await ctx.api.activeLocks();
      const locks = Array.isArray(response.data) ? response.data : Array.isArray(response) ? response : [];
      if (!locks.length) {
        await ctx.sendText('🔓 Tidak ada stok lock aktif.');
        return;
      }
      const lines = locks.slice(0, 20).map((lock) => {
        const expiry = lock.expires_at ? ` • s/d ${formatDateTimeLoose(lock.expires_at)}` : '';
        return `• ${lock.lock_token || '-'} — item ${lock.item_id ?? '-'} x${lock.quantity ?? '-'}${expiry}`;
      });
      await ctx.sendText([`🔒 *Stok Lock Aktif (${locks.length})*`, '', ...lines].join('\n'));
    } catch (error) {
      ctx.logger?.warn?.({ code: error.code }, 'Gagal ambil daftar lock');
      await ctx.sendText(`Gagal mengambil daftar lock: ${toUserMessage(error)}`);
    }
  },

  async showLeaderboard(ctx) {
    try {
      const response = await ctx.api.leaderboard();
      const rows = Array.isArray(response.data) ? response.data : Array.isArray(response.data?.data) ? response.data.data : [];
      if (!rows.length) {
        await ctx.sendText('Leaderboard masih kosong.');
        return;
      }
      const lines = rows.slice(0, 10).map((row, index) => {
        const name = maskSensitive(row.name || row.username || row.reseller || 'Reseller');
        const score = row.total ?? row.score ?? row.amount ?? row.points ?? row.omzet ?? '-';
        return `${index + 1}. ${name} — ${score}`;
      });
      await ctx.sendText(['🏆 *Top 10 Reseller*', '', ...lines].join('\n'));
    } catch (error) {
      ctx.logger?.warn?.({ code: error.code }, 'Gagal ambil leaderboard');
      await ctx.sendText(`Gagal mengambil leaderboard: ${toUserMessage(error)}`);
    }
  }
};

// Sensor nomor panjang dan email sebelum ditampilkan.
function maskSensitive(value) {
  let text = String(value ?? '');
  text = text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
  text = text.replace(/\d{5,}/g, (match) => `${match.slice(0, 2)}${'*'.repeat(Math.max(3, match.length - 4))}${match.slice(-2)}`);
  return truncate(text, 40);
}

function settingsText() {
  const safeConfig = {
    bot: {
      name: config.bot.name,
      prefix: config.bot.prefix,
      loginMethod: config.bot.loginMethod,
      onlyDirectChat: config.bot.onlyDirectChat
    },
    features: config.features,
    balance: config.balance,
    sekalipay: {
      baseUrl: config.sekalipay.baseUrl,
      orderPayloadStyle: config.sekalipay.orderPayloadStyle,
      defaultQuantity: config.sekalipay.defaultQuantity,
      maxCatalogRows: config.sekalipay.maxCatalogRows,
      pageSize: config.sekalipay.pageSize,
      apiKeyConfigured: Boolean(config.sekalipay.apiKey)
    },
    store: {
      currency: config.store.currency,
      orderExpireMs: config.store.orderExpireMs,
      noteRequiredFor: config.store.noteRequiredFor,
      askNoteForManual: config.store.askNoteForManual,
      useStockLock: config.store.useStockLock,
      lockDurationSec: config.store.lockDurationSec,
      maxQuantity: config.store.maxQuantity,
      usePurchaseCheck: config.store.usePurchaseCheck
    },
    notifications: config.notifications,
    rateLimit: config.rateLimit,
    ownerCount: config.owner.numbers.length
  };

  return `*Pengaturan Aktif*\n\`\`\`json\n${JSON.stringify(safeConfig, null, 2)}\n\`\`\``;
}
