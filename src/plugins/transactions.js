import { getBill } from '../services/casaku.js';
import config from '../../config.js';
import { isOwner, sendTextWithButtons, truncate, formatRupiah, userJidOf, loadMenuImage } from '../helpers.js';
import { menuFrame } from '../services/menuFrame.js';
import { formatTransaction, formatTopup } from '../order.js';
import { isOrderSuccess, sendReceipt } from '../services/receipt.js';
import { toUserMessage } from '../errors.js';
import { detectKind, ownershipAllowed, refreshStoredRecord } from '../transactions-service.js';
import db from '../db.js';
import { groupCommandPrefixes } from '../services/groupStore.js';

export default {
  name: 'transactions',
  description: 'Riwayat pesanan, cek status transaksi, dan tombol detail.',

  async onMessage(ctx, { text }) {
    const lower = text.trim().toLowerCase();
    const prefix = config.bot.prefix;

    if ([`${prefix}riwayat`, '/riwayat', 'riwayat', `${prefix}history`].includes(lower)) {
      await this.showHistory(ctx);
      return true;
    }

    const receipt = text.trim().match(/^([^a-z0-9\s])struk(?:\s+(\S+))?$/i);
    if (receipt && groupCommandPrefixes(prefix).includes(receipt[1])) {
      await this.showReceipt(ctx, receipt[2] || '');
      return true;
    }

    if (lower.startsWith(`${prefix}trx `) || lower.startsWith('/trx ') || lower.startsWith('trx ')) {
      const refId = text.trim().split(/\s+/).slice(1).join(' ').trim();
      if (!refId) {
        await ctx.sendText(`Gunakan: ${prefix}trx <ref_id>`);
        return true;
      }
      await this.showDetail(ctx, refId);
      return true;
    }

    return false;
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;

    if (id === 'trx:history' || id === 'menu:history') {
      await this.showHistory(ctx);
      return true;
    }

    if (id.startsWith('trx:detail:') || id.startsWith('trx:refresh:')) {
      const refId = id.split(':').slice(2).join(':');
      await this.showDetail(ctx, refId);
      return true;
    }

    if (id.startsWith('trx:receipt:')) {
      await this.showReceipt(ctx, id.slice('trx:receipt:'.length));
      return true;
    }

    return false;
  },

  // Kirim ulang struk. Tanpa ref: order sukses terakhir milik pengirim.
  async showReceipt(ctx, refId = '') {
    const record = refId
      ? db.getOrder(refId)
      : db.listUserOrders(userJidOf(ctx)).filter((order) => ['completed', 'success', 'succeeded'].includes(order.status)).at(-1);
    if (!record || !ownershipAllowed(ctx, record)) {
      await ctx.sendText(refId ? 'Transaksi tidak ditemukan.' : 'Belum ada order selesai untuk dibuatkan struk.');
      return;
    }
    try {
      const response = await ctx.api.transaction(record.refId);
      if (!isOrderSuccess(response)) {
        await ctx.sendText('Struk tersedia setelah order selesai.');
        return;
      }
      const sent = await sendReceipt({ sock: ctx.sock, jid: ctx.jid, payload: response, refId: record.refId, logger: ctx.logger, force: true });
      if (!sent) await ctx.sendText(formatTransaction(response, { title: '🧾 *Struk Order*' }));
    } catch (error) {
      ctx.logger?.warn?.({ refId: record.refId, code: error.code }, 'Gagal mengambil data struk');
      await ctx.sendText(`Gagal mengambil transaksi: ${toUserMessage(error)}`);
    }
  },

  async showHistory(ctx) {
    const orders = db.listUserOrders(userJidOf(ctx)).slice(-8).reverse();

    if (!orders.length) {
      await ctx.sendButtons({
        title: '🧾 Riwayat Order',
        body: 'Kamu belum punya riwayat pesanan.',
        footer: config.bot.footer.replace('{name}', config.bot.name),
        buttons: [
          { id: 'menu:catalog', text: '🛒 Katalog' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
      return;
    }

    const rows = orders.map((record) => ({
      id: `trx:detail:${record.refId}`,
      title: truncate(record.itemName || record.refId, 24),
      description: truncate(
        `${record.status || 'pending'} • ${formatRupiah(record.total || record.price || 0)} • ${record.refId}`,
        72
      )
    }));

    await ctx.sendList({
      title: '🧾 Riwayat Order',
      image: loadMenuImage('history'),
      body: menuFrame('🧾 Riwayat Order', [
        { title: 'Info', lines: [`◦ Ditampilkan : ${orders.length} pesanan terakhir`, 'Pilih pesanan untuk melihat status terbaru.'] }
      ]),
      footer: config.bot.footer.replace('{name}', config.bot.name),
      buttonText: 'Lihat Detail',
      sections: [{ title: 'Pesanan terakhir', rows }]
    });
  },

  async showDetail(ctx, refId) {
    const orderRecord = db.getOrder(refId);
    const topupRecord = db.getTopup(refId);
    const record = orderRecord || topupRecord || null;

    if (!ownershipAllowed(ctx, record)) {
      await ctx.sendText('Transaksi tidak ditemukan.');
      return;
    }

    try {
      const response = await getBill(ctx.api, refId);
      const previousStatus = record?.lastStatus || record?.status || null;
      const updated = refreshStoredRecord(response, record || { refId, jid: userJidOf(ctx) });

      const isTopup = record?.kind === 'topup' || (!record && detectKind(null, response) === 'topup');
      const text = isTopup
        ? formatTopup(response, { title: '🔎 *Status Top Up*' })
        : formatTransaction(response, { title: '🔎 *Status Transaksi*' });

      const statusChanged = updated && previousStatus && updated.status !== String(previousStatus).toLowerCase();
      await sendTextWithButtons(ctx, statusChanged ? `${text}\n\n🔄 Status diperbarui.` : text, {
        footer: config.bot.footer.replace('{name}', config.bot.name),
        buttons: [
          !isTopup && isOrderSuccess(response)
            ? { id: `trx:receipt:${refId}`, text: '🧾 Struk' }
            : { id: `trx:refresh:${refId}`, text: '🔄 Refresh' },
          { id: 'menu:history', text: '🧾 Riwayat' },
          { id: 'menu:home', text: '🏠 Menu' }
        ]
      });
    } catch (error) {
      ctx.logger?.warn?.({ refId, code: error.code, status: error.status }, 'Gagal cek transaksi');
      if (error.status === 404 || error.code === 'HTTP_404' || error.code === 'NOT_FOUND') {
        await ctx.sendText('Transaksi belum ditemukan di server. Coba lagi beberapa saat lagi.');
        return;
      }
      await ctx.sendText(`Gagal mengambil transaksi: ${toUserMessage(error)}`);
    }
  }
};

// Ekspor juga isOwner agar plugin lain bisa memakai pemeriksaan yang sama.
export { isOwner };
