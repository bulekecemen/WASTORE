import config from '../../config.js';
import { getSession, wasSessionExpired } from '../state.js';
import { isOwner, userJidOf } from '../helpers.js';
import { orderKey } from '../services/paymentService.js';
import {
  approveManualOrder,
  rejectManualOrder,
  submitProof
} from '../services/manualOrderService.js';

const CANCEL_TEXT = /^(batal|cancel|batalkan)$/i;
const PROOF_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PROOF_BYTES = 10 * 1024 * 1024;

export default {
  name: 'manualPayment',
  description: 'Pembayaran manual: terima bukti transfer dan approval owner (Approve/Reject).',

  async onMessage(ctx, { text, message }) {
    const key = orderKey(userJidOf(ctx));
    const order = getSession(key);
    const trimmed = String(text || '').trim();
    const lower = trimmed.toLowerCase();

    // Batal dan menu ditangani plugin store/menu.
    if (CANCEL_TEXT.test(lower)) return false;
    if (trimmed.startsWith(config.bot.prefix) || trimmed.startsWith('/')) return false;

    if (!order || order.step !== 'manual_waiting_payment') {
      const hasMedia = Boolean(message?.message?.imageMessage || message?.message?.documentMessage);
      if (!order && hasMedia && wasSessionExpired(key)) {
        await ctx.sendText('⏰ Sesi pembayaran manual sudah berakhir. Silakan buat order baru lewat menu.');
        return true;
      }
      return false;
    }

    const image = message?.message?.imageMessage;
    const document = message?.message?.documentMessage;
    if (document) {
      await ctx.sendText('❌ Bukti harus berupa screenshot/foto (JPG, PNG, atau WebP), bukan dokumen.');
      return true;
    }
    if (!image && config.payment.manual.requirePaymentProof) {
      await ctx.sendText('Kirim screenshot/foto bukti transfer ke chat ini. Ketik *batal* untuk membatalkan.');
      return true;
    }
    if (image) {
      const mime = String(image.mimetype || '').toLowerCase();
      if (mime && !PROOF_MIMES.has(mime)) {
        await ctx.sendText('❌ Format bukti tidak didukung. Kirim screenshot/foto JPG, PNG, atau WebP.');
        return true;
      }
      if (Number(image.fileLength || 0) > MAX_PROOF_BYTES) {
        await ctx.sendText('❌ Ukuran bukti terlalu besar (maksimal 10 MB). Kirim screenshot yang lebih kecil.');
        return true;
      }
    }

    await submitProof(ctx, order, message, trimmed);
    return true;
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;

    if (!id.startsWith('admin:approve:') && !id.startsWith('admin:reject:')) return false;

    if (!isOwner(ctx)) {
      await ctx.sendText('🛠️ Aksi ini khusus owner/admin.');
      return true;
    }

    if (id.startsWith('admin:approve:')) {
      const refId = id.slice('admin:approve:'.length);
      await approveManualOrder(ctx, refId);
      return true;
    }

    const refId = id.slice('admin:reject:'.length);
    await rejectManualOrder(ctx, refId);
    return true;
  }
};
