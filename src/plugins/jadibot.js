import config from '../../config.js';
import db from '../db.js';
import { formatRupiah, footerText, truncate } from '../helpers.js';
import { clearSession, getSession, setSession, updateSession } from '../state.js';
import { createJadibotManager, keyFromJid } from '../services/jadibot/manager.js';
import { renderQrPng } from '../services/qrImage.js';
import {
  checkJadibotExpiry,
  confirmManualOrder,
  createJbOrder,
  findJbPlan,
  instanceStatusText,
  isValidJbNumber,
  jbPlans,
  jbStoreAddon,
  pollPendingJbOrders,
  rejectManualOrder,
  normalizeJbNumber
} from '../services/jadibot/payment.js';
import { getJadibotRuntime, setJadibotRuntime } from '../services/jadibot/runtime.js';
import { startJadibotAdminServer } from '../services/jadibot/adminPanel.js';

/**
 * Jadibot: bot kedua per nomor dengan sesi, socket, listener, dan antrean terpisah.
 * Perintah user: !jadibot. Perintah owner: !stopjadibotall, !stopjadibotuser,
 * !listjadibot, !startjadibotuser, !jadibotconfirm, !jadibotreject.
 */

const USER_COMMANDS = new Set(['jadibot']);
const OWNER_COMMANDS = new Set([
  'stopjadibotall',
  'stopjadibotuser',
  'listjadibot',
  'startjadibotuser',
  'jadibotconfirm',
  'jadibotreject'
]);
const INTERVAL_MS = 5 * 60 * 1000;
const inputKey = (jid) => `jb-input:${jid}`;
const confirmKey = (jid) => `jb-confirm:${jid}`;
const manualKey = (jid) => `jb-manual:${jid}`;

let expiryInterval = null;
let pollInterval = null;
let pollingJb = false;
let adminServer = null;

function runtimeManager() {
  return getJadibotRuntime()?.manager || null;
}

function parseCommand(text, prefix) {
  const raw = String(text || '').trim();
  const match = raw.match(/^[.*?!$#/]([a-z0-9]+)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  return { cmd: match[1].toLowerCase(), rest: String(match[2] || '').trim() };
}

function formatDate(ts) {
  if (!ts) return '-';
  return new Date(Number(ts)).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function ownerNumber(record) {
  return record?.key || keyFromJid(record?.ownerJid);
}

async function showJadibotMenu(ctx) {
  const prefix = config.bot.prefix || '!';
  await ctx.sendList({
    title: '🤖 Menu Jadi Bot',
    body:
      `Jadikan nomor lain sebagai bot *${config.bot.name}* dengan sesi terpisah dari bot utama.\n` +
      `Trial gratis ${config.jadibot.trialHours} jam (sekali per nomor).\n\n` +
      `Ketik *${prefix}jadibot* untuk membuka menu ini lagi.`,
    footer: footerText(),
    buttonText: 'Pilih Menu',
    sections: [
      {
        title: 'Jadi Bot',
        rows: [
          { id: 'jb:pairing', title: 'Pairing Code', description: 'Tautkan nomor dengan kode 8 digit' },
          { id: 'jb:qr', title: 'QR Code', description: 'Tautkan nomor dengan scan QR' },
          { id: 'jb:paket', title: 'Beli/Perpanjang Paket', description: 'Paket mingguan dan bulanan' },
          { id: 'jb:storeaddon', title: 'Unlock Fitur Store', description: `Add-on toko ${formatRupiah(jbStoreAddon().harga)}` },
          { id: 'jb:status', title: 'Status Bot Saya', description: 'Status, sisa hari, dan add-on' },
          { id: 'jb:bantuan', title: 'Bantuan', description: 'Panduan jadi bot dan toko' }
        ]
      }
    ]
  });
}

function helpText() {
  const p = config.bot.prefix || '!';
  return [
    `*${config.bot.name} — Bantuan Jadi Bot*`,
    '',
    `• *${p}jadibot* — buka menu jadi bot`,
    '• *Pairing Code* — masukkan nomor bot format 628xxxxxxxx tanpa +, lalu masukkan kode 8 digit di WhatsApp → Perangkat Tertaut → Tautkan dengan nomor telepon.',
    '• *QR Code* — scan QR dari WhatsApp → Perangkat Tertaut. QR berlaku 60 detik dan dibatalkan setelah 3 menit tanpa scan.',
    '• Trial gratis 24 jam hanya sekali per nomor.',
    `• Paket berbayar menumpuk ke sisa masa aktif.`,
    `• Add-on Store wajib dibeli terpisah: ${formatRupiah(jbStoreAddon().harga)} / ${jbStoreAddon().hari} hari.`,
    '',
    '*Perintah di nomor bot jadibot:*',
    `!menu, !store, !daftarproduk, !tambahproduk nama | harga | stok | kategori | gambar, !editproduk <id>, !hapusproduk <id>, !setkategori <id> <kategori>, !checkout <id>, !stok`,
    '',
    '*Perintah owner:*',
    `${p}listjadibot, ${p}stopjadibotuser <nomor>, ${p}stopjadibotall [hapus], ${p}startjadibotuser <nomor>, ${p}jadibotconfirm <id>, ${p}jadibotreject <id>`
  ].join('\n');
}

async function showPlans(ctx) {
  const plans = jbPlans();
  const addon = jbStoreAddon();
  const rows = plans.slice(0, 8).map((plan) => ({
    id: `jb:plan:${plan.id}`,
    title: truncate(plan.nama, 24),
    description: `${formatRupiah(plan.harga)} • ${plan.hari} hari`
  }));
  rows.push({
    id: 'jb:plan:store',
    title: 'Add-on Store',
    description: `${formatRupiah(addon.harga)} • ${addon.hari} hari`
  });
  await ctx.sendList({
    title: '💳 Paket Jadibot',
    body: 'Pilih paket bot atau add-on Store. Masa aktif paket bot menumpuk jika masih aktif.',
    footer: footerText(),
    buttonText: 'Pilih Paket',
    sections: [{ title: 'Paket', rows }]
  });
}

async function showPlanDetail(ctx, planId) {
  if (planId === 'store') {
    const addon = jbStoreAddon();
    await ctx.sendButtons({
      title: '🛒 Add-on Store',
      body:
        `Unlock fitur Store untuk bot jadibot kamu.\nHarga: *${formatRupiah(addon.harga)}* / ${addon.hari} hari.\n` +
        'Add-on ini terpisah dari paket bot. Bot tetap jalan walau add-on habis.',
      footer: footerText(),
      buttons: [
        { id: 'jb:buy:store:auto', text: '💳 Bayar Otomatis' },
        { id: 'jb:buy:store:manual', text: '🏦 Transfer Manual' }
      ]
    });
    return;
  }
  const plan = findJbPlan(planId);
  if (!plan) {
    await ctx.sendText('❌ Paket tidak tersedia.');
    return;
  }
  await ctx.sendButtons({
    title: `Paket ${plan.nama}`,
    body: `Harga: *${formatRupiah(plan.harga)}*\nMasa aktif: ${plan.hari} hari.\nPilih metode pembayaran:`,
    footer: footerText(),
    buttons: [
      { id: `jb:buy:${plan.id}:auto`, text: '💳 Bayar Otomatis' },
      { id: `jb:buy:${plan.id}:manual`, text: '🏦 Transfer Manual' }
    ]
  });
}

async function showStatus(ctx) {
  const key = keyFromJid(ctx.jid);
  const record = db.getJbInstance(key) || db.findJbInstanceByNumber(key);
  if (!record) {
    await ctx.sendText('ℹ️ Kamu belum punya bot jadibot. Buka *!jadibot* untuk memulai trial.');
    return;
  }
  const now = Date.now();
  const left = Math.max(0, Number(record.expiresAt || 0) - now);
  await ctx.sendText(
    `🤖 *Status Bot Jadibot*\n\nNomor: *${record.number || record.key}*\n` +
      `Status: *${instanceStatusText(record, now)}*\n` +
      `Paket: ${record.plan || '-'}\n` +
      `Aktif sampai: ${formatDate(record.expiresAt)} WIB (${left > 0 ? `${Math.ceil(left / 86_400_000)} hari` : 'habis'})\n` +
      `Trial terpakai: ${record.trialUsed ? 'ya' : 'belum'}`
  );
}

async function notifyOwners(ctx, text) {
  for (const number of config.owner.numbers || []) {
    try {
      if (`${number}@s.whatsapp.net` === ctx.jid) await ctx.sendText(text);
      else if (ctx.sock?.sendMessage) await ctx.sock.sendMessage(`${number}@s.whatsapp.net`, { text }, { antiban: false });
    } catch {
      // Abaikan.
    }
  }
}

async function startInputPairing(ctx) {
  setSession(inputKey(ctx.jid), { step: 'pairing' }, 120_000);
  await ctx.sendText(
    '🔐 *Pairing Code*\n\nKirim nomor bot format internasional tanpa + (contoh *6281234567890*).\nKetik perintah lain untuk batal.'
  );
}

async function handleBuy(ctx, planId, method) {
  const manager = runtimeManager();
  if (!manager) {
    await ctx.sendText('❌ Layanan jadibot belum siap.');
    return;
  }
  const number = keyFromJid(ctx.jid);
  const type = planId === 'store' ? 'store' : 'bot';
  const result = await createJbOrder({
    type,
    ownerJid: ctx.jid,
    number,
    planId,
    method,
    api: ctx.api
  });
  if (!result.ok) {
    await ctx.sendText(`❌ ${result.error}`);
    return;
  }
  const order = result.order;
  if (method === 'auto') {
    const invoice = result.invoice || {};
    const lines = [
      `🧾 *Order ${order.id}*`,
      `Paket: *${order.paket}* • ${formatRupiah(order.harga)}`,
      `Ref pembayaran: *${invoice.paymentRef || order.payment_ref}*`,
      '',
      'Selesaikan pembayaran. Bot aktif otomatis setelah pembayaran sukses.'
    ];
    if (invoice.paymentLink) lines.push(`Link bayar: ${invoice.paymentLink}`);
    await ctx.sendText(lines.join('\n'));
    if (invoice.qrLink) {
      try {
        const png = renderQrPng(invoice.qrLink, { width: 384 });
        await ctx.sendImage(png, `QR pembayaran order ${order.id}`);
      } catch {
        // Teks link sudah terkirim.
      }
    }
    return;
  }
  setSession(manualKey(ctx.jid), { orderId: order.id }, 24 * 60 * 60 * 1000);
  await ctx.sendText(
    `🧾 *Order Manual ${order.id}*\nPaket: *${order.paket}* • ${formatRupiah(order.harga)}\nNomor: *${order.number}*\n\n` +
      `${config.jadibot.manualInstructions}\n\n` +
      'Setelah bukti dikirim, owner akan mengonfirmasi. Ketik *batal* untuk membatalkan.'
  );
}

async function handleOwnerCommand(ctx, cmd, rest, prefix) {
  if (!ctx.isOwner) {
    await ctx.sendText('❌ Perintah ini khusus owner bot.');
    return true;
  }
  const manager = runtimeManager();
  if (cmd === 'listjadibot') {
    const list = db.listJbInstances();
    if (!list.length) {
      await ctx.sendText('📋 Belum ada instance jadibot.');
      return true;
    }
    const now = Date.now();
    const lines = list.slice(0, 30).map((record, index) => {
      const left = Math.max(0, Number(record.expiresAt || 0) - now);
      return `${index + 1}. *${record.number || record.key}* — ${record.status} • sisa ${Math.ceil(left / 86_400_000)} hari • store ${record.storeActive && Number(record.storeExpiresAt || 0) > now ? 'aktif' : 'nonaktif'}`;
    });
    await ctx.sendText(`📋 *Daftar Jadibot (${list.length})*\n\n${lines.join('\n')}`);
    return true;
  }

  if (cmd === 'stopjadibotall') {
    const removeSession = /\bhapus\b/i.test(rest);
    const targets = db.listJbInstances().filter((record) => ['ACTIVE', 'TRIAL'].includes(record.status));
    if (!targets.length) {
      await ctx.sendText('ℹ️ Tidak ada instance aktif untuk dihentikan.');
      return true;
    }
    setSession(confirmKey(ctx.jid), { type: 'stopall', removeSession, stage: 'first' }, 120_000);
    await ctx.sendText(
      `⚠️ Akan menghentikan *${targets.length}* instance aktif${removeSession ? ' DAN menghapus folder sesinya' : ' (sesi diarsipkan, data tetap aman)'}.\n\n` +
        `Ketik *YA* untuk konfirmasi${removeSession ? ', lalu konfirmasi kedua *YA HAPUS*' : ''}. Ketik hal lain untuk batal.`
    );
    return true;
  }

  if (cmd === 'stopjadibotuser') {
    const target = normalizeJbNumber(rest.split(/\s+/)[0] || '');
    const record = target ? db.getJbInstance(target) || db.findJbInstanceByNumber(target) : null;
    if (!record) {
      await ctx.sendText(`❌ Instance tidak ditemukan. Gunakan: *${prefix}stopjadibotuser <nomor>*`);
      return true;
    }
    const now = Date.now();
    const left = Math.max(0, Number(record.expiresAt || 0) - now);
    setSession(confirmKey(ctx.jid), { type: 'stopuser', key: record.key }, 120_000);
    await ctx.sendText(
      `⚠️ Hentikan instance *${record.number || record.key}*?\nStatus: ${record.status}\nPaket: ${record.plan || '-'}\nSisa: ${Math.ceil(left / 86_400_000)} hari\n\nKetik *YA* untuk konfirmasi.`
    );
    return true;
  }

  if (cmd === 'startjadibotuser') {
    const target = normalizeJbNumber(rest.split(/\s+/)[0] || '');
    const record = target ? db.getJbInstance(target) || db.findJbInstanceByNumber(target) : null;
    if (!record) {
      await ctx.sendText('❌ Instance tidak ditemukan.');
      return true;
    }
    if (record.status === 'BANNED') {
      await ctx.sendText('❌ Instance dibanned dan tidak bisa dinyalakan.');
      return true;
    }
    if (Number(record.expiresAt || 0) <= Date.now()) {
      await ctx.sendText('❌ Masa aktif habis. Perpanjang paket dulu.');
      return true;
    }
    if (!manager) {
      await ctx.sendText('❌ Layanan jadibot belum siap.');
      return true;
    }
    const result = await manager.activate({
      ownerJid: record.ownerJid || `${record.key}@s.whatsapp.net`,
      number: record.number || record.key,
      days: 0,
      plan: record.plan
    });
    await ctx.sendText(result.ok ? `✅ Instance *${record.number || record.key}* dinyalakan ulang.` : `❌ ${result.error}`);
    return true;
  }

  if (cmd === 'jadibotconfirm' || cmd === 'jadibotreject') {
    const orderId = rest.split(/\s+/)[0];
    if (!orderId) {
      await ctx.sendText(`Gunakan: *${prefix}${cmd} <id_order>*`);
      return true;
    }
    const result =
      cmd === 'jadibotconfirm'
        ? await confirmManualOrder(orderId, { manager, by: ctx.senderNumber || '' })
        : await rejectManualOrder(orderId, { manager });
    await ctx.sendText(result.ok ? `✅ Order *${orderId}* ${cmd === 'jadibotconfirm' ? 'dikonfirmasi dan diaktifkan' : 'ditolak'}.` : `❌ ${result.error}`);
    return true;
  }
  return false;
}

async function handleConfirmReply(ctx, session, text) {
  const answer = text.trim().toUpperCase();
  if (session.type === 'stopall') {
    if (session.removeSession && session.stage === 'first') {
      if (answer !== 'YA') {
        await ctx.sendText('Dibatalkan.');
        return;
      }
      updateSession(confirmKey(ctx.jid), { ...session, stage: 'second' }, 120_000);
      await ctx.sendText('⚠️ Konfirmasi kedua: folder sesi akan DIHAPUS permanen. Ketik *YA HAPUS* untuk lanjut.');
      return;
    }
    const expected = session.removeSession ? 'YA HAPUS' : 'YA';
    if (answer !== expected) {
      await ctx.sendText('Dibatalkan.');
      return;
    }
    const manager = runtimeManager();
    clearSession(confirmKey(ctx.jid));
    if (!manager) {
      await ctx.sendText('❌ Layanan jadibot belum siap.');
      return;
    }
    const result = await manager.stopAll({ removeSession: Boolean(session.removeSession) });
    await ctx.sendText(
      `✅ Selesai. Dihentikan: *${result.stopped}* dari *${result.total}* instance.` +
        (result.failed.length ? `\nGagal: ${result.failed.join(', ')}` : '') +
        '\nBot utama tetap online.'
    );
    return;
  }
  if (session.type === 'stopuser') {
    if (answer !== 'YA') {
      await ctx.sendText('Dibatalkan.');
      return;
    }
    clearSession(confirmKey(ctx.jid));
    const manager = runtimeManager();
    if (!manager) {
      await ctx.sendText('❌ Layanan jadibot belum siap.');
      return;
    }
    const result = await manager.stopInstance(session.key, { byOwner: true });
    await ctx.sendText(result.ok ? `✅ Instance *${session.key}* dihentikan. Data tetap tersimpan.` : `❌ ${result.error}`);
  }
}

async function handleInteraction(ctx, id) {
  if (!id || !id.startsWith('jb:')) return false;
  const manager = runtimeManager();
  const parts = id.split(':');

  if (id === 'jb:pairing') {
    await startInputPairing(ctx);
    return true;
  }
  if (id === 'jb:qr') {
    if (!manager) {
      await ctx.sendText('❌ Layanan jadibot belum siap.');
      return true;
    }
    const result = await manager.startQr({ userJid: ctx.jid });
    await ctx.sendText(result.ok ? '📱 QR sedang dibuat dan dikirim di chat ini. Scan lewat WhatsApp → Perangkat Tertaut.' : `❌ ${result.error}`);
    return true;
  }
  if (id === 'jb:paket') {
    await showPlans(ctx);
    return true;
  }
  if (id === 'jb:storeaddon') {
    await showPlanDetail(ctx, 'store');
    return true;
  }
  if (id === 'jb:status') {
    await showStatus(ctx);
    return true;
  }
  if (id === 'jb:bantuan') {
    await ctx.sendText(helpText());
    return true;
  }
  if (parts[1] === 'plan' && parts[2]) {
    await showPlanDetail(ctx, parts.slice(2).join(':'));
    return true;
  }
  if (parts[1] === 'buy' && parts[2] && parts[3]) {
    await handleBuy(ctx, parts[2], parts[3] === 'manual' ? 'manual' : 'auto');
    return true;
  }
  if (parts[1] === 'confirm' || parts[1] === 'reject') {
    if (!ctx.isOwner) {
      await ctx.sendText('❌ Perintah ini khusus owner bot.');
      return true;
    }
    const orderId = parts.slice(2).join(':');
    const result =
      parts[1] === 'confirm'
        ? await confirmManualOrder(orderId, { manager, by: ctx.senderNumber || '' })
        : await rejectManualOrder(orderId, { manager });
    await ctx.sendText(result.ok ? `✅ Order *${orderId}* diproses.` : `❌ ${result.error}`);
    return true;
  }
  return false;
}

export default {
  name: 'jadibot',
  description: 'Jadi bot: instance terisolasi, pairing/QR, trial, paket, pembayaran, add-on store, stop owner.',

  async init(ctx = {}) {
    if (!config.features.jadibot) return;
    const manager = createJadibotManager({
      logger: ctx.logger || null,
      getUserSock: ctx.getSock || (() => null)
    });
    setJadibotRuntime({ manager, api: ctx.api || null, logger: ctx.logger || null, getSock: ctx.getSock || (() => null) });

    adminServer = startJadibotAdminServer({ manager, logger: ctx.logger || null });
    await manager.restoreActive().catch(() => {});
    if (!expiryInterval) {
      expiryInterval = setInterval(() => {
        const runtime = getJadibotRuntime();
        if (!runtime?.manager) return;
        void checkJadibotExpiry({ manager: runtime.manager, logger: runtime.logger }).catch(() => {});
      }, INTERVAL_MS);
      expiryInterval.unref?.();
    }
    if (!pollInterval) {
      const pollMs = Math.max(3000, Math.min(Number(config.payment.pollIntervalMs) || 10000, 30000));
      pollInterval = setInterval(() => {
        if (pollingJb) return;
        const runtime = getJadibotRuntime();
        if (!runtime?.manager || !runtime.api) return;
        pollingJb = true;
        void pollPendingJbOrders({ api: runtime.api, manager: runtime.manager, logger: runtime.logger })
          .catch(() => {})
          .finally(() => {
            pollingJb = false;
          });
      }, pollMs);
      pollInterval.unref?.();
    }
  },

  async onMessage(ctx, { text }) {
    if (!config.features.jadibot) return false;
    const prefix = config.bot.prefix || '!';
    const raw = String(text || '').trim();
    if (!raw) return false;

    // Balasan konfirmasi owner (YA / YA HAPUS) atau input pairing.
    const confirm = getSession(confirmKey(ctx.jid));
    if (confirm) {
      if (raw.startsWith(prefix) || raw.startsWith('/')) {
        clearSession(confirmKey(ctx.jid));
      } else {
        await handleConfirmReply(ctx, confirm, raw);
        return true;
      }
    }
    const input = getSession(inputKey(ctx.jid));
    if (input) {
      if (raw.startsWith(prefix) || raw.startsWith('/')) {
        clearSession(inputKey(ctx.jid));
      } else if (input.step === 'pairing') {
        const manager = runtimeManager();
        clearSession(inputKey(ctx.jid));
        if (!isValidJbNumber(raw)) {
          await ctx.sendText('❌ Nomor tidak valid. Gunakan format 628xxxxxxxx tanpa + atau spasi. Ketuk *Pairing Code* di menu *jadibot* untuk mencoba lagi.');
          return true;
        }
        if (!manager) {
          await ctx.sendText('❌ Layanan jadibot belum siap.');
          return true;
        }
        const result = await manager.startPairing({ userJid: ctx.jid, number: raw });
        if (!result.ok) {
          await ctx.sendText(
            result.error === 'COOLDOWN'
              ? `⛔ Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(result.retryInMs / 60000)} menit.`
              : `❌ ${result.error}`
          );
          return true;
        }
        await ctx.sendText('⏳ Menyiapkan kode pairing...');
        return true;
      }
    }

    // Bukti pembayaran manual: user mengirim gambar/dokumen.
    const manual = getSession(manualKey(ctx.jid));
    const content = ctx.message?.message || {};
    if (manual && (content.imageMessage || content.documentMessage)) {
      const order = db.getJbOrder(manual.orderId);
      if (order && order.status === 'PENDING') {
        db.updateJbOrder(order.id, { bukti: content.documentMessage ? 'document' : 'image', buktiAt: Date.now() });
        await ctx.sendText(`✅ Bukti untuk order *${order.id}* diterima. Menunggu konfirmasi owner.`);
        await notifyOwners(
          ctx,
          `💳 *Bukti pembayaran jadibot*\nOrder: *${order.id}*\nNomor: ${order.number}\nPaket: ${order.paket} (${formatRupiah(order.harga)})\n\nKetik *${prefix}jadibotconfirm ${order.id}* atau *${prefix}jadibotreject ${order.id}*.`
        );
      }
      return true;
    }
    if (manual && /^batal$/i.test(raw)) {
      clearSession(manualKey(ctx.jid));
      await ctx.sendText('ℹ️ Menunggu bukti dibatalkan. Order tetap tersimpan.');
      return true;
    }

    const parsed = parseCommand(raw, prefix);
    if (!parsed) return false;

    if (USER_COMMANDS.has(parsed.cmd)) {
      const arg = parsed.rest.split(/\s+/)[0]?.toLowerCase() || '';
      if (arg === 'pairing') {
        const number = parsed.rest.split(/\s+/)[1];
        if (number) {
          const manager = runtimeManager();
          const result = manager ? await manager.startPairing({ userJid: ctx.jid, number }) : { ok: false, error: 'Layanan jadibot belum siap.' };
          await ctx.sendText(result.ok ? '⏳ Menyiapkan kode pairing...' : `❌ ${result.error}`);
        } else {
          await startInputPairing(ctx);
        }
        return true;
      }
      if (arg === 'qr') return (await handleInteraction(ctx, 'jb:qr')) || true;
      if (arg === 'status') {
        await showStatus(ctx);
        return true;
      }
      if (arg === 'bantuan') {
        await ctx.sendText(helpText());
        return true;
      }
      await showJadibotMenu(ctx);
      return true;
    }

    if (OWNER_COMMANDS.has(parsed.cmd)) {
      return handleOwnerCommand(ctx, parsed.cmd, parsed.rest, prefix);
    }
    return false;
  },

  async onButton(ctx, interaction) {
    if (!config.features.jadibot) return false;
    return handleInteraction(ctx, interaction?.id);
  },

  async onList(ctx, interaction) {
    if (!config.features.jadibot) return false;
    return handleInteraction(ctx, interaction?.id);
  }
};
