/**
 * Store Topup di web. Katalog, harga, dan pembuatan pesanannya sama dengan toko di chat bot utama:
 * web hanya membuat tagihan, lalu pemeriksa pembayaran di paymentService yang membuat pesanan setelah lunas.
 */
import config from '../../../config.js';
import db, { flushDatabase } from '../../db.js';
import { toUserMessage } from '../../errors.js';
import { formatRupiah, makeRefId } from '../../helpers.js';
import { estimateTotal, isNeutralCheck, purchaseCheckReason, refreshDetail } from '../../order.js';
import { isNotFoundError, unwrapData } from '../../sekalipay.js';
import { applyFieldValue, getFormRequirements, parseFieldInput } from '../catalogForm.js';
import { groupByCategory, groupCatalog } from '../catalogGroups.js';
import { orderSnapshot, releaseLock, submitOrder } from '../orderService.js';
import { CASAKU_CHANNEL, isCasakuBill } from '../casaku.js';
import { checkAccount, failReason, hasDelivered, isFailedStatus } from '../pesananGagal.js';
import { getMargin, orderMoney } from '../hargaJual.js';
import { ensurePoller, routeChannel, tryFetchTransaction } from '../paymentService.js';
import { getPaymentGateway } from '../paymentGateway.js';
import { sniffProof } from './bukti.js';
import { getJadibotRuntime } from './runtime.js';
import { WebError } from './webError.js';

const MAX_OPEN = 3;
const STATUS = { pending: 'Menunggu', processing: 'Diproses', process: 'Diproses', paid: 'Diproses', completed: 'Selesai', success: 'Selesai', done: 'Selesai', failed: 'Gagal', canceled: 'Dibatalkan', cancelled: 'Dibatalkan', refunded: 'Gagal', expired: 'Kedaluwarsa' };
/** Tagihan yang sudah dibayar tetapi pesanannya belum jadi. Owner sudah dikabari oleh paymentService. */
const AFTER_PAID = { paid: 'Diproses', paid_waiting_admin: 'Menunggu admin', order_uncertain: 'Diperiksa', paid_but_insufficient: 'Hubungi admin', paid_order_failed: 'Hubungi admin' };

/** Hanya tampil bila pembayaran otomatis benar-benar bisa dipakai. */
export const topupReady = () => Boolean(config.sekalipay.apiKey && config.payment.enabled && config.payment.allowAuto && config.payment.modes.includes('auto') && config.payment.auto.customerTopup.enabled);
/** Nama penyedia tidak ditampilkan ke pembeli. */
const clean = (value) => String(value ?? '').replace(/sekali\s*pay/gi, 'Store Topup').trim();
const safeLink = (value) => (/^https:\/\//.test(value || '') ? value : '');
const isOut = (row) => row.stock !== null && row.stock !== undefined && Number(row.stock) <= 0;
const allowsQuantity = (req) => !req.openDenom;

export function createTopupWeb({ now, logger = null, allowInvoice, qrImage, logos }) {
  const busy = new Set();
  const jidOf = (number) => `${number}@s.whatsapp.net`;

  function gateway() {
    const api = getJadibotRuntime()?.api;
    if (!topupReady() || !api) throw new WebError('Store Topup sedang tidak tersedia.', 503);
    return api;
  }
  /** Kesalahan dari gateway diubah menjadi kalimat yang aman dibaca pembeli. */
  async function ask(job) {
    try {
      return await job();
    } catch (error) {
      if (error instanceof WebError) throw error;
      logger?.warn?.({ code: error?.code, status: error?.status }, 'Store Topup: gateway gagal');
      const internal = /API_KEY|INVALID_IP|RESELLER|SUSPENDED|BALANCE|HTTP_40[13]/.test(String(error?.code));
      throw new WebError(internal ? 'Store Topup sedang gangguan. Hubungi admin.' : toUserMessage(error), 502);
    }
  }
  /** Tagihan pascabayar perlu dicek dulu nominalnya, jadi tetap lewat chat. */
  const items = async () => (await ask(() => gateway().items())).filter((row) => Number(row.price) > 0 && !getFormRequirements(row).isPostpaid);

  const describeStep = (step) => ({ id: step.key, label: clean(step.label), wajib: step.required, angka: step.numeric, min: step.min, maks: step.max, kelipatan: step.step });
  const describeRow = (row) => {
    const req = getFormRequirements(row);
    return { id: String(row.id), nama: clean(row.displayName), harga: Number(row.price), bebas: req.openDenom, habis: isOut(row), jumlah: allowsQuantity(req), catatan: clean(row.sellerNote).slice(0, 500), isian: req.steps.map(describeStep) };
  };

  async function catalog() {
    return groupByCategory(await items()).map(({ key, label, items: rows }) => ({
      id: key,
      nama: label,
      produk: groupCatalog(rows).map((group) => ({ nama: clean(group.name), logo: logos.url(clean(group.name), key), pilihan: group.items.length, mulai: Math.min(...group.items.map(({ item }) => Number(item.price))) }))
    }));
  }

  async function product({ kategori, nama }, owner = false) {
    const bucket = groupByCategory(await items()).find(({ key }) => key === kategori);
    const group = bucket && groupCatalog(bucket.items).find((entry) => clean(entry.name) === nama);
    if (!group) throw new WebError('Produk tidak ditemukan.', 404);
    return { nama: clean(group.name), logo: logos.url(nama, kategori), ...(owner ? { owner, logoSendiri: logos.isOwn(nama) } : {}), pilihan: group.items.map(({ item }) => describeRow(item)).sort((a, b) => Number(a.habis) - Number(b.habis) || a.harga - b.harga) };
  }

  /** Periksa isian dan ambil harga terbaru. Harga dari halaman tidak pernah dipakai. */
  async function prepare({ id, isian, jumlah = 1 }) {
    const api = gateway();
    const found = (await items()).find((row) => String(row.id) === String(id));
    if (!found) throw new WebError('Produk tidak ditemukan atau sudah tidak dijual.', 404);
    const row = { ...found };
    const req = getFormRequirements(row);
    const order = { row, quantity: 1, price: row.price, fields: {}, skippedFields: {} };
    for (const step of req.steps) {
      const raw = isian && Object.hasOwn(isian, step.key) ? String(isian[step.key] ?? '').trim().slice(0, 500) : '';
      if (!raw) {
        if (step.required) throw new WebError(`${clean(step.label)} wajib diisi.`);
        order.skippedFields[step.key] = true;
        continue;
      }
      const result = parseFieldInput(row, step, raw);
      if (!result.ok) throw new WebError(clean(result.message).replace(/ Ketik \*skip\*.*$/, '').replace(/\*/g, ''));
      applyFieldValue(order, step.key, result.value);
    }
    const quantity = allowsQuantity(req) ? Number(jumlah) : 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > config.store.maxQuantity) throw new WebError(`Jumlah harus 1 sampai ${config.store.maxQuantity}.`);
    order.quantity = quantity;
    await refreshDetail(api, order);
    if (isOut(row)) throw new WebError('Stok produk ini sedang habis.');
    if (row.stock !== null && row.stock !== undefined && quantity > Number(row.stock)) throw new WebError(`Stok tinggal ${row.stock}.`);
    if (config.store.usePurchaseCheck && order.check && !isNeutralCheck(order.check)) throw new WebError(clean(purchaseCheckReason(order.check)));

    const account = await checkAccount(api, order);
    if (!account.ok) throw new WebError(account.message);
    if (account.name) order.validation = { name: clean(account.name) };
    order.orderPrice = Math.ceil(estimateTotal(row, order));
    if (!Number.isFinite(order.orderPrice) || order.orderPrice <= 0) throw new WebError('Harga produk ini sedang tidak tersedia.', 502);
    return order;
  }

  const summary = (order) => ({ nama: clean(order.row.displayName), jumlah: order.quantity, total: order.orderPrice, totalTeks: formatRupiah(order.orderPrice), akun: order.validation?.name || '' });

  async function channelFor(api, amount) {
    const channel = await ask(() => routeChannel(api, amount, logger));
    if (!channel) throw new WebError('Pembayaran QRIS sedang tidak tersedia. Coba lagi nanti.', 503);
    if (channel.minimum && amount < channel.minimum) throw new WebError(`Pembayaran paling sedikit ${formatRupiah(channel.minimum)}. Pilih produk lain atau tambah jumlahnya.`);
    if (channel.maximum && amount > channel.maximum) throw new WebError(`Pembayaran paling banyak ${formatRupiah(channel.maximum)}.`);
    return channel;
  }

  const ownBills = (number) => db.listPendingPurchases().filter((record) => record.web && record.jid === jidOf(number));
  const fingerprint = ({ row, quantity, fields }) => JSON.stringify([row.id, quantity, fields]);
  const isOpen = (record) => record.status === 'pending' && Number(record.expiresAt) > now();

  async function pay(number, body) {
    if (busy.has(number)) throw new WebError('Tagihan sebelumnya masih dibuat. Tunggu sebentar.', 429);
    busy.add(number);
    try {
      const api = gateway();
      const order = await prepare(body);
      if (Number(body.total) !== order.orderPrice) throw new WebError(`Harganya berubah menjadi ${formatRupiah(order.orderPrice)}. Periksa lagi sebelum membayar.`, 409);
      // Pesanan yang persis sama dan belum dibayar memakai tagihan yang sudah ada, misalnya karena tombol tertekan dua kali.
      const same = ownBills(number).find((record) => isOpen(record) && record.orderPrice === order.orderPrice && fingerprint(record.orderSnapshot) === fingerprint(order));
      if (same) return { ...list(number), baru: same.topupRefId };
      if (ownBills(number).filter(isOpen).length >= MAX_OPEN) throw new WebError(`Masih ada ${MAX_OPEN} tagihan yang belum dibayar. Bayar atau batalkan dulu.`);
      const channel = await channelFor(api, order.orderPrice);
      if (!allowInvoice(number)) throw new WebError('Terlalu banyak tagihan dibuat. Coba lagi dalam satu jam.', 429);

      const refId = makeRefId('TP');
      let response;
      try {
        response = (await getPaymentGateway(api).createInvoice({ refId, amount: order.orderPrice, channel: channel.service })).raw;
      } catch (error) {
        // Jawaban bisa hilang di jalan padahal tagihannya sudah jadi.
        response = await tryFetchTransaction(api, refId);
        if (!response) await ask(() => { throw error; });
      }
      const data = unwrapData(response);
      const qrLink = safeLink(data.qr_link);
      const paymentLink = safeLink(data.payment_link || data.payment_url);
      const qrString = String(data.qr_string || '');
      if (!qrLink && !paymentLink && !qrString) throw new WebError('QRIS gagal dibuat. Coba lagi.', 502);
      const at = now();
      const ends = new Date(data.expired_at || data.expires_at || NaN).getTime();
      const billRef = data.ref_id || refId;
      const usedChannel = isCasakuBill(billRef) ? CASAKU_CHANNEL : channel.service === CASAKU_CHANNEL ? config.payment.auto.customerTopup.defaultChannel : channel.service;
      const record = {
        topupRefId: billRef,
        jid: jidOf(number),
        web: true,
        invoice: { qrLink, paymentLink, qrString },
        orderSnapshot: orderSnapshot(order),
        mode: 'customer_topup',
        need: order.orderPrice,
        orderPrice: order.orderPrice,
        topupCredit: 0,
        amount: data.amount ?? order.orderPrice,
        price: data.price ?? null,
        channel: usedChannel,
        status: 'pending',
        expiresAt: Math.min(Number.isNaN(ends) ? Infinity : ends, at + config.payment.pollTimeoutMs),
        orderRefId: null,
        createdAt: at,
        nextPollAt: at + Math.max(25, config.payment.pollIntervalMs)
      };
      db.addTopup({ refId: record.topupRefId, jid: record.jid, code: usedChannel, amount: record.amount, price: record.price, status: 'pending', lastStatus: 'pending', terminal: false, purpose: 'purchase' });
      db.addPendingPurchase(record);
      flushDatabase();
      ensurePoller();
      return { ...list(number), baru: record.topupRefId };
    } finally {
      busy.delete(number);
    }
  }

  /**
   * Proses ulang pesanan yang gagal di penyedia, tanpa membayar lagi. Harga modalnya sudah kembali ke saldo.
   * Ref pengganti dicatat sebelum dikirim, jadi klik ganda atau koneksi putus tidak membuat dua pesanan.
   */
  async function again(number, { id, isian }, owner = false) {
    if (busy.has(number)) throw new WebError('Permintaan sebelumnya masih diproses. Tunggu sebentar.', 429);
    busy.add(number);
    try {
      const old = db.getOrder(String(id));
      if (!old || (!owner && old.jid !== jidOf(number)) || !canRetry(old, owner)) throw new WebError('Pesanan ini tidak bisa diproses ulang.', 404);
      const api = gateway();
      const live = await api.transaction(old.refId).catch((error) => {
        // Pesanan yang ditolak saat dibuat memang tidak pernah ada di penyedia.
        if (old.ditolak && isNotFoundError(error)) return null;
        return ask(() => { throw error; });
      });
      if (live && (!isFailedStatus(unwrapData(live).status) || hasDelivered(live))) throw new WebError('Sebagian pesanan ini sudah diproses. Hubungi admin supaya tidak terkirim dua kali.', 409);
      const paid = paidFor(old);
      const save = (refId, order, data) => {
        db.addOrder({ refId, jid: old.jid, itemId: order.row.id, itemName: order.row.displayName, price: order.price, quantity: order.quantity, ...orderMoney({ orderPrice: paid }, data), lunas: true, snapshot: orderSnapshot(order), gantiDari: old.refId, status: 'processing', lastStatus: 'processing', terminal: false });
        db.updateOrder(old.refId, { gantiDengan: refId, diganti: true });
        if (old.topupRefId) db.deletePendingPurchase(old.topupRefId);
        flushDatabase();
        return owner ? { ulang: refId } : { ...list(number), ulang: refId };
      };
      const order = await prepare({ id: old.itemId, isian, jumlah: old.quantity });
      // Percobaan sebelumnya yang jawabannya hilang dicek dulu, lalu ref yang sama dipakai lagi.
      const known = old.gantiDengan ? await tryFetchTransaction(api, old.gantiDengan) : null;
      if (known) return save(old.gantiDengan, order, unwrapData(known));
      const cost = order.orderPrice / (1 + getMargin() / 100);
      if (cost > paid) throw new WebError('Harga produk ini sudah naik melebihi yang kamu bayar. Hubungi admin.', 409);
      const refId = old.gantiDengan || makeRefId('WA');
      db.updateOrder(old.refId, { gantiDengan: refId });
      flushDatabase();
      try {
        const { result } = await submitOrder(api, order, { refId });
        return save(refId, order, unwrapData(result));
      } catch (error) {
        const uncertain = ['TIMEOUT', 'NETWORK_ERROR', 'HTTP_5XX', 'INTERNAL_SERVER_ERROR', 'REF_ID_ALREADY_EXIST'].includes(String(error?.code));
        const made = uncertain ? await tryFetchTransaction(api, refId) : null;
        if (made) return save(refId, order, unwrapData(made));
        await releaseLock(api, order);
        if (uncertain) throw new WebError('Koneksi ke penyedia terputus. Tekan Proses ulang sekali lagi sebentar lagi; pesanannya tidak akan dobel.', 502);
        db.updateOrder(old.refId, { gantiDengan: '' });
        if (error?.code === 'BALANCE_IS_INSUFFICIENT') throw new WebError('Toko sedang mengisi ulang stok. Coba lagi beberapa saat.', 503);
        return await ask(() => { throw error; });
      }
    } finally {
      busy.delete(number);
    }
  }
  const paidFor = (item) => Number(item.total || 0) || Number(item.price || 0) * (Number(item.quantity) || 1);
  // Owner juga bisa memproses ulang pesanan lama yang belum punya tanda lunas.
  const canRetry = (item, owner = false) => Boolean((owner || (item.lunas && item.total)) && item.itemId && !item.diganti && isFailedStatus(item.lastStatus || item.status));

  /** Pesanan bermasalah 30 hari terakhir untuk owner, dengan alasan asli dari penyedia. */
  async function problems() {
    const api = gateway();
    const since = now() - 30 * 86_400_000;
    const failed = db.listOrders().filter((item) => item.createdAt > since && canRetry(item, true)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 30);
    await Promise.all(failed.filter((item) => !item.ditolak && !item.alasanDicek).slice(0, 10).map(async (item) => {
      try {
        const live = await api.transaction(item.refId);
        db.updateOrder(item.refId, { alasanDicek: true, terkirim: String(unwrapData(live).items?.[0]?.note || '').slice(0, 200), alasan: item.alasan || failReason(live), lastStatus: String(unwrapData(live).status || item.lastStatus).toLowerCase() });
      } catch {
        // Dicoba lagi saat halaman dibuka berikutnya.
      }
    }));
    const catalog = failed.some((item) => !item.snapshot?.row) ? await api.items().catch(() => []) : [];
    const linked = new Set(failed.map((item) => item.topupRefId).filter(Boolean));
    const stuck = db.listPendingPurchases().filter((item) => !linked.has(item.topupRefId) && (['paid_order_failed', 'paid_but_insufficient', 'paid_waiting_admin', 'order_uncertain'].includes(item.status) || (item.status === 'paid' && item.waitingSince)));
    const WAITING = { paid: 'Menunggu, dicoba lagi otomatis', paid_order_failed: 'Ditolak penyedia', paid_but_insufficient: 'Pembayaran kurang', paid_waiting_admin: 'Menunggu admin', order_uncertain: 'Belum pasti' };
    return [
      ...stuck.map((item) => ({ id: item.topupRefId, nama: item.orderSnapshot?.row?.displayName || 'Produk', nomor: item.jid.split('@')[0], tujuan: String(item.orderSnapshot?.fields?.target || ''), harga: formatRupiah(item.orderPrice), at: item.createdAt, status: WAITING[item.status], alasan: [item.waitingBalance && 'Saldo penyedia kurang', item.error, item.errorMessage].filter(Boolean).join(', ') })),
      ...failed.filter((item) => canRetry(item, true)).map((item) => {
        const row = item.snapshot?.row || catalog.find((entry) => String(entry.id) === String(item.itemId));
        return { id: item.refId, nama: item.itemName, nomor: item.jid.split('@')[0], tujuan: String(item.snapshot?.fields?.target || ''), harga: formatRupiah(paidFor(item)), at: item.createdAt, status: 'Gagal', terkirim: item.terkirim || '', alasan: item.galat || item.alasan || 'Penyedia tidak memberi alasan', ulang: row ? retryForm({ ...item, snapshot: { ...item.snapshot, row } }) : null };
      })
    ];
  }
  const retryForm = (item) => ({ alasan: clean(item.alasan).replace(/\.+$/, ''), tujuan: [item.snapshot?.fields?.target, item.snapshot?.fields?.zone_id].filter(Boolean).join(' / '), isian: getFormRequirements(item.snapshot?.row || {}).steps.map((step) => ({ ...describeStep(step), nilai: String(item.snapshot?.fields?.[step.key] ?? '') })) });

  function list(number) {
    const tujuan = (snapshot) => [snapshot?.fields?.target, snapshot?.fields?.zone_id].filter(Boolean).join(' / ');
    const bills = ownBills(number).filter((record) => isOpen(record) || AFTER_PAID[record.status]).filter((record) => !(record.orderRefId && db.getOrder(record.orderRefId)?.ditolak));
    return {
      tagihan: bills.sort((a, b) => b.createdAt - a.createdAt).map((record) => ({
        id: record.topupRefId,
        nama: clean(record.orderSnapshot?.row?.displayName),
        jumlah: record.orderSnapshot?.quantity || 1,
        tujuan: tujuan(record.orderSnapshot),
        bayar: formatRupiah(record.amount),
        harga: formatRupiah(record.orderPrice),
        menunggu: isOpen(record),
        status: AFTER_PAID[record.status] || 'Menunggu',
        sampai: Number(record.expiresAt),
        // Alamat halaman bayar hanya dipakai bila gateway tidak memberi gambar QRIS.
        link: isOpen(record) && !record.invoice?.qrLink ? record.invoice?.paymentLink || '' : ''
      })),
      riwayat: db.listUserOrders(jidOf(number)).filter((item) => item.kind === 'order').slice(-30).reverse().map((item) => ({ id: item.refId, nama: clean(item.itemName), jumlah: Number(item.quantity) || 1, harga: formatRupiah(item.total || Number(item.price || 0) * (Number(item.quantity) || 1)), at: Number(item.createdAt || 0), status: STATUS[String(item.lastStatus || item.status).toLowerCase()] || 'Diproses', ...(item.diganti ? { status: 'Diproses ulang' } : {}), ...(canRetry(item) ? { ulang: retryForm(item) } : {}) }))
    };
  }

  function bill(number, id) {
    const record = ownBills(number).find((item) => item.topupRefId === String(id) && isOpen(item));
    if (!record) throw new WebError('Tagihan tidak ditemukan atau sudah selesai.', 404);
    return record;
  }

  /** Gambar pilihan owner untuk satu produk. Tanpa `image`, kembali ke logo otomatis. */
  async function setLogo({ kategori, nama }, image = null) {
    await product({ kategori, nama });
    if (image && !sniffProof(image)) throw new WebError('Kirim gambar JPG, PNG, atau WEBP.');
    if (image) logos.setOwn(nama, image);
    else logos.removeOwn(nama);
    return product({ kategori, nama }, true);
  }

  return {
    catalog,
    product,
    problems,
    retryAsOwner: (body) => again('owner', body, true),
    setLogo,
    logo: logos.read,
    list,
    qr: (number, id) => {
      const record = bill(number, id);
      return qrImage({ id: record.topupRefId, invoice: record.invoice });
    },
    async run(number, name, body) {
      if (name === 'cek') return summary(await prepare(body));
      if (name === 'bayar') return pay(number, body);
      if (name === 'ulang') return again(number, body);
      if (name === 'batal') {
        // Tetap diperiksa sampai kedaluwarsa: bila terlanjur dibayar, pesanannya tetap dibuat.
        db.updatePendingPurchase(bill(number, body.id).topupRefId, { status: 'cancel_requested', cancelRequestedAt: now() });
        return list(number);
      }
      throw new WebError('Halaman tidak ditemukan.', 404);
    }
  };
}
