import config from '../../config.js';
import { fillTemplate, footerText, formatUptime, truncate, userJidOf } from '../helpers.js';
import db from '../db.js';
import { clearSession } from '../state.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import { groupMenuSections, groupSectionText, sendGroupMenuCard } from '../services/groupMenuCard.js';

const commandList = (names, { prefix, isGroup = false } = {}) => {
  const prefixes = groupCommandPrefixes(prefix);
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
      clearSession(`validate:${userJidOf(ctx)}`);
      clearSession(`topup:${userJidOf(ctx)}`);
      await ctx.plugins.store?.cancelForMenu?.(ctx);
      db.setOptOut(userJidOf(ctx), false);
      await ctx.sendMenu();
      return true;
    }

    // Menu per kategori: !menuai, !menu ai, !menugroup, !menuowner, dst.
    const category = command.match(/^([^a-z0-9\s])menu\s*([a-z]+)(?:\s+([a-z]+))?$/);
    const group = category && groupCommandPrefixes(prefix).includes(category[1]) ? findMenuGroup(category[2]) : null;
    if (group?.key === 'group') {
      await sendGroupMenu(ctx, category[3]);
      return true;
    }
    if (group && !category[3]) {
      await sendFeatureList(ctx, group.key, 0);
      return true;
    }

    if (HELP_COMMANDS(prefix, ctx.isGroup).includes(command)) {
      await ctx.sendText(helpText({ owner: Boolean(ctx.isOwner) }));
      return true;
    }

    return false;
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;
    if (!id.startsWith('menu:')) return false;

    if (id.startsWith('menu:page:')) {
      await ctx.sendMenu(Number(id.split(':')[2]) || 0);
      return true;
    }

    if (id === 'menu:catalog') {
      await ctx.plugins.store?.showCategories?.(ctx);
      return true;
    }

    if (id === 'menu:balance') {
      await ctx.plugins.balance?.showBalance?.(ctx);
      return true;
    }

    if (id === 'menu:help') {
      await ctx.sendText(helpText({ owner: Boolean(ctx.isOwner) }));
      return true;
    }

    if (id === 'menu:grouphelp') {
      await sendGroupMenu(ctx);
      return true;
    }

    if (id.startsWith('menu:gc:')) {
      await sendGroupMenu(ctx, id.slice('menu:gc:'.length));
      return true;
    }

    if (id === 'menu:ownerhelp') {
      await sendFeatureList(ctx, 'owner', 0);
      return true;
    }

    if (id.startsWith('menu:features:')) {
      const [, , key, page] = id.split(':');
      await sendFeatureList(ctx, key, Number(page) || 0);
      return true;
    }

    if (id.startsWith('menu:cmd:')) {
      const cmd = id.slice('menu:cmd:'.length);
      await ctx.sendButtons({
        title: `⌘ ${cmd}`.slice(0, 60),
        body: commandGuide(cmd).slice(0, 1024),
        footer: footerText(),
        buttons: [{ id: 'menu:home', text: '🏠 Menu' }]
      });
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

// Kategori menu, dipakai menu bot utama DAN menu jadibot. Satu perintah hanya
// boleh ada di satu kategori; perintah owner hanya di kategori `ownerOnly`.
// `menu` = perintah pembuka kategori (mis. !menuai atau !menu ai).
// Perintah migrasi ditambahkan oleh src/migrasi/loader.js.
export const FEATURE_GROUPS = [
  {
    key: 'group',
    title: '🧩 Menu Grup',
    description: 'Kelola grup: member, keamanan, absen',
    menu: ['menugroup', 'menugrup', 'menugc'],
    commands: [
      { cmd: 'kick', desc: 'Keluarkan member: !kick @user' },
      { cmd: 'add', desc: 'Tambah member: !add 628xxxx' },
      { cmd: 'promote', desc: 'Jadikan admin: !promote @user' },
      { cmd: 'demote', desc: 'Turunkan admin: !demote @user' },
      { cmd: 'tagall', desc: 'Tag semua member: !tagall pesan' },
      { cmd: 'hidetag', desc: 'Tag tersembunyi: !hidetag pesan' },
      { cmd: 'groupinfo', desc: 'Info grup: !groupinfo' },
      { cmd: 'listadmin', desc: 'Daftar admin grup: !listadmin' },
      { cmd: 'linkgc', desc: 'Link undangan grup: !linkgc' },
      { cmd: 'resetlinkgc', desc: 'Reset link grup: !resetlinkgc' },
      { cmd: 'open', desc: 'Buka grup: !open [durasi]' },
      { cmd: 'close', desc: 'Tutup grup: !close [durasi]' },
      { cmd: 'setnamegc', desc: 'Ganti nama grup: !setnamegc <nama>' },
      { cmd: 'setdeskgc', desc: 'Ganti deskripsi grup: !setdeskgc <teks>' },
      { cmd: 'setppgc', desc: 'Ganti foto grup (reply gambar)' },
      { cmd: 'getppgc', desc: 'Ambil foto grup: !getppgc' },
      { cmd: 'poll', desc: 'Buat poll: !poll tanya | opsi1 | opsi2' },
      { cmd: 'antilink', desc: 'Blokir link: !antilink on/off' },
      { cmd: 'antitoxic', desc: 'Blokir kata kasar: !antitoxic on/off' },
      { cmd: 'antisticker', desc: 'Blokir stiker: !antisticker on/off' },
      { cmd: 'antidocument', desc: 'Blokir dokumen: !antidocument on/off' },
      { cmd: 'antimedia', desc: 'Blokir media: !antimedia on/off' },
      { cmd: 'warn', desc: 'Beri peringatan: !warn @user [alasan]' },
      { cmd: 'listwarn', desc: 'Daftar peringatan: !listwarn' },
      { cmd: 'resetwarn', desc: 'Reset peringatan: !resetwarn @user' },
      { cmd: 'setmaxwarn', desc: 'Batas peringatan: !setmaxwarn <angka>' },
      { cmd: 'slowmode', desc: 'Mode lambat: !slowmode on 30 | off' },
      { cmd: 'afk', desc: 'Status AFK: !afk <alasan>' },
      { cmd: 'antivirtex', desc: 'Proteksi pesan besar: !antivirtex on/off' },
      { cmd: 'antiraid', desc: 'Proteksi join massal: !antiraid on/off' },
      { cmd: 'captcha', desc: 'Verifikasi member baru: !captcha on/off' },
      { cmd: 'filterkata', desc: 'Blokir kata: !filterkata add <kata>' },
      { cmd: 'addtoxic', desc: 'Tambah kata toxic: !addtoxic <kata>' },
      { cmd: 'deltoxic', desc: 'Hapus kata toxic: !deltoxic <kata>' },
      { cmd: 'listtoxic', desc: 'Daftar kata toxic: !listtoxic' },
      { cmd: 'whitelistlink', desc: 'Domain diizinkan: !whitelistlink add <domain>' },
      { cmd: 'trusted', desc: 'Member tepercaya: !trusted add @user' },
      { cmd: 'listinaktif', desc: 'Member pasif: !listinaktif [hari]' },
      { cmd: 'kickinaktif', desc: 'Keluarkan member pasif: !kickinaktif <hari> confirm' },
      { cmd: 'temagc', desc: 'Tema grup: !temagc set <teks>' },
      { cmd: 'jadwalgc', desc: 'Jadwal buka/tutup: !jadwalgc set open 08:00' },
      { cmd: 'rekapgrup', desc: 'Rekap aktivitas grup: !rekapgrup [hari]' },
      { cmd: 'welcome', desc: 'Sambutan member: !welcome on/off/gambar on/set <teks>' },
      { cmd: 'goodbye', desc: 'Pesan keluar: !goodbye on/off/gambar on/set <teks>' },
      { cmd: 'setrulesgrup', desc: 'Atur aturan grup: !setrulesgrup <teks>' },
      { cmd: 'rulesgrup', desc: 'Lihat aturan grup: !rulesgrup' },
      { cmd: 'resetrulesgrup', desc: 'Hapus aturan grup: !resetrulesgrup' },
      { cmd: 'addcmd', desc: 'Perintah buatan grup: !addcmd nama isi' },
      { cmd: 'delcmd', desc: 'Hapus perintah grup: !delcmd <nama>' },
      { cmd: 'listcmd', desc: 'Daftar perintah grup: !listcmd' },
      { cmd: 'addnote', desc: 'Tambah catatan grup: !addnote nama isi' },
      { cmd: 'note', desc: 'Lihat catatan grup: !note <nama>' },
      { cmd: 'delnote', desc: 'Hapus catatan grup: !delnote <nama>' },
      { cmd: 'listnote', desc: 'Daftar catatan grup: !listnote' },
      { cmd: 'mute', desc: 'Mute member: !mute @user [durasi]' },
      { cmd: 'unmute', desc: 'Lepas mute: !unmute @user' },
      { cmd: 'listmute', desc: 'Daftar member dimute: !listmute' },
      { cmd: 'antidelete', desc: 'Notifikasi pesan dihapus: !antidelete on/off' },
      { cmd: 'antiedit', desc: 'Notifikasi pesan diedit: !antiedit on/off' },
      { cmd: 'tagadmin', desc: 'Tag semua admin: !tagadmin pesan' },
      { cmd: 'ephemeral', desc: 'Pesan sementara: !ephemeral off|1d|7d|90d' },
      { cmd: 'pin', desc: 'Sematkan pesan (reply): !pin' },
      { cmd: 'unpin', desc: 'Lepas sematan (reply): !unpin' },
      { cmd: 'listreq', desc: 'Permintaan bergabung: !listreq' },
      { cmd: 'acc', desc: 'Terima permintaan: !acc <nomor|all>' },
      { cmd: 'tolakreq', desc: 'Tolak permintaan: !tolakreq <nomor|all>' },
      { cmd: 'giveaway', desc: 'Mulai giveaway: !giveaway hadiah | durasi | pemenang' },
      { cmd: 'ikut', desc: 'Ikut giveaway: !ikut' },
      { cmd: 'gapeserta', desc: 'Peserta giveaway: !gapeserta' },
      { cmd: 'gaend', desc: 'Akhiri giveaway: !gaend' },
      { cmd: 'gabatal', desc: 'Batalkan giveaway: !gabatal' },
      { cmd: 'absen', desc: 'Absen: !absen [keterangan]' },
      { cmd: 'listabsen', desc: 'Daftar absen: !listabsen' },
      { cmd: 'resetabsen', desc: 'Reset absen: !resetabsen' }
    ]
  },
  {
    key: 'ai',
    title: '🤖 Menu AI',
    description: 'Tanya AI, buat dan edit gambar dengan AI',
    menu: ['menuai'],
    commands: [
      { cmd: 'ai', desc: 'Tanya AI: !ai pertanyaan' }
    ]
  },
  {
    key: 'download',
    title: '⬇️ Menu Download',
    description: 'Unduh dari YouTube, TikTok, Spotify, dll.',
    menu: ['menudownload', 'menudl'],
    commands: [
      { cmd: 'play', desc: 'Audio YouTube: !play judul lagu' },
      { cmd: 'tiktok', desc: 'Video/foto TikTok: !tiktok link' }
    ]
  },
  {
    key: 'search',
    title: '🔎 Menu Pencarian',
    description: 'Cari video, gambar, artikel, dan data',
    menu: ['menusearch', 'menucari'],
    commands: []
  },
  {
    key: 'stalk',
    title: '🕵️ Menu Stalk',
    description: 'Lihat profil akun game dan media sosial',
    menu: ['menustalk'],
    commands: []
  },
  {
    key: 'sticker',
    title: '🎨 Menu Sticker & Maker',
    description: 'Buat stiker, kartu, logo, dan edit gambar',
    menu: ['menusticker', 'menustiker', 'menumaker'],
    commands: [
      { cmd: 'sticker', desc: 'Gambar/video jadi stiker (butuh ffmpeg)' },
      { cmd: 'swm', desc: 'Sticker dengan watermark: !swm pack | author' },
      { cmd: 'toimg', desc: 'Stiker jadi gambar' },
      { cmd: 'tovideo', desc: 'Stiker animasi jadi video' }
    ]
  },
  {
    key: 'audio',
    title: '🎵 Menu Musik & Suara',
    description: 'Info lagu, lirik, chord, dan suara',
    menu: ['menumusik', 'menuaudio'],
    commands: []
  },
  {
    key: 'tools',
    title: '🧰 Menu Tools',
    description: 'Kalkulator, QR, todo, konverter, zakat',
    menu: ['menutools'],
    commands: [
      { cmd: 'calc', desc: 'Kalkulator: !calc 12*3' },
      { cmd: 'base64', desc: 'Encode/decode Base64: !base64 encode teks' },
      { cmd: 'terbilang', desc: 'Angka jadi kata: !terbilang 125000' },
      { cmd: 'konversi', desc: 'Konversi satuan: !konversi 1 km m' },
      { cmd: 'zakat', desc: 'Kalkulator zakat: !zakat maal 100000000' },
      { cmd: 'readmore', desc: 'Teks baca selengkapnya: !readmore judul | isi' },
      { cmd: 'qrcode', desc: 'Gambar QR: !qrcode teks' },
      { cmd: 'barcode', desc: 'Gambar Code128: !barcode teks' },
      { cmd: 'worldclock', desc: 'Jam dunia: !worldclock tokyo' },
      { cmd: 'pomodoro', desc: 'Timer fokus: !pomodoro 25 belajar' },
      { cmd: 'todo', desc: 'Daftar tugas: !todo add beli galon' },
      { cmd: 'rvo', desc: 'Buka media view once (reply pesan): !rvo' }
    ]
  },
  {
    key: 'info',
    title: '📰 Menu Info',
    description: 'Cuaca, gempa, berita, dan status bot',
    menu: ['menuinfo'],
    commands: [
      { cmd: 'chinfo', desc: 'Info saluran: !chinfo <link>' }
    ]
  },
  {
    key: 'anime',
    title: '🌸 Menu Anime & Gambar',
    description: 'Jadwal anime dan gambar acak',
    menu: ['menuanime', 'menugambar'],
    commands: []
  },
  {
    key: 'game',
    title: '🎮 Menu Game',
    description: 'Tebak-tebakan, kuis, dan game interaktif',
    menu: ['menugame'],
    commands: [
      { cmd: 'suit', desc: 'Main suit: !suit batu | kertas | gunting' },
      { cmd: 'tebaktebakan', desc: 'Tebak-tebakan: !tebaktebakan' },
      { cmd: 'kuis', desc: 'Kuis: !kuis' }
    ]
  },
  {
    key: 'rpg',
    title: '⚔️ Menu RPG',
    description: 'Petualangan, kerja, ekonomi, dan clan',
    menu: ['menurpg'],
    commands: []
  },
  {
    key: 'fun',
    title: '🔮 Menu Hiburan',
    description: 'Quotes, gombalan, kerang ajaib, ramalan',
    menu: ['menufun', 'menuhiburan'],
    commands: [
      { cmd: 'kerangajaib', desc: 'Tanya kerang ajaib: !kerangajaib <pertanyaan>' },
      { cmd: 'ramalan', desc: 'Ramalan harian: !ramalan' },
      { cmd: 'kapal', desc: 'Cek kapal: !kapal <nama>' },
      { cmd: 'ship', desc: 'Ship pasangan: !ship <nama1> <nama2>' },
      { cmd: 'quotes', desc: 'Kata bijak: !quotes' },
      { cmd: 'gombalan', desc: 'Gombalan: !gombalan' }
    ]
  },
  {
    key: 'cek',
    title: '💯 Menu Cek',
    description: 'Cek jodoh, khodam, dan cek seru lainnya',
    menu: ['menucek'],
    commands: [
      { cmd: 'cekjodoh', desc: 'Cek kecocokan pasangan: !cekjodoh <nama1> <nama2>' },
      { cmd: 'cekhodam', desc: 'Cek hodam: !cekhodam <nama>' }
    ]
  },
  {
    key: 'user',
    title: '👤 Menu Profil',
    description: 'Daftar, level, koin, energi, ulang tahun',
    menu: ['menuuser', 'menuprofil'],
    commands: []
  },
  {
    key: 'donate',
    title: '❤️ Donasi & Sewa',
    description: 'Info donatur dan sewa bot untuk grup',
    menu: ['menudonasi', 'menusewa'],
    commands: [
      { cmd: 'donatur', desc: 'Info donasi: !donatur' },
      { cmd: 'listdonatur', desc: 'Daftar donatur: !listdonatur' },
      { cmd: 'sewabot', desc: 'Info sewa bot untuk grup: !sewabot' }
    ]
  },
  {
    key: 'jadibot',
    title: '📱 Jadi Bot',
    description: 'Pairing/QR, paket, add-on store',
    menu: ['menujadibot'],
    commands: [
      { cmd: 'jadibot', desc: 'Menu jadi bot: pairing/QR, paket, add-on store' },
      { cmd: 'jadibotkey', desc: 'Atur API key gateway bot jadibot' }
    ]
  },
  {
    key: 'owner',
    title: '👑 Menu Owner',
    description: 'Mode, bio, plugin, sewa, data user',
    menu: ['menuowner'],
    ownerOnly: true,
    commands: [
      { cmd: 'mode', desc: 'Mode layanan bot: !mode public|self' },
      { cmd: 'setbio', desc: 'Ubah bio bot: !setbio <teks>' },
      { cmd: 'plugins', desc: 'Daftar plugin aktif: !plugins' },
      { cmd: 'topcmd', desc: 'Perintah paling sering dipakai: !topcmd [jumlah]' },
      { cmd: 'errorlog', desc: 'Log error bot: !errorlog [jumlah|clear]' },
      { cmd: 'carifitur', desc: 'Cari perintah: !carifitur <kata>' },
      { cmd: 'autobio', desc: 'Bio otomatis: !autobio [teks|off]' },
      { cmd: 'autoread', desc: 'Auto baca pesan: !autoread on|off' },
      { cmd: 'autotyping', desc: 'Auto mengetik: !autotyping on|off' },
      { cmd: 'anticall', desc: 'Tolak panggilan: !anticall on|off' },
      { cmd: 'backup', desc: 'Backup database: !backup' },
      { cmd: 'rekonsiliasi', desc: 'Rekonsiliasi dana: !rekonsiliasi' },
      { cmd: 'kredit', desc: 'Catat kredit manual: !kredit <jid> <jumlah>' },
      { cmd: 'refund', desc: 'Refund manual: !refund <ref> <nominal>' },
      { cmd: 'listsewa', desc: 'Daftar sewa bot: !listsewa' },
      { cmd: 'addsewa', desc: 'Tambah sewa: !addsewa <paket|durasi> [nama]' },
      { cmd: 'delsewa', desc: 'Hapus sewa: !delsewa [id_grup@g.us]' },
      { cmd: 'sewamode', desc: 'Mode sewa grup: !sewamode on|off' }
    ]
  },
  {
    key: 'channel',
    title: '📢 Menu Channel',
    description: 'Kelola saluran WhatsApp',
    menu: ['menuchannel'],
    ownerOnly: true,
    commands: [
      { cmd: 'setch', desc: 'Simpan saluran tujuan: !setch <link|off>' },
      { cmd: 'chfollow', desc: 'Ikuti saluran: !chfollow' },
      { cmd: 'chunfollow', desc: 'Berhenti ikuti saluran: !chunfollow' },
      { cmd: 'chmute', desc: 'Bisukan saluran: !chmute' },
      { cmd: 'chunmute', desc: 'Aktifkan saluran: !chunmute' },
      { cmd: 'chcreate', desc: 'Buat saluran: !chcreate <nama>' },
      { cmd: 'chname', desc: 'Ganti nama saluran: !chname <nama>' },
      { cmd: 'chdesc', desc: 'Ganti deskripsi saluran: !chdesc <teks>' }
    ]
  },
  {
    key: 'jpm',
    title: '📣 Menu JPM',
    description: 'Broadcast ke semua grup',
    menu: ['menujpm'],
    ownerOnly: true,
    commands: [
      { cmd: 'jpm', desc: 'Kirim ke semua grup: !jpm <teks>' },
      { cmd: 'jpmtag', desc: 'Kirim sambil tag member: !jpmtag <teks>' },
      { cmd: 'jpmlist', desc: 'Daftar grup dan jeda: !jpmlist' },
      { cmd: 'jpmstop', desc: 'Hentikan JPM: !jpmstop' }
    ]
  },
  {
    key: 'admin',
    title: '🛠️ Panel Admin',
    description: 'Saldo, statistik, locks, pengaturan',
    menu: ['menuadmin'],
    ownerOnly: true,
    commands: [
      { cmd: 'admin', desc: 'Panel owner: !admin' },
      { cmd: 'saldo', desc: 'Cek saldo reseller: !saldo' },
      { cmd: 'mutasi', desc: 'Mutasi saldo: !mutasi' },
      { cmd: 'stats', desc: 'Statistik bot: !stats' },
      { cmd: 'locks', desc: 'Status lock: !locks' },
      { cmd: 'leaderboard', desc: 'Peringkat: !leaderboard' },
      { cmd: 'checkpayment', desc: 'Cek tagihan: !checkpayment <ref_id>' },
      { cmd: 'settings', desc: 'Pengaturan bot: !settings' },
      { cmd: 'broadcast', desc: 'Broadcast owner: !broadcast confirm <pesan>' },
      { cmd: 'ip', desc: 'IP publik untuk whitelist gateway: !ip' }
    ]
  }
];

/** Cari kategori dari nama menu, mis. "menuai", "menu ai", atau "ai". */
export function findMenuGroup(name = '') {
  const key = String(name).toLowerCase().replace(/\s+/g, '').replace(/^menu/, '');
  if (!key) return null;
  return FEATURE_GROUPS.find((group) => group.key === key || group.menu.includes(`menu${key}`)) || null;
}

const visibleGroups = ({ owner = false } = {}) =>
  FEATURE_GROUPS.filter((group) => group.commands.length && (!group.ownerOnly || owner));

const groupBlock = (group, { prefix, compact = true }) => {
  const lines = compact
    ? wrapMenuCommands(group.commands.map((entry) => `${prefix}${entry.cmd}`))
    : group.commands.map((entry) => `${prefix}${entry.cmd} — ${entry.desc.replace(/!/g, prefix)}`);
  return [`*${group.title}*`, ...lines.map((line) => `• ${line}`)].join('\n');
};

/** Teks satu kategori saja. */
export function categoryMenuText(groupKey, { prefix = config.bot.prefix } = {}) {
  const group = FEATURE_GROUPS.find((entry) => entry.key === groupKey);
  return group ? `${groupBlock(group, { prefix })}\n\nTotal: ${group.commands.length} perintah` : '';
}

/** Daftar kategori beserta perintah pembukanya. Kategori owner hanya untuk owner. */
export function categoryIndexText({ prefix = config.bot.prefix, owner = false } = {}) {
  const line = (group) => `• ${group.title} — ketik *${prefix}${group.menu[0]}*`;
  const groups = visibleGroups({ owner });
  const ownerGroups = groups.filter((group) => group.ownerOnly);
  return [
    '*Daftar Menu*',
    ...groups.filter((group) => !group.ownerOnly).map(line),
    ...(ownerGroups.length ? ['', '*Khusus Owner*', ...ownerGroups.map(line)] : [])
  ].join('\n');
}

const FEATURE_ROW_IDS = {
  group: 'menu:grouphelp',
  owner: 'menu:ownerhelp',
  admin: 'admin:open'
};

const menuRow = (row) => ({
  id: row.id,
  title: truncate(row.title, 24),
  description: truncate(row.description || '', 72)
});

function featureGroupRows({ owner = false } = {}) {
  return visibleGroups({ owner }).map((group) => ({
    section: group.ownerOnly ? 'Khusus Owner' : 'Fitur',
    id: FEATURE_ROW_IDS[group.key] || `menu:features:${group.key}:0`,
    title: truncate(group.title, 24),
    description: truncate(group.description, 72)
  }));
}

/** Semua baris menu utama, berurutan. Dipakai menu utama dan menu jadibot. */
export function buildMenuItems({ owner = false } = {}) {
  const before = [];
  const bantuan = [];
  const seen = new Set();
  for (const section of config.menu.sections || []) {
    const sectionTitle = truncate(section.title || 'Menu', 24);
    const isBantuan = /bantuan/i.test(sectionTitle);
    for (const row of section.rows || []) {
      if (!row || !row.id || !row.title) continue;
      if (row.ownerOnly && !owner) continue;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const item = { section: sectionTitle, ...menuRow(row) };
      if (isBantuan) bantuan.push(item);
      else before.push(item);
    }
  }
  const features = featureGroupRows({ owner }).filter((row) => !seen.has(row.id));
  return [
    ...before,
    ...features.filter((row) => row.section === 'Fitur'),
    ...bantuan,
    ...features.filter((row) => row.section !== 'Fitur')
  ];
}

/** Bagi baris menjadi halaman list (maks 10 baris per halaman, termasuk navigasi). */
export function paginateMenuItems(items, page = 0, { perPage = 8, pageId, backId = '' } = {}) {
  const totalPages = Math.max(1, Math.ceil(items.length / perPage));
  const safePage = Math.min(Math.max(Number(page) || 0, 0), totalPages - 1);
  const slice = items.slice(safePage * perPage, safePage * perPage + perPage);
  const sections = [];
  for (const item of slice) {
    let section = sections.find((entry) => entry.title === item.section);
    if (!section) {
      section = { title: item.section, rows: [] };
      sections.push(section);
    }
    section.rows.push({ id: item.id, title: item.title, description: item.description });
  }
  const nav = [];
  if (safePage < totalPages - 1) {
    nav.push({ id: pageId(safePage + 1), title: '➡️ Berikutnya', description: `Halaman ${safePage + 2} dari ${totalPages}` });
  }
  if (safePage > 0) {
    nav.push({ id: pageId(safePage - 1), title: '⬅️ Sebelumnya', description: `Halaman ${safePage} dari ${totalPages}` });
  }
  if (backId) nav.push({ id: backId, title: '🏠 Menu Utama', description: 'Kembali ke menu' });
  if (nav.length) {
    if (!sections.length) sections.push({ title: 'Navigasi', rows: [] });
    sections[sections.length - 1].rows.push(...nav);
  }
  return { page: safePage, totalPages, sections };
}

export function menuPageCount({ owner = false } = {}) {
  return Math.max(1, Math.ceil(buildMenuItems({ owner }).length / 8));
}

/** Halaman menu utama: section + row, semua fitur ada di list (dipaginasi). */
export function buildMenuSections({ owner = false, isGroup = false, page = 0 } = {}) {
  return paginateMenuItems(buildMenuItems({ owner }), page, {
    perPage: 8,
    pageId: (n) => `menu:page:${n}`
  }).sections;
}

/** Daftar perintah satu grup fitur sebagai list (dipaginasi, maks 10 baris). */
export function buildFeatureListSections(groupKey, { owner = false, page = 0, pageId, cmdId, backId = 'menu:home' } = {}) {
  const group = FEATURE_GROUPS.find((entry) => entry.key === groupKey);
  // Kategori owner tidak boleh terbuka untuk orang lain, termasuk lewat ID tombol.
  if (!group || (group.ownerOnly && !owner)) return { page: 0, totalPages: 1, sections: [], group: null };
  const items = group.commands.map((entry) => ({
    section: truncate(group.title, 24),
    id: cmdId ? cmdId(entry.cmd) : `menu:cmd:${entry.cmd}`,
    title: truncate(`⌘ ${entry.cmd}`, 24),
    description: truncate(entry.desc, 72)
  }));
  const result = paginateMenuItems(items, page, {
    perPage: 7,
    pageId: pageId || ((n) => `menu:features:${groupKey}:${n}`),
    backId
  });
  return { ...result, group };
}

/** Teks panduan singkat satu perintah fitur. */
export function commandGuide(cmd, { prefix = config.bot.prefix } = {}) {
  const name = String(cmd || '').toLowerCase();
  for (const group of FEATURE_GROUPS) {
    const found = group.commands.find((entry) => entry.cmd === name);
    if (found) {
      return [`⌘ *${prefix}${name}*`, '', truncate(found.desc, 200), '', `Ketik: *${prefix}${name}*`].join('\n');
    }
  }
  return [`⌘ *${prefix}${name}*`, '', `Ketik *${prefix}${name}* untuk memakai perintah ini.`].join('\n');
}

const LIST_BODY_MAX = 1024;

/**
 * Buka menu grup. `choice` kosong = daftar bagian, nama bagian = isi bagian itu,
 * `teks` = semua perintah, `html` = kartu HTML percobaan.
 */
export async function openGroupMenu({ choice = '', prefix = config.bot.prefix, backId = 'menu:home', sendText, sendList, sendCard = null }) {
  const { commands } = FEATURE_GROUPS.find((group) => group.key === 'group');
  const sections = groupMenuSections(commands);
  const name = String(choice || '').toLowerCase();
  const section = sections.find((entry) => entry.key === name);
  if (section) return sendText(groupSectionText(section, { prefix }));
  const allText = categoryMenuText('group', { prefix });
  if (name === 'html' && sendCard) {
    return sendCard({ commands, prefix, botName: config.bot.name, fallbackText: allText });
  }
  if (name === 'teks' || typeof sendList !== 'function') return sendText(allText);
  const preview = (items) => truncate(items.map((item) => item.cmd).join(', '), 72);
  return sendList({
    title: truncate(`🧩 Menu Grup — ${config.bot.name}`, 60),
    body: [
      `${commands.length} perintah grup, dibagi ${sections.length} bagian:`,
      '',
      ...sections.map((entry) => `*${entry.title}* (${entry.items.length})\n${prefix}menugroup ${entry.key}`),
      '',
      'Tekan tombol di bawah untuk memilih bagian.'
    ].join('\n'),
    footer: footerText(),
    buttonText: 'Pilih Bagian',
    sections: [
      {
        title: 'Menu Grup',
        rows: [
          ...sections.map((entry) => ({ id: `menu:gc:${entry.key}`, title: entry.title, description: preview(entry.items) })),
          { id: 'menu:gc:teks', title: 'Semua perintah', description: 'Daftar singkat semua perintah grup' },
          { id: backId, title: '🏠 Menu Utama', description: 'Kembali ke menu' }
        ]
      }
    ]
  });
}

const sendGroupMenu = (ctx, choice = '') =>
  openGroupMenu({
    choice,
    sendText: (text) => ctx.sendText(text),
    sendList: (payload) => ctx.sendList(payload),
    sendCard: (data) => sendGroupMenuCard(ctx.sock, ctx.jid, { ...data, groupName: ctx.groupMetadata?.subject, quoted: ctx.message })
  });

/**
 * Isi pesan satu kategori: `text` dikirim lebih dulu bila daftar perintahnya
 * melebihi batas isi list WhatsApp, `body` untuk isi list.
 */
export function categoryMessage(result, { prefix = config.bot.prefix } = {}) {
  const hint = `Halaman ${result.page + 1}/${result.totalPages}. Pilih perintah untuk lihat cara pakai.`;
  const short = `*${result.group.title}*\n${result.group.description}\n\n${hint}`;
  if (result.page > 0) return { text: '', body: short };
  const full = categoryMenuText(result.group.key, { prefix });
  const body = `${full}\n\n${hint}`;
  return body.length <= LIST_BODY_MAX ? { text: '', body } : { text: full, body: short };
}

// Tampilkan satu kategori saja: semua perintahnya plus list untuk cara pakai.
async function sendFeatureList(ctx, groupKey, page = 0) {
  const owner = Boolean(ctx.isOwner);
  const target = FEATURE_GROUPS.find((entry) => entry.key === groupKey);
  if (target?.ownerOnly && !owner) {
    await ctx.sendText('❌ Menu ini khusus owner.');
    return;
  }
  const result = buildFeatureListSections(groupKey, { owner, page });
  if (!result.group) {
    await ctx.sendMenu();
    return;
  }
  const { text, body } = categoryMessage(result);
  if (text) await ctx.sendText(text);
  const rows = result.sections.flatMap((section) => section.rows);
  await ctx.sendList({
    title: truncate(`${result.group.title} — ${config.bot.name}`, 60),
    body,
    footer: footerText(),
    buttonText: 'Pilih Perintah',
    sections: [{ title: truncate(result.group.title, 24), rows }]
  });
}

// Samarkan nomor owner di menu (mis. 6281••••890) kecuali config.menu.showOwnerNumber=true.
export function maskOwnerNumber(number = '') {
  const text = String(number || '');
  if (!config.menu.showOwnerNumber && text.length > 7) {
    return `${text.slice(0, 4)}••••${text.slice(-3)}`;
  }
  return text;
}

export function helpText({ owner = false } = {}) {
  const p = config.bot.prefix;
  return [
    `*${config.bot.name} — Bantuan*`,
    '',
    '*Toko:*',
    `• ${p}menu — tampilkan menu`,
    `• ${p}katalog — lihat produk per kategori`,
    `• ${p}cari <kata> — cari produk`,
    `• ${p}favorit — produk favorit`,
    `• ${p}topup — isi saldo reseller`,
    `• ${p}riwayat — riwayat pesanan`,
    `• ${p}trx <ref_id> — cek status transaksi`,
    `• ${p}struk [ref_id] — kirim ulang struk order`,
    `• ${p}stop — berhenti menerima broadcast`,
    `• ${p}owner — kontak owner`,
    '',
    categoryIndexText({ prefix: p, owner }),
    '',
    '_Semua perintah bisa memakai prefix . * ? ! $ # /_',
    '',
    'Cara order: pilih produk, isi data sesuai form, lalu pilih pembayaran *Otomatis* atau *Manual*.',
    'Otomatis: bot membuat tagihan QRIS/e-wallet dulu. Setelah pembayaran terverifikasi, order diproses otomatis.',
    'Manual: transfer ke admin, kirim bukti, lalu owner menekan Approve atau Reject.',
    'Tekan tombol *Check ID* sebelum order untuk produk game/e-wallet yang mendukung cek ID.'
  ].join('\n');
}

// Teks menu owner: hanya kategori khusus owner.
export function ownerMenuText({ prefix = config.bot.prefix } = {}) {
  return [
    `*${config.bot.name} — Menu Owner*`,
    '',
    '_Prefix yang didukung: . * ? ! $ # /_',
    '',
    FEATURE_GROUPS.filter((group) => group.ownerOnly)
      .map((group) => groupBlock(group, { prefix, compact: false }))
      .join('\n\n')
  ].join('\n');
}

export function welcomeText() {
  return fillTemplate(config.bot.welcome, { name: config.bot.name });
}

// Teks menu utama bergaya kartu info seperti bot premium.
// Pecah daftar perintah jadi baris pendek. Lebih dari ini, WhatsApp di HP
// memotong baris tepat setelah tanda prefix.
function wrapMenuCommands(names, width = 34) {
  const lines = [];
  let line = '';
  for (const name of names) {
    const next = line ? `${line} ${name}` : name;
    if (line && next.length > width) {
      lines.push(line);
      line = name;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function buildMenuText({
  owner = false,
  isGroup = false,
  groupName = '',
  pushName = '',
  senderNumber = '',
  prefix: prefixOverride = config.bot.prefix,
  page = 0,
  totalPages = 1,
  instance = null
} = {}) {
  const prefix = prefixOverride;
  const ownerNumber = config.owner.numbers[0];
  const featureCount = instance?.fitur ?? Object.values(config.features).filter(Boolean).length;
  const name = truncate(pushName || 'Pengguna', 30);
  const number = senderNumber || '-';
  const labels = config.catalog?.categoryOrder?.map((key) =>
    config.catalog?.categoryLabels?.[key] || key
  ) || [];
  const categoryInfo = truncate(labels.join(', '), 50);
  const menuNames = (ownerOnly) =>
    wrapMenuCommands(
      visibleGroups({ owner }).filter((group) => Boolean(group.ownerOnly) === ownerOnly).map((group) => `${prefix}${group.menu[0]}`)
    ).map((line) => `┃   ${line}`);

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
    ...(totalPages > 1 ? [`┃ └ ◦ Halaman : ${Math.min(page + 1, totalPages)}/${totalPages}`] : []),
    '┃',
    '┃ *╭─ 乂 U S E R  I N F O*',
    `┃ └ ◦ Nama : ${name}`,
    `┃ └ ◦ Status Owner : ${owner ? '✅' : '❌'}`,
    `┃ └ ◦ Nomor : ${number}`,
    `┃ └ ◦ Chat : ${isGroup ? `👥 Grup${groupName ? ` — ${truncate(groupName, 20)}` : ''}` : '👤 Privat'}`,
    '┃',
    ...(instance
      ? [
          '┃ *╭─ 乂 B O T  I N S T A N C E*',
          `┃ └ ◦ Nomor Bot : ${instance.number}`,
          `┃ └ ◦ Status : ${instance.status} • sisa ${instance.days} hari`,
          `┃ └ ◦ Store add-on : ${instance.active ? '✅ aktif' : '❌ nonaktif'}`,
          `┃ └ ◦ Masa aktif : ${instance.expiresAt} WIB`,
          '┃',
          '┃ *╭─ 乂 P E R I N T A H*',
          '┃ ◦ Perintah Toko',
          ...wrapMenuCommands(['store', 'checkout', 'stok'].map((name) => `${prefix}${name}`)).map((line) => `┃   ${line}`),
          '┃ ◦ Perintah Pemilik',
          ...wrapMenuCommands(['tambahproduk', 'editproduk', 'hapusproduk', 'setkategori', 'setgambar', 'daftarproduk', 'orderlist', 'orderdone', 'orderbatal'].map((name) => `${prefix}${name}`)).map((line) => `┃   ${line}`),
          '┃ ◦ Perintah Info',
          ...wrapMenuCommands(['bantuan', 'jadibotkey'].map((name) => `${prefix}${name}`)).map((line) => `┃   ${line}`),
          '┃'
        ]
      : []),
    '┃ *╭─ 乂 K A T E G O R I*',
    `┃ └ ◦ 🗂️ Kategori : ${categoryInfo || '-'}`,
    `┃ └ ◦ 🛒 Katalog — ketik ${prefix}katalog`,
    `┃ └ ◦ ⭐ Favorit — ketik ${prefix}favorit`,
    `┃ └ ◦ 💳 Top Up — ketik ${prefix}topup`,
    `┃ └ ◦ 📜 Riwayat — ketik ${prefix}riwayat`,
    '┃',
    '┃ *╭─ 乂 M E N U  F I T U R*',
    ...menuNames(false),
    ...(owner ? ['┃ *╭─ 乂 K H U S U S  O W N E R*', ...menuNames(true)] : []),
    '┃',
    footerText()
  ];

  return lines.join('\n');
}
