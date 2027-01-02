/**
 * Struk pembelian bergambar. Struk dibuat untuk dibagikan, jadi data akun,
 * lisensi, SN, dan tujuan order sengaja tidak pernah ditampilkan.
 */
import config from '../../config.js';
import db from '../db.js';
import { formatDateTimeLoose, formatRupiah } from '../helpers.js';
import { unwrapData } from '../sekalipay.js';
import { buyerView } from './hargaJual.js';
import { cardText, fitText, font, loadCanvas } from './canvas.js';

const SUCCESS = new Set(['completed', 'success', 'succeeded']);
const WIDTH = 900;
const MARGIN = 50;
const PAD = 60;
const MAX_ITEMS = 8;
const COLORS = { background: '#14122b', paper: '#ffffff', ink: '#1b1838', muted: '#6c6890', line: '#cfcce3', accent: '#45dcc0' };

/** Order selesai dan tidak ada unit yang gagal. */
export function isOrderSuccess(payload) {
  const data = unwrapData(payload) || {};
  if (!SUCCESS.has(String(data.status || '').toLowerCase())) return false;
  const h2h = data.h2h_results || payload?.h2h_results || [];
  return !(Array.isArray(h2h) && h2h.some((entry) => String(entry.dispatch_status || '').toLowerCase() === 'failed' || Number(entry.failed_units) > 0));
}

/** Ambil hanya data yang aman dibagikan. */
export function receiptData(payload, record = null) {
  const data = buyerView(unwrapData(payload) || {});
  const items = (Array.isArray(data.items) ? data.items : []).map((item) => ({
    name: [item.product_name, item.variant_name].filter(Boolean).join(' - ') || record?.itemName || 'Produk',
    quantity: Number(item.qty ?? item.quantity) || 1,
    price: item.price === undefined || item.price === null ? null : Number(item.price)
  }));
  if (!items.length) items.push({ name: record?.itemName || 'Produk', quantity: Number(record?.quantity) || 1, price: null });
  const fallback = Number(record?.price || 0) * (Number(record?.quantity) || 1);
  const total = data.amount === undefined || data.amount === null ? fallback : Number(data.amount);
  // Harga item bisa harga satuan atau subtotal. Tampilkan hanya bila cocok dengan total.
  const sum = (pick) => items.reduce((acc, item) => acc + pick(item), 0);
  const known = items.every((item) => Number.isFinite(item.price) && item.price !== null);
  if (known && sum((item) => item.price * item.quantity) === total) {
    // Sudah harga satuan.
  } else if (known && sum((item) => item.price) === total) {
    for (const item of items) item.price /= item.quantity;
  } else {
    for (const item of items) item.price = null;
  }
  return {
    refId: String(data.ref_id || record?.refId || data.invoice || '-'),
    date: data.created_at || record?.createdAt || Date.now(),
    total,
    items
  };
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  lines.push(line);
  if (lines.length > maxLines) lines.splice(maxLines - 1, lines.length, lines.slice(maxLines - 1).join(' '));
  return lines;
}

/** Gambar struk PNG, atau null bila canvas tidak terpasang. */
export async function renderReceipt({ refId, date, total, items }) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const left = MARGIN + PAD;
  const right = WIDTH - MARGIN - PAD;
  const inner = right - left;
  const nameWidth = inner - 230;

  const measure = lib.createCanvas(1, 1).getContext('2d');
  measure.font = font(30, 'Card Medium');
  const rows = items.slice(0, MAX_ITEMS).map((item) => ({
    ...item,
    lines: wrapLines(measure, cardText(item.name, 'Produk'), nameWidth, 2)
  }));
  const hidden = items.length - rows.length;
  const itemsHeight = rows.reduce((sum, row) => sum + row.lines.length * 40 + 52, 0) + (hidden ? 48 : 0);
  const height = 760 + itemsHeight;

  const canvas = lib.createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');
  const text = (value, x, y, size, family, color, align = 'left', maxWidth = inner) => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(fitText(ctx, value, family, size, Math.min(size, 22), maxWidth), x, y);
  };
  const divider = (y) => {
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(MARGIN, MARGIN, WIDTH - MARGIN * 2, height - MARGIN * 2);
  // Tepi bawah bergerigi seperti kertas struk.
  ctx.fillStyle = COLORS.background;
  const teeth = 20;
  const step = (WIDTH - MARGIN * 2) / teeth;
  for (let i = 0; i < teeth; i += 1) {
    const x = MARGIN + i * step;
    ctx.beginPath();
    ctx.moveTo(x, height - MARGIN);
    ctx.lineTo(x + step / 2, height - MARGIN - 20);
    ctx.lineTo(x + step, height - MARGIN);
    ctx.fill();
  }

  let y = 145;
  text(cardText(config.bot.name, 'Toko'), left, y, 46, 'Card Bold', COLORS.ink, 'left', inner - 220);
  ctx.fillStyle = COLORS.accent;
  ctx.beginPath();
  ctx.roundRect(right - 180, y - 44, 180, 58, 29);
  ctx.fill();
  text('Berhasil', right - 90, y - 5, 28, 'Card Bold', COLORS.ink, 'center', 160);
  y += 44;
  text('Struk pembelian', left, y, 28, 'Card Medium', COLORS.muted);

  y += 50;
  divider(y);
  y += 58;
  for (const [label, value] of [['No. order', cardText(refId, '-')], ['Tanggal', formatDateTimeLoose(date)]]) {
    text(label, left, y, 28, 'Card Medium', COLORS.muted);
    text(value, right, y, 28, 'Card Medium', COLORS.ink, 'right', inner - 180);
    y += 46;
  }
  y += 6;
  divider(y);

  y += 58;
  for (const row of rows) {
    if (row.price !== null) text(formatRupiah(row.price * row.quantity), right, y, 30, 'Card Medium', COLORS.ink, 'right', 210);
    for (const line of row.lines) {
      text(line, left, y, 30, 'Card Medium', COLORS.ink, 'left', nameWidth);
      y += 40;
    }
    text(row.price === null ? `Jumlah ${row.quantity}` : `${row.quantity} x ${formatRupiah(row.price)}`, left, y - 4, 24, 'Card Medium', COLORS.muted);
    y += 52;
  }
  if (hidden) {
    text(`dan ${hidden} item lain`, left, y - 4, 24, 'Card Medium', COLORS.muted);
    y += 48;
  }
  divider(y - 12);

  y += 62;
  text('Total', left, y, 36, 'Card Bold', COLORS.ink);
  text(formatRupiah(total), right, y, 48, 'Card Bold', COLORS.ink, 'right', inner - 140);
  y += 90;
  text('Terima kasih sudah berbelanja', WIDTH / 2, y, 28, 'Card Medium', COLORS.ink, 'center');
  text('Simpan struk ini sebagai bukti transaksi', WIDTH / 2, y + 40, 24, 'Card Medium', COLORS.muted, 'center');
  return canvas.encode('png');
}

/**
 * Kirim struk untuk order yang sukses. Tidak pernah melempar error, karena
 * struk tidak boleh mengganggu alur order. Otomatis hanya dikirim sekali per
 * order, kecuali `force` (diminta pembeli).
 */
export async function sendReceipt({ sock, jid, payload, refId, logger, force = false, options = { antiban: false } }) {
  const data = unwrapData(payload) || {};
  const id = refId || data.ref_id;
  const record = db.getOrder(id);
  if (!sock || !jid || !isOrderSuccess(payload)) return false;
  if (!force && (!config.features.receipt || !record || record.receiptSentAt)) return false;
  const previous = record?.receiptSentAt || null;
  // Tandai dulu agar notifier dan alur order tidak mengirim struk ganda.
  if (record) db.updateOrder(id, { receiptSentAt: Date.now() });
  try {
    const image = await renderReceipt(receiptData(payload, record));
    if (!image) {
      if (record) db.updateOrder(id, { receiptSentAt: previous });
      return false;
    }
    await sock.sendMessage(jid, { image, caption: `🧾 Struk order *${id}*` }, options);
    return true;
  } catch (error) {
    if (record) db.updateOrder(id, { receiptSentAt: previous });
    logger?.warn?.({ refId: id, error: error.message }, 'Struk gagal dikirim');
    return false;
  }
}
