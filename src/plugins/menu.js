import { jadibotOwnerCommands } from '../services/jadibot/izinPemilik.js';
import config from '../../config.js';
import { fillTemplate, footerText, formatUptime, truncate, userJidOf, loadMenuImage } from '../helpers.js';
import db from '../db.js';
import { clearSession } from '../state.js';
import { groupCommandPrefixes } from '../services/groupStore.js';
import { groupMenuSections, groupSectionLines } from '../services/groupMenu.js';
import { menuFrame, sendMenuCard } from '../services/menuFrame.js';
import { cityWeather, renderMenuV2Card } from '../services/menuV2Card.js';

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

    const v2 = command.match(/^([^a-z0-9\s])menu\s*v2$/);
    if (v2 && groupCommandPrefixes(prefix).includes(v2[1])) {
      await openMenuV2({
        owner: Boolean(ctx.isOwner),
        isGroup: Boolean(ctx.isGroup),
        userName: ctx.message?.pushName,
        sendCard: (text, image) => sendMenuCard(ctx, text, image),
        sendList: (payload) => ctx.sendList(payload)
      });
      return true;
    }

    // Menu per kategori: !menuai, !menu ai, !menugroup, !menuowner, dst.
    const category = command.match(/^([^a-z0-9\s])menu\s*([a-z]+|\d{1,2})(?:\s+([a-z]+))?$/);
    const group = category && groupCommandPrefixes(prefix).includes(category[1]) ? findMenuGroup(category[2]) : null;
    if (group?.key === 'group') {
      await sendGroupMenu(ctx, category[3]);
      return true;
    }
    if (group && (!category[3] || category[3] === 'teks')) {
      await sendFeatureList(ctx, group.key, 0, { textOnly: category[3] === 'teks' });
      return true;
    }

    if (HELP_COMMANDS(prefix, ctx.isGroup).includes(command)) {
      await sendMenuCard(ctx, helpText({ owner: Boolean(ctx.isOwner) }), loadMenuImage());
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
      await sendMenuCard(ctx, helpText({ owner: Boolean(ctx.isOwner) }), loadMenuImage());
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
        image: loadMenuImage(FEATURE_GROUPS.find((group) => group.commands.some((entry) => entry.cmd === cmd))?.key),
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
/** Perintah yang butuh DIEZY_API_KEY. Tanpa kunci, tidak ada yang ditampilkan. */
const withDiezy = (commands) => (config.diezy.apiKey ? commands : []);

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
      { cmd: 'patungan', desc: 'Bagi tagihan dan catat yang sudah bayar: !patungan 150000 futsal @budi @ani' },
      { cmd: 'acara', desc: 'Undangan acara asli WhatsApp: !acara Futsal sabtu jam 7 malam di GOR' },
      { cmd: 'wrapped', desc: 'Rangkuman grup bergambar: !wrapped [bulan|aku]' },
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
      { cmd: 'resetabsen', desc: 'Reset absen: !resetabsen' },
      { cmd: 'antifake', desc: 'Blokir nomor asing: !antifake on/off/kode 62 60' },
      { cmd: 'antikudeta', desc: 'Lindungi admin grup: !antikudeta on/off' },
      { cmd: 'antispam', desc: 'Blokir pesan beruntun: !antispam on/off' },
      { cmd: 'antitagsw', desc: 'Blokir tag grup di status: !antitagsw on/off' },
      { cmd: 'antijudol', desc: 'Blokir promosi judi online: !antijudol on/off' },
      { cmd: 'antiaudiohf', desc: 'Blokir audio melengking: !antiaudiohf on/off/batas/riwayat' },
      { cmd: 'temajuara', desc: 'Tema kartu Top Global: !temajuara <nama>' },
      { cmd: 'autosticker', desc: 'Foto otomatis jadi stiker: !autosticker on/off' },
      { cmd: 'notifgrup', desc: 'Kabar admin baru/turun: !notifgrup on/off' },
      { cmd: 'autoreply', desc: 'Balasan otomatis: !autoreply add <kata> | <balasan>' },
      { cmd: 'votekick', desc: 'Keluarkan lewat vote: !votekick @user' },
      { cmd: 'undi', desc: 'Undi member acak: !undi [jumlah]' },
      { cmd: 'cekmember', desc: 'Jumlah member dan asalnya: !cekmember' },
      { cmd: 'teswelcome', desc: 'Coba pesan sambutan: !teswelcome' },
      { cmd: 'tesgoodbye', desc: 'Coba pesan keluar: !tesgoodbye' },
      { cmd: 'swgc', desc: 'Kirim status grup: !swgc <teks>' }
    ]
  },
  {
    key: 'ai',
    title: '🤖 Menu AI',
    description: 'Tanya AI, buat dan edit gambar dengan AI',
    menu: ['menuai'],
    commands: [
      { cmd: 'ai', desc: 'Tanya AI: !ai pertanyaan' },
      ...withDiezy([
        { cmd: 'gemini', desc: 'Tanya Gemini: !gemini pertanyaan' },
        { cmd: 'atomesus', desc: 'Tanya Atomesus: !atomesus pertanyaan' },
        { cmd: 'flux', desc: 'Buat gambar AI: !flux 9:16 kota malam hari' },
        { cmd: 'aivideo', desc: 'Buat video AI: !aivideo kucing di pantai' },
        { cmd: 'veo', desc: 'Foto jadi video (balas foto): !veo dia melambai' },
        { cmd: 'gerakfoto', desc: 'Foto jadi video pendek (balas foto)' }
      ])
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
    commands: [
      { cmd: 'wastalk', desc: 'Profil WhatsApp: !wastalk 628xxxx' },
      { cmd: 'mcavatar', desc: 'Skin Minecraft: !mcavatar <username>' },
      { cmd: 'stalkgd', desc: 'Profil Geometry Dash: !stalkgd <username>' }
    ]
  },
  {
    key: 'sticker',
    title: '🎨 Menu Sticker & Maker',
    description: 'Buat stiker, kartu, logo, dan edit gambar',
    menu: ['menusticker', 'menustiker', 'menumaker'],
    commands: [
      { cmd: 'sticker', desc: 'Gambar/video jadi stiker (butuh ffmpeg)' },
      { cmd: 'stikeraudio', desc: 'Stiker bersuara (reply foto/video): !stikeraudio' },
      { cmd: 'swm', desc: 'Sticker dengan watermark: !swm pack | author' },
      { cmd: 'toimg', desc: 'Stiker jadi gambar' },
      { cmd: 'tovideo', desc: 'Stiker animasi jadi video' },
      { cmd: 'brat', desc: 'Stiker teks brat: !brat <teks>' },
      { cmd: 'brathitam', desc: 'Brat latar hitam: !brathitam <teks>' },
      { cmd: 'brathijau', desc: 'Brat latar hijau: !brathijau <teks>' },
      { cmd: 'bratvid', desc: 'Brat bergerak: !bratvid <teks>' },
      { cmd: 'bratpink', desc: 'Brat latar pink: !bratpink <teks>' },
      { cmd: 'bratrb', desc: 'Teks tanpa latar: !bratrb <teks>' },
      { cmd: 'bratanime', desc: 'Anime memegang papan: !bratanime <teks>' },
      { cmd: 'bratpatrick', desc: 'Patrick: !bratpatrick <teks>' },
      { cmd: 'bratsquidward', desc: 'Squidward: !bratsquidward <teks>' },
      { cmd: 'bratkertas', desc: 'Kertas putih: !bratkertas <teks>' },
      { cmd: 'bratchika', desc: 'Chika: !bratchika <teks>' },
      { cmd: 'bratkobato', desc: 'Kobato: !bratkobato <teks>' },
      { cmd: 'bratnezuko', desc: 'Nezuko: !bratnezuko <teks>' },
      { cmd: 'bratqiqi', desc: 'Qiqi: !bratqiqi <teks>' },
      { cmd: 'bratruromiya', desc: 'Ruromiya: !bratruromiya <teks>' },
      { cmd: 'bratumaru', desc: 'Umaru: !bratumaru <teks>' },
      { cmd: 'bratgojo', desc: 'Gojo: !bratgojo <teks>' },
      { cmd: 'bratvermeil', desc: 'Vermeil: !bratvermeil <teks>' },
      { cmd: 'bratkarakter', desc: 'Karakter dengan papan: !bratkarakter <teks>' },
      { cmd: 'bratemon', desc: 'Doraemon: !bratemon <teks>' },
      { cmd: 'bratgura', desc: 'Gura menunjuk: !bratgura <teks>' },
      { cmd: 'bratblueai', desc: 'Balon bicara Blue Archive: !bratblueai <teks>' },
      { cmd: 'qc', desc: 'Stiker gelembung chat: !qc [warna] <teks>' },
      ...withDiezy([
        { cmd: 'fakewa', desc: 'Stiker chat WhatsApp tiruan: !fakewa Halo semua' }
      ]),
      { cmd: 'smemevid', desc: 'Stiker meme dari video: !smemevid atas | bawah' },
      { cmd: 'tempelstiker', desc: 'Tempel stiker ke pesan: !tempelstiker' },
      { cmd: 'kuncistiker', desc: 'Jadikan stiker avatar: !kuncistiker' },
      { cmd: 'tostickerpack', desc: 'Foto jadi sticker pack: !tostickerpack <nama>' },
      { cmd: 'stly', desc: 'Cari pack Sticker.ly: !stly <kata>' },
      { cmd: 'fstik', desc: 'Cari pack Telegram: !fstik <kata>' },
      { cmd: 'pinpack', desc: 'Gambar Pinterest jadi pack: !pinpack <kata>' },
      { cmd: 'attp', desc: 'Teks warna-warni bergerak: !attp <teks>' }
    ]
  },
  {
    key: 'audio',
    title: '🎵 Menu Musik & Suara',
    description: 'Info lagu, lirik, chord, dan suara',
    menu: ['menumusik', 'menuaudio'],
    commands: [
      { cmd: 'efekaudio', desc: 'Daftar efek audio: !efekaudio' },
      { cmd: 'potongaudio', desc: 'Potong audio (reply): !potongaudio 0:10 0:40' },
      { cmd: 'pitch', desc: 'Ubah nada (reply): !pitch 1.3' },
      { cmd: 'bass', desc: 'Bass lebih kuat (reply audio): !bass' },
      { cmd: 'blown', desc: 'Suara pecah (reply audio): !blown' },
      { cmd: 'chorus', desc: 'Paduan suara (reply audio): !chorus' },
      { cmd: 'deep', desc: 'Suara berat (reply audio): !deep' },
      { cmd: 'distortion', desc: 'Distorsi gitar (reply audio): !distortion' },
      { cmd: 'earrape', desc: 'Sangat keras (reply audio): !earrape' },
      { cmd: 'echo', desc: 'Gema (reply audio): !echo' },
      { cmd: 'fast', desc: 'Dipercepat (reply audio): !fast' },
      { cmd: 'fat', desc: 'Suara gemuk (reply audio): !fat' },
      { cmd: 'flanger', desc: 'Flanger (reply audio): !flanger' },
      { cmd: 'nightcore', desc: 'Nightcore (reply audio): !nightcore' },
      { cmd: 'reverb', desc: 'Ruangan besar (reply audio): !reverb' },
      { cmd: 'robot', desc: 'Suara robot (reply audio): !robot' },
      { cmd: 'slow', desc: 'Diperlambat (reply audio): !slow' },
      { cmd: 'smooth', desc: 'Suara lembut (reply audio): !smooth' },
      { cmd: 'tremolo', desc: 'Tremolo (reply audio): !tremolo' },
      { cmd: 'tupai', desc: 'Suara tupai (reply audio): !tupai' },
      { cmd: 'audio8d', desc: 'Suara berputar (reply audio): !audio8d' }
    ]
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
      ...withDiezy([
        { cmd: 'deepl', desc: 'Terjemahkan: !deepl en Selamat pagi' },
        { cmd: 'suara', desc: 'Teks jadi suara: !suara Halo semuanya' }
      ]),
      { cmd: 'qrcode', desc: 'Gambar QR: !qrcode teks' },
      { cmd: 'barcode', desc: 'Gambar Code128: !barcode teks' },
      { cmd: 'worldclock', desc: 'Jam dunia: !worldclock tokyo' },
      { cmd: 'pomodoro', desc: 'Timer fokus: !pomodoro 25 belajar' },
      { cmd: 'todo', desc: 'Daftar tugas: !todo add beli galon' },
      { cmd: 'rvo', desc: 'Buka media view once (reply pesan): !rvo' },
      { cmd: 'bacaqr', desc: 'Baca isi QR atau QRIS (balas foto)' },
      { cmd: 'bacapdf', desc: 'Ambil teks dari PDF (balas file)' },
      { cmd: 'topdf', desc: 'Foto jadi PDF: kirim foto, lalu !topdf nama' },
      { cmd: 'gabungpdf', desc: 'Gabung beberapa PDF jadi satu' },
      { cmd: 'ingatkan', desc: 'Pengingat: !ingatkan besok jam 7 bayar listrik' }
    ]
  },
  {
    key: 'info',
    title: '📰 Menu Info',
    description: 'Cuaca, gempa, berita, dan status bot',
    menu: ['menuinfo'],
    commands: [
      { cmd: 'chinfo', desc: 'Info saluran: !chinfo <link>' },
      { cmd: 'lapor', desc: 'Lapor masalah ke owner: !lapor <teks>' },
      { cmd: 'runtime', desc: 'Lama bot menyala: !runtime' },
      { cmd: 'cekid', desc: 'ID chat dan pengirim: !cekid' }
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
      { cmd: 'kuis', desc: 'Kuis: !kuis' },
      { cmd: '2048', desc: 'Gabung angka: !2048' },
      { cmd: 'c4', desc: 'Connect 4 lawan bot: !c4 sedang' },
      { cmd: 'ranjau', desc: 'Minesweeper: !ranjau mudah' },
      { cmd: 'ular', desc: 'Game ular: !ular' },
      { cmd: 'hangman', desc: 'Tebak kata per huruf: !hangman' },
      { cmd: 'tebakkode', desc: 'Tebak kode 4 angka: !tebakkode' },
      { cmd: 'wordle', desc: 'Tebak kata 5 huruf: !wordle' },
      { cmd: 'anagram', desc: 'Susun huruf acak: !anagram' },
      { cmd: 'tebakemoji', desc: 'Tebak arti emoji: !tebakemoji' }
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
    commands: [
      { cmd: 'profil', desc: 'Kartu profil: !profil [@user]' },
      { cmd: 'podium', desc: 'Peringkat pemain: !podium level/koin' },
      { cmd: 'topglobal', desc: 'Kartu juara semua grup: !topglobal level/koin/chat' },
      { cmd: 'referral', desc: 'Kode undangan: !referral [kode]' }
    ]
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
      { cmd: 'jadibotplan', desc: 'Daftar paket jadibot: !jadibotplan' },
      { cmd: 'stopjadibot', desc: 'Hentikan bot sendiri: !stopjadibot' },
      { cmd: 'startjadibot', desc: 'Nyalakan lagi bot sendiri: !startjadibot' },
      { cmd: 'bataljadibot', desc: 'Batalkan penautan: !bataljadibot' },
      { cmd: 'setnamajadibot', desc: 'Ganti nama bot sendiri: !setnamajadibot <nama>' }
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
      { cmd: 'teshtml', desc: 'Cek apakah HP menampilkan kartu HTML: !teshtml' },
      { cmd: 'setbio', desc: 'Ubah bio bot: !setbio <teks>' },
      { cmd: 'plugins', desc: 'Daftar plugin aktif: !plugins' },
      { cmd: 'topcmd', desc: 'Perintah paling sering dipakai: !topcmd [jumlah]' },
      { cmd: 'errorlog', desc: 'Log error bot: !errorlog [jumlah|clear]' },
      { cmd: 'carifitur', desc: 'Cari perintah: !carifitur <kata>' },
      { cmd: 'autobio', desc: 'Bio otomatis: !autobio [teks|off]' },
      { cmd: 'autoread', desc: 'Auto baca pesan: !autoread on|off' },
      { cmd: 'autotyping', desc: 'Auto mengetik: !autotyping on|off' },
      { cmd: 'anticall', desc: 'Tolak panggilan: !anticall on|off' },
      { cmd: 'backup', desc: 'Cadangan data ke WA owner: !backup [otomatis on|off]' },
      { cmd: 'rekonsiliasi', desc: 'Rekonsiliasi dana: !rekonsiliasi' },
      { cmd: 'kredit', desc: 'Catat kredit manual: !kredit <jid> <jumlah>' },
      { cmd: 'refund', desc: 'Refund manual: !refund <ref> <nominal>' },
      { cmd: 'listsewa', desc: 'Daftar sewa bot: !listsewa' },
      { cmd: 'addsewa', desc: 'Tambah sewa: !addsewa <paket|durasi> [nama]' },
      { cmd: 'delsewa', desc: 'Hapus sewa: !delsewa [id_grup@g.us]' },
      { cmd: 'sewamode', desc: 'Mode sewa grup: !sewamode on|off' },
      { cmd: 'ban', desc: 'Larang user memakai bot: !ban @user [alasan]' },
      { cmd: 'unban', desc: 'Izinkan user lagi: !unban @user' },
      { cmd: 'listban', desc: 'Daftar user banned: !listban' },
      { cmd: 'maintenance', desc: 'Tutup bot, fitur, atau menu: !maintenance on' },
      { cmd: 'onlygc', desc: 'Layani grup saja: !onlygc on|off' },
      { cmd: 'onlypc', desc: 'Layani chat pribadi saja: !onlypc on|off' },
      { cmd: 'anticulik', desc: 'Keluar dari grup tanpa izin: !anticulik on|off' },
      { cmd: 'listgrup', desc: 'Daftar grup bot: !listgrup' },
      { cmd: 'autoreadsw', desc: 'Lihat status otomatis: !autoreadsw on|off' },
      { cmd: 'listjadibotaktif', desc: 'Jadibot yang aktif: !listjadibotaktif' },
      { cmd: 'stopdandeletejadibot', desc: 'Stop jadibot dan hapus sesi: !stopdandeletejadibot <nomor>' }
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
      { cmd: 'jpmstop', desc: 'Hentikan JPM: !jpmstop' },
      { cmd: 'jpmht', desc: 'Tag member tanpa daftar nama: !jpmht <teks>' },
      { cmd: 'autojpm', desc: 'JPM otomatis: !autojpm on <menit> | <teks>' },
      { cmd: 'blacklistjpm', desc: 'Grup tanpa JPM: !blacklistjpm add' },
      { cmd: 'setdelayjpm', desc: 'Jeda antar grup: !setdelayjpm <detik>' }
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
  // !menu1, !menu2, dst. mengikuti urutan nomor di !menuv2.
  if (/^\d+$/.test(key)) return FEATURE_GROUPS.find((group) => group.key === menuV2Keys()[Number(key) - 1]) || null;
  return FEATURE_GROUPS.find((group) => group.key === key || group.menu.includes(`menu${key}`)) || null;
}

const visibleGroups = ({ owner = false } = {}) =>
  FEATURE_GROUPS.filter((group) => group.commands.length && (!group.ownerOnly || owner));

/** Teks satu kategori lengkap dalam bingkai menu. */
export function categoryMenuText(groupKey, { prefix = config.bot.prefix } = {}) {
  const group = FEATURE_GROUPS.find((entry) => entry.key === groupKey);
  if (!group) return '';
  return menuFrame(group.title, [
    { title: 'Perintah', lines: commandLines(group.commands, prefix) },
    { lines: [`◦ Total : ${group.commands.length} perintah`] }
  ]);
}

const commandLines = (commands, prefix) => wrapMenuCommands(commands.map((entry) => `${prefix}${entry.cmd}`));

const menuCommandLines = (groups, prefix) => groups.flatMap((group) => [`◦ ${group.title}`, `   ${prefix}${group.menu[0]}`]);

const indexBlocks = ({ prefix, owner }) => {
  const groups = visibleGroups({ owner });
  return [
    { title: 'Daftar Menu', lines: menuCommandLines(groups.filter((group) => !group.ownerOnly), prefix) },
    { title: 'Khusus Owner', lines: menuCommandLines(groups.filter((group) => group.ownerOnly), prefix) }
  ];
};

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

function featureGroupRows({ owner = false, jadibot = false } = {}) {
  return visibleGroups({ owner }).filter((group) => !jadibot || !group.ownerOnly || jadibotOwnerCommands(group).length).map((group) => ({
    section: group.ownerOnly ? 'Khusus Owner' : 'Fitur',
    id: FEATURE_ROW_IDS[group.key] || `menu:features:${group.key}:0`,
    title: truncate(group.title, 24),
    description: truncate(group.description, 72)
  }));
}

/** Semua baris menu utama, berurutan. Dipakai menu utama dan menu jadibot. */
export function buildMenuItems({ owner = false, jadibot = false } = {}) {
  const before = [];
  const bantuan = [];
  const seen = new Set();
  for (const section of config.menu.sections || []) {
    const sectionTitle = truncate(section.title || 'Menu', 24);
    const isBantuan = /bantuan/i.test(sectionTitle);
    for (const row of section.rows || []) {
      if (!row || !row.id || !row.title) continue;
      if (row.ownerOnly && (!owner || jadibot)) continue;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const item = { section: sectionTitle, ...menuRow(row) };
      if (isBantuan) bantuan.push(item);
      else before.push(item);
    }
  }
  const features = featureGroupRows({ owner, jadibot }).filter((row) => !seen.has(row.id));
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
export function buildFeatureListSections(groupKey, { owner = false, jadibot = false, page = 0, pageId, cmdId, backId = 'menu:home' } = {}) {
  const group = FEATURE_GROUPS.find((entry) => entry.key === groupKey);
  // Kategori owner tidak boleh terbuka untuk orang lain, termasuk lewat ID tombol.
  if (!group || (group.ownerOnly && !owner)) return { page: 0, totalPages: 1, sections: [], group: null };
  const commands = jadibot && group.ownerOnly ? jadibotOwnerCommands(group) : group.commands;
  if (!commands.length) return { page: 0, totalPages: 1, sections: [], group: null };
  const items = commands.map((entry) => ({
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

/** Panduan singkat satu perintah fitur. */
export function commandGuide(cmd, { prefix = config.bot.prefix } = {}) {
  const name = String(cmd || '').toLowerCase();
  const found = FEATURE_GROUPS.flatMap((group) => group.commands).find((entry) => entry.cmd === name);
  return menuFrame(`⌘ ${name}`, [
    { title: 'Keterangan', lines: [found ? truncate(found.desc.replace(/!(?=[a-z])/g, prefix), 200) : 'Perintah bot'] },
    { title: 'Cara Pakai', lines: [`Ketik: *${prefix}${name}*`] }
  ]);
}

const LIST_BODY_MAX = 1024;

/**
 * Buka menu grup. `choice` kosong = daftar bagian, nama bagian = isi bagian itu,
 * `teks` = semua perintah.
 */
export async function openGroupMenu({ choice = '', prefix = config.bot.prefix, backId = 'menu:home', sendCard, sendList }) {
  const { commands } = FEATURE_GROUPS.find((group) => group.key === 'group');
  const sections = groupMenuSections(commands);
  const name = String(choice || '').toLowerCase();
  const section = sections.find((entry) => entry.key === name);
  const image = loadMenuImage('group');
  if (section) {
    return sendCard(menuFrame('🧩 Menu Grup', [{ title: section.title, lines: groupSectionLines(section, { prefix }) }]), image);
  }
  if (name === 'teks' || typeof sendList !== 'function') return sendCard(categoryMenuText('group', { prefix }), image);
  const preview = (items) => truncate(items.map((item) => item.cmd).join(', '), 72);
  return sendList({
    title: truncate(`🧩 Menu Grup — ${config.bot.name}`, 60),
    image,
    body: menuFrame('🧩 Menu Grup', [
      { title: 'Info', lines: [`◦ Perintah : ${commands.length}`, `◦ Bagian : ${sections.length}`] },
      {
        title: 'Pilih Bagian',
        lines: [...sections.map((entry) => `◦ ${entry.title} (${entry.items.length})`), '', `Ketik: ${prefix}menugroup ${sections[0].key}`]
      }
    ]),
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
    sendCard: (text, image) => sendMenuCard(ctx, text, image),
    sendList: (payload) => ctx.sendList(payload)
  });

/**
 * Payload list satu kategori, bergaya menu utama. Halaman pertama memuat semua
 * perintah; bila melebihi batas isi list WhatsApp, sisanya disebut jumlahnya
 * dan tetap bisa dibuka lewat tombol atau `!menu<kategori> teks`.
 */
export function categoryList(result, { prefix = config.bot.prefix } = {}) {
  const { group, page, totalPages } = result;
  const rows = result.sections.flatMap((section) => section.rows);
  const info = { title: 'Info', lines: [`◦ Perintah : ${group.commands.length}`, ...(totalPages > 1 ? [`◦ Halaman : ${page + 1}/${totalPages}`] : [])] };
  const frame = (lines) => menuFrame(group.title, [info, { title: 'Perintah', lines }]);
  const commands = page > 0 ? group.commands.slice(page * 7, page * 7 + 7) : group.commands;
  const lines = commandLines(commands, prefix);
  let body = frame(lines);
  for (let shown = lines.length - 1; body.length > LIST_BODY_MAX && shown > 0; shown -= 1) {
    const visible = lines.slice(0, shown);
    const rest = commands.length - visible.join(' ').split(' ').length;
    body = frame([...visible, '', `+${rest} perintah lagi, ketik:`, `${prefix}${group.menu[0]} teks`]);
  }
  return {
    image: loadMenuImage(group.key),
    title: truncate(`${group.title} — ${config.bot.name}`, 60),
    body,
    footer: footerText(),
    buttonText: 'Pilih Perintah',
    sections: [{ title: truncate(group.title, 24), rows }]
  };
}

// Tampilkan satu kategori saja: semua perintahnya plus list untuk cara pakai.
async function sendFeatureList(ctx, groupKey, page = 0, { textOnly = false } = {}) {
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
  if (textOnly) {
    await sendMenuCard(ctx, categoryMenuText(groupKey), loadMenuImage(groupKey));
    return;
  }
  await ctx.sendList(categoryList(result));
}

const MENU_V2_SECTIONS = [
  ['「 TOKO 」', null],
  ['「 INTERNET & KREATIF 」', ['ai', 'download', 'search', 'stalk', 'sticker', 'audio', 'tools', 'info']],
  ['「 KOMUNITAS & HIBURAN 」', ['group', 'game', 'rpg', 'fun', 'cek', 'anime', 'user', 'donate', 'jadibot']],
  ['「 KHUSUS OWNER 」', ['owner', 'channel', 'jpm', 'admin']]
];

const menuV2Keys = () => MENU_V2_SECTIONS.flatMap(([, keys]) => keys || []);

/** Semua kategori dalam satu list, bernomor sesuai perintah !menu1, !menu2, dst. */
export function menuV2Sections({ owner = false } = {}) {
  const shop = (config.menu.sections || [])
    .flatMap((section) => section.rows || [])
    .filter((row) => row?.id && row.title && (owner || !row.ownerOnly))
    .map(menuRow);
  const visible = new Map(visibleGroups({ owner }).map((group) => [group.key, group]));
  return MENU_V2_SECTIONS.map(([title, keys]) => ({
    title,
    rows: keys
      ? keys.filter((key) => visible.has(key)).map((key) => {
          const group = visible.get(key);
          return {
            id: FEATURE_ROW_IDS[key] || `menu:features:${key}:0`,
            title: truncate(`${menuV2Keys().indexOf(key) + 1}. ${group.title.replace(/ Menu /, ' ')}`, 24),
            description: truncate(`${group.description} · ${group.commands.length} cmd`, 72)
          };
        })
      : shop
  })).filter((section) => section.rows.length);
}

const MENU_V2_TIPS = [
  'Cari lagu: {p}play <judul>',
  'Buat stiker: kirim foto dengan {p}sticker',
  'Unduh video: {p}aio <link>',
  'Lihat produk: {p}katalog',
  'Tanya AI: {p}ai <pertanyaan>',
  'Struk order terakhir: {p}struk',
  'Cek status bot: {p}ping'
];

/** !menuv2: kartu info bergambar, lalu satu list berisi semua kategori. */
export async function openMenuV2({ owner = false, isGroup = false, userName = '', prefix = config.bot.prefix, sendCard, sendList }) {
  const groups = visibleGroups({ owner });
  const total = groups.reduce((sum, group) => sum + group.commands.length, 0);
  const now = new Date();
  const format = (options) => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', ...options }).format(now);
  const time = `${format({ hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':')} WIB`;
  const date = format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const tiles = [
    ['Status', owner ? 'Owner' : 'Pengguna'],
    ['Chat', isGroup ? 'Grup' : 'Pribadi'],
    ['Total fitur', String(total)],
    ['Bot aktif', formatUptime(process.uptime())]
  ];
  const tip = MENU_V2_TIPS[Math.floor(Math.random() * MENU_V2_TIPS.length)].replace('{p}', prefix);
  const banner = loadMenuImage(Math.random() < 0.5 ? '' : 'group');
  const weather = await cityWeather(config.menu.city);
  const card = await renderMenuV2Card({
    banner, botName: config.bot.name, userName, tiles, weather, time, date, tip, footer: footerText()
  }).catch(() => null);
  if (card) {
    await sendCard(`👋 Halo *${truncate(userName || 'Kak', 30)}*! Tekan *✦ BUKA MENU* di pesan berikutnya.`, card);
  } else {
    await sendCard(
      menuFrame(`🛍️ ${config.bot.name}`, [
        { title: 'Info', lines: [...tiles, ...(weather ? [['Cuaca', weather]] : []), ['Waktu', time], ['Tanggal', date]].map(([label, value]) => `◦ ${label} : ${value}`) },
        { title: 'Tips', lines: [tip] }
      ]),
      banner
    );
  }
  const last = Math.max(...groups.map((group) => menuV2Keys().indexOf(group.key) + 1));
  const sections = menuV2Sections({ owner });
  return sendList({
    title: '📂 Pilih kategori',
    body: `Pilih kategori, atau ketik ${prefix}menu1 – ${prefix}menu${last}`,
    footer: footerText(),
    buttonText: '✦ BUKA MENU',
    sections,
    maxRows: 40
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
  const item = (usage, info) => [`◦ ${p}${usage}`, `   ${info}`];
  return menuFrame('❓ Bantuan', [
    {
      title: 'Toko',
      lines: [
        ...item('menu', 'Menu utama'),
        ...item('katalog', 'Produk per kategori'),
        ...item('cari <kata>', 'Cari produk'),
        ...item('favorit', 'Produk favorit'),
        ...item('topup', 'Isi saldo reseller'),
        ...item('riwayat', 'Riwayat pesanan'),
        ...item('trx <ref_id>', 'Cek status transaksi'),
        ...item('struk [ref_id]', 'Kirim ulang struk'),
        ...item('stop', 'Berhenti menerima broadcast'),
        ...item('owner', 'Kontak owner')
      ]
    },
    ...indexBlocks({ prefix: p, owner }),
    {
      title: 'Cara Order',
      lines: [
        '1. Pilih produk, lalu isi data sesuai form.',
        '2. Tekan *Check ID* bila tersedia.',
        '3. Pilih pembayaran:',
        '◦ *Otomatis*: bot membuat tagihan QRIS/e-wallet. Setelah pembayaran terverifikasi, order diproses otomatis.',
        '◦ *Manual*: transfer, kirim bukti, lalu tunggu owner.'
      ]
    },
    { lines: ['Semua perintah bisa memakai prefix . ! # $ /'] }
  ]);
}

export function welcomeText() {
  return fillTemplate(config.bot.welcome, { name: config.bot.name });
}

// Teks menu utama bergaya kartu info seperti bot premium.
// Pecah daftar perintah jadi baris pendek. Lebih dari ini, WhatsApp di HP
// memotong baris tepat setelah tanda prefix.
function wrapMenuCommands(names, width = 30) {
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
    ).map((line) => `┃ ${line}`);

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
          ...wrapMenuCommands(['store', 'checkout', 'stok', 'bantuan'].map((name) => `${prefix}${name}`)).map((line) => `┃ ${line}`),
          '┃'
        ]
      : []),
    // Bot jadibot punya toko sendiri; kategori toko bot utama tidak ditampilkan.
    ...(instance
      ? []
      : [
        '┃ *╭─ 乂 K A T E G O R I*',
        `┃ └ ◦ 🗂️ Kategori : ${categoryInfo || '-'}`,
        `┃ └ ◦ 🛒 Katalog — ketik ${prefix}katalog`,
        `┃ └ ◦ ⭐ Favorit — ketik ${prefix}favorit`,
        `┃ └ ◦ 💳 Top Up — ketik ${prefix}topup`,
        `┃ └ ◦ 📜 Riwayat — ketik ${prefix}riwayat`,
        '┃'
        ]),
    '┃ *╭─ 乂 M E N U  F I T U R*',
    ...menuNames(false),
    ...(owner ? ['┃ *╭─ 乂 K H U S U S  O W N E R*', ...menuNames(true)] : []),
    '┃',
    footerText()
  ];

  return lines.join('\n');
}
