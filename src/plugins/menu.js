import config from '../../config.js';
import { fillTemplate, footerText, formatUptime, truncate } from '../helpers.js';
import db from '../db.js';
import { clearSession } from '../state.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import AkszaynBuilder from '../lib/akszyn-builder.js';

const { AIRich } = AkszaynBuilder;

const commandList = (names, { prefix, isGroup = false } = {}) => {
  const prefixes = isGroup ? groupCommandPrefixes(prefix) : [prefix, '/'];
  const list = [];
  for (const p of prefixes) {
    for (const name of names) list.push(`${p}${name}`);
  }
  if (isGroup) list.push(...names);
  return [...new Set(list)];
};

const MENU_COMMANDS = (prefix, isGroup = false) => [
  ...commandList(['menu', 'start'], { prefix, isGroup }),
  'menu',
  'start',
  'mulai'
];

const HELP_COMMANDS = (prefix, isGroup = false) => [
  ...commandList(['help', 'bantuan'], { prefix, isGroup }),
  'help',
  'bantuan'
];

export default {
  name: 'menu',
  description: 'Menu utama, bantuan, dan navigasi tombol.',

  async onMessage(ctx, { text }) {
    const command = text.trim().toLowerCase();
    const prefix = config.bot.prefix;

    if (MENU_COMMANDS(prefix, ctx.isGroup).includes(command)) {
      // Menu selalu menghentikan flow yang sedang menunggu input.
      clearSession(`validate:${ctx.jid}`);
      clearSession(`topup:${ctx.jid}`);
      await ctx.plugins.store?.cancelForMenu?.(ctx);
      db.setOptOut(ctx.jid, false);
      await ctx.sendMenu();
      return true;
    }

    if (HELP_COMMANDS(prefix, ctx.isGroup).includes(command)) {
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

    if (id === 'menu:grouphelp') {
      await ctx.sendText(groupMenuText());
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

// Samarkan nomor owner di menu (mis. 6281••••890) kecuali config.menu.showOwnerNumber=true.
export function maskOwnerNumber(number = '') {
  const text = String(number || '');
  if (!config.menu.showOwnerNumber && text.length > 7) {
    return `${text.slice(0, 4)}••••${text.slice(-3)}`;
  }
  return text;
}

/**
 * Susun section menu utama dari config.menu.sections. Baris Admin ditambah untuk owner.
 * Total baris selalu <= 10 agar list tidak terpotong.
 */
export function buildMenuSections({ owner = false, isGroup = false } = {}) {
  const maxRows = 10;
  const sections = (config.menu.sections || []).map((section) => ({
    title: truncate(section.title || 'Menu', 24),
    rows: (section.rows || [])
      .filter((row) => row && row.id && row.title && (!row.ownerOnly || owner))
      .map((row) => ({
        id: row.id,
        title: truncate(row.title, 24),
        description: truncate(row.description || '', 72)
      }))
  }));

  if (isGroup) {
    const groupRow = { id: 'menu:grouphelp', title: 'Menu Grup', description: 'Perintah grup: kick, tagall, antilink, dll' };
    const bantuan = sections.find((section) => /bantuan/i.test(section.title));
    if (bantuan) bantuan.rows.push(groupRow);
    else sections.push({ title: 'Grup', rows: [groupRow] });
  }

  if (owner) {
    const adminRow = { id: 'admin:open', title: 'Admin', description: 'Panel owner: saldo, statistik, locks' };
    const target = sections.find((section) => /bantuan/i.test(section.title)) || sections[sections.length - 1];
    if (target) target.rows.push(adminRow);
    else sections.push({ title: 'Bantuan', rows: [adminRow] });
  }

  let total = 0;
  const limited = [];
  for (const section of sections) {
    if (total >= maxRows) break;
    const rows = section.rows.slice(0, maxRows - total);
    if (!rows.length) continue;
    limited.push({ title: section.title, rows });
    total += rows.length;
  }
  return limited;
}

const ROW_COMMANDS = {
  'menu:catalog': 'katalog',
  'menu:favorites': 'favorit',
  'menu:history': 'riwayat',
  'menu:trx': 'riwayat',
  'menu:topup': 'topup',
  'menu:balance': 'saldo',
  'menu:help': 'help',
  'menu:grouphelp': 'help',
  'menu:search': 'cari',
  'admin:open': 'admin'
};

const rowCommand = (id = '') => ROW_COMMANDS[id] || String(id).split(':').pop();

// Kartu menu AIRich: banner, info bot/user, tabel perintah, dan pill perintah.
export function createMenuRich(sock, session = {}) {
  const {
    owner = false,
    isGroup = false,
    groupName = '',
    pushName = '',
    senderNumber = '',
    botNumber = ''
  } = session;
  const prefix = config.bot.prefix;
  const botName = config.bot.name;
  const name = truncate(pushName || 'Pengguna', 30);
  const ownerNumber = config.owner.numbers[0];
  const featureCount = Object.values(config.features).filter(Boolean).length;
  const sections = buildMenuSections({ owner, isGroup });

  const infoText =
    `*${config.menu.title || '🛍️ MENU UTAMA'}*\n` +
    `👋 Halo, *${name}*! ${config.menu.body || 'Pilih layanan yang kamu butuhkan.'}\n\n` +
    `▸ Owner — ${owner ? '✅' : '❌'}\n` +
    `▸ Nomor — ${senderNumber || '-'}\n` +
    `▸ Chat — ${isGroup ? `👥 Grup${groupName ? ` — ${truncate(groupName, 20)}` : ''}` : '👤 Privat'}\n` +
    `▸ Owner bot — ${ownerNumber ? maskOwnerNumber(ownerNumber) : '-'}`;

  const botTable = [
    ['BOT', 'INFO'],
    ['Nama', botName],
    ['Mode', config.bot.mode],
    ['Uptime', formatUptime(process.uptime())],
    ['Fitur', String(featureCount)],
    ['Prefix', prefix]
  ];

  const menuTable = [['MENU', 'KETIK']];
  const commands = [];
  for (const section of sections) {
    for (const row of section.rows) {
      const command = rowCommand(row.id);
      menuTable.push([`${section.title}: ${truncate(row.title, 24)}`, `${prefix}${command}`]);
      if (!commands.includes(`${prefix}${command}`)) commands.push(`${prefix}${command}`);
    }
  }

  // Sengaja tanpa addImage: banner gambar di kartu AIRich bikin menu tidak
  // tampil di sebagian perangkat. Banner tetap dipakai di fallback list.
  const rich = new AIRich(sock, { dynamic: false });
  rich
    .setTitle(config.menu.title || '🛍️ MENU UTAMA')
    .setSubtitle(botName)
    .setFooter(footerText())
    .addText(infoText, { id: 'menu-info' })
    .addTable(botTable, { id: 'menu-bot' })
    .addTable(menuTable, { id: 'menu-list' })
    .addText(`💡 Ketik ${prefix}menu kapan saja untuk buka menu ini lagi.`, { id: 'menu-tip' });

  if (commands.length) {
    rich.addSuggest(commands.slice(0, 8), { id: 'menu-suggest' });
  }
  const menuLinkNumber = botNumber || ownerNumber;
  if (menuLinkNumber) {
    rich.addFooterAction(
      [
        { text: '💬 CHAT OWNER', url: `https://wa.me/${ownerNumber || menuLinkNumber}` },
        { text: '☰ BUKA MENU', url: `https://wa.me/${menuLinkNumber}?text=${encodeURIComponent(`${prefix}menu`)}` }
      ],
      { id: 'menu-action' }
    );
  }
  return rich;
}

export async function sendRichMenu(sock, jid, session = {}, quoted) {
  const rich = createMenuRich(sock, session);
  await rich.send(jid, quoted ? { quoted } : undefined);
  return { rich };
}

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
    `• ${p}rvo — buka media view once (reply pesannya)`,
    `• ${p}saldo — cek saldo reseller (admin)`,
    `• ${p}admin — panel admin: saldo, mutasi, statistik (owner)`,
    `• ${p}checkpayment <ref_id> — cek tagihan dan lanjutkan order (owner)`,
    `• ${p}stop — berhenti menerima broadcast`,
    '',
    '*Fitur Grup (admin grup):*',
    `• ${p}kick / ${p}add / ${p}promote / ${p}demote — kelola member`,
    `• ${p}tagall / ${p}hidetag — tag semua member`,
    `• ${p}groupinfo / ${p}listadmin / ${p}linkgc / ${p}resetlinkgc`,
    `• ${p}open / ${p}close / ${p}setnamegc / ${p}setdeskgc / ${p}setppgc / ${p}getppgc`,
    `• ${p}poll <tanya> | opsi1 | opsi2 — buat poll`,
    `• ${p}antilink ${p}antitoxic ${p}antisticker ${p}antidocument ${p}antimedia on/off`,
    `• ${p}warn ${p}listwarn ${p}resetwarn ${p}setmaxwarn — sistem warning`,
    `• ${p}slowmode on 30 | onlycommand 30 | off`,
    `• ${p}afk <alasan> — status AFK`,
    `• ${p}welcome / ${p}goodbye on/off/set <teks> — sambutan member`,
    `• ${p}setrulesgrup / ${p}rulesgrup / ${p}resetrulesgrup`,
    '',
    'Cara order: pilih produk, isi data sesuai form, lalu pilih pembayaran *Otomatis* atau *Manual*.',
    'Otomatis: saldo reseller dipotong langsung, atau bayar QRIS/e-wallet lalu order jalan otomatis.',
    'Manual: transfer ke admin, kirim bukti, lalu owner menekan Approve atau Reject.',
    'Tekan tombol *Check ID* sebelum order untuk produk game/e-wallet yang mendukung cek ID.'
  ].join('\n');
}

// Daftar perintah grup untuk chat grup. Prefix grup: . * ? ! $ #
export function groupMenuText() {
  const p = '.';
  return [
    `*${config.bot.name} — Menu Grup*`,
    '',
    'Prefix grup: . * ? ! $ # (dan /)',
    'Contoh: *.kick @user*, *!tagall Halo*, *#antilink on*',
    '',
    '*Admin grup:*',
    `• ${p}kick / ${p}add / ${p}promote / ${p}demote — kelola member`,
    `• ${p}tagall / ${p}hidetag — tag semua member`,
    `• ${p}groupinfo / ${p}listadmin / ${p}linkgc / ${p}resetlinkgc`,
    `• ${p}open / ${p}close / ${p}setnamegc / ${p}setdeskgc / ${p}setppgc / ${p}getppgc`,
    `• ${p}poll <tanya> | opsi1 | opsi2 — buat poll`,
    '',
    '*Penjaga grup:*',
    `• ${p}antilink ${p}antitoxic ${p}antisticker ${p}antidocument ${p}antimedia on/off`,
    `• ${p}warn ${p}listwarn ${p}resetwarn ${p}setmaxwarn — sistem warning`,
    `• ${p}slowmode on 30 | onlycommand 30 | off`,
    `• ${p}afk <alasan> — status AFK`,
    '',
    '*Sambutan member:*',
    `• ${p}welcome / ${p}goodbye on/off/set <teks> — sambutan member`,
    `• ${p}setrulesgrup / ${p}rulesgrup / ${p}resetrulesgrup`
  ].join('\n');
}

export function welcomeText() {
  return fillTemplate(config.bot.welcome, { name: config.bot.name });
}

// Teks menu utama bergaya kartu info seperti bot premium.
export function buildMenuText({ owner = false, isGroup = false, groupName = '', pushName = '', senderNumber = '' } = {}) {
  const prefix = config.bot.prefix;
  const ownerNumber = config.owner.numbers[0];
  const featureCount = Object.values(config.features).filter(Boolean).length;
  const name = truncate(pushName || 'Pengguna', 30);
  const number = senderNumber || '-';
  const labels = config.catalog?.categoryOrder?.map((key) =>
    config.catalog?.categoryLabels?.[key] || key
  ) || [];
  const categoryInfo = truncate(labels.join(', '), 80);

  const lines = [
    `*╭─〔 🛍️ ${config.bot.name.toUpperCase()} 〕*`,
    '┃',
    '┃ *╭─ 乂 B O T  I N F O*',
    `┃ └ ◦ Nama : ${config.bot.name}`,
    `┃ └ ◦ Mode : 🔓 ${config.bot.mode}`,
    `┃ └ ◦ Uptime : ${formatUptime(process.uptime())}`,
    `┃ └ ◦ Fitur : ${featureCount}`,
    `┃ └ ◦ Prefix : ${prefix}`,
    `┃ └ ◦ Owner : ${ownerNumber ? maskOwnerNumber(ownerNumber) : '-'}`,
    '┃',
    '┃ *╭─ 乂 U S E R  I N F O*',
    `┃ └ ◦ Nama : ${name}`,
    `┃ └ ◦ Owner : ${owner ? '✅' : '❌'}`,
    `┃ └ ◦ Nomor : ${number}`,
    `┃ └ ◦ Chat : ${isGroup ? `👥 Grup${groupName ? ` — ${truncate(groupName, 20)}` : ''}` : '👤 Privat'}`,
    '┃',
    '┃ *╭─ 乂 K A T E G O R I*',
    `┃ └ ◦ 🗂️ Kategori : ${categoryInfo || '-'}`,
    `┃ └ ◦ 🛒 Katalog — ketik ${prefix}katalog`,
    `┃ └ ◦ ⭐ Favorit — ketik ${prefix}favorit`,
    `┃ └ ◦ 💳 Top Up — ketik ${prefix}topup`,
    `┃ └ ◦ 📜 Riwayat — ketik ${prefix}riwayat`,
    ...(owner
      ? [`┃ └ ◦ 💰 Cek Saldo — ketik ${prefix}saldo`, `┃ └ ◦ 🛠️ Panel Admin — ketik ${prefix}admin`]
      : []),
    ...(isGroup
      ? [
          '┃',
          '┃ *╭─ 乂 G R U P  M E N U*',
          '┃ └ ◦ Prefix : . * ? ! $ #',
          '┃ └ ◦ 🛡️ Admin — .kick .add .promote .demote',
          '┃ └ ◦ 📢 Tag — .tagall .hidetag',
          '┃ └ ◦ ⚙️ Penjaga — .antilink .antitoxic .slowmode',
          '┃ └ ◦ 👋 Sambutan — .welcome .goodbye .rulesgrup',
          '┃ └ ◦ ℹ️ Info — .groupinfo .listadmin .linkgc'
        ]
      : []),
    '┃',
    `*╰─〔 ${prefix}menu • ${config.bot.name} 〕*`
  ];

  return lines.join('\n');
}
