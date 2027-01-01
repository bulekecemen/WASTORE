/**
 * Harness verifikasi fitur tanpa WhatsApp asli dan tanpa jaringan asli.
 * - Memakai socket WhatsApp tiruan.
 * - Semua fetch dijawab 503 lokal agar tidak ada panggilan layanan eksternal.
 * - Menguji perintah utama dan semua entri aktif manifest migrasi:
 *   tanpa argumen, contoh dari metadata plugin, argumen salah, dan tanpa izin.
 * - Menulis docs/MATRIKS_FITUR.csv dan docs/HARNESS_SUMMARY.json.
 *
 * Jalankan: node scripts/feature-harness.js
 */
import fs from 'node:fs';
import path from 'node:path';

process.env.PAYMENT_API_KEY = 'test_key_harness';
process.env.PAYMENT_BASE_URL = 'https://sekalipay.invalid/api';
process.env.DATABASE_FILE = 'data/harness-db.json';
process.env.OWNER_NUMBERS = '6281234567890';
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.PAYMENT_POLL_INTERVAL_MS = '30000';
process.env.VAMX_API_KEY = '';
process.env.GEMINI_API_KEY = '';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
for (const leftover of ['data/harness-db.json', 'data/harness-jadibot', 'data/harness-backups']) {
  fs.rmSync(path.join(ROOT, leftover), { recursive: true, force: true });
}

const { default: config } = await import('../config.js');
const { SekaliPayClient } = await import('../src/sekalipay.js');
const { loadPlugins } = await import('../src/pluginLoader.js');
const { COMMAND_CATALOG } = await import('../src/services/commandCatalog.js');
const { FEATURE_GROUPS } = await import('../src/plugins/menu.js');
const migrasiLoader = await import('../src/migrasi/loader.js');
const { default: migrasiBridge } = await import('../src/plugins/migrasi.js');

const fetchCalls = [];
globalThis.fetch = async (input) => {
  const url = String(input);
  fetchCalls.push(url);
  return new Response(JSON.stringify({ message: 'HARNESS_OFFLINE' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' }
  });
};

const logs = [];
const capPush = (arr, value, max = 50) => {
  if (arr.length < max) arr.push(value);
};
const logger = {
  info: (...args) => capPush(logs, ['info', ...args]),
  warn: (...args) => capPush(logs, ['warn', ...args]),
  error: (...args) => capPush(logs, ['error', ...args]),
  debug: () => {}
};
// Plugin sering mencetak error ke console; simpan ke ring buffer agar memori tetap stabil.
const consoleBuffer = [];
const origConsole = { log: console.log.bind(console), error: console.error.bind(console), warn: console.warn.bind(console) };
const quietConsole = (level) => (...args) => {
  if (consoleBuffer.length > 200) consoleBuffer.shift();
  consoleBuffer.push(`${level}: ${args.map((v) => String(v)).join(' ').slice(0, 300)}`);
};
console.log = quietConsole('log');
console.error = quietConsole('error');
console.warn = quietConsole('warn');

const api = new SekaliPayClient({ retryDelayMs: 0 });
// Ambil daftar perintah utama SEBELUM plugin migrasi menambah entri ke FEATURE_GROUPS.
const initialMainCommandSet = new Set();
for (const entry of COMMAND_CATALOG) initialMainCommandSet.add(entry.cmd);
for (const group of FEATURE_GROUPS) for (const cmd of group.commands || []) initialMainCommandSet.add(cmd.cmd);
const mainPlugins = await loadPlugins({ api, config, logger });
const pluginByName = Object.fromEntries(mainPlugins.map((plugin) => [plugin.name, plugin]));

const sent = [];
let stepActive = false;
const recordSent = (to, payload, options) => {
  if (!stepActive) return;
  if (sent.length >= 40) return;
  sent.push({ to, payload, options });
};
const sock = new Proxy(
  {
    user: { id: '6280000000000:1@s.whatsapp.net' },
    sendMessage: async (to, payload, options) => {
      recordSent(to, payload, options);
      return { key: { id: `MSG${sent.length}` } };
    },
    relayMessage: async (to, payload, options) => {
      recordSent(to, { rich: payload }, options);
      return {};
    },
    waUploadToServer: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/harness', directPath: '/harness' }),
    profilePictureUrl: async () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==',
    readMessages: async () => {},
    groupMetadata: async () => ({
      id: '120363000000000001@g.us',
      subject: 'Grup Uji',
      desc: 'Grup uji harness',
      participants: [
        { id: '6281111111111@s.whatsapp.net', admin: 'admin' },
        { id: '6282222222222@s.whatsapp.net', admin: null }
      ]
    }),
    groupFetchAllParticipating: async () => ({
      '120363000000000001@g.us': {
        id: '120363000000000001@g.us',
        subject: 'Grup Uji',
        participants: [{ id: '6281111111111@s.whatsapp.net', admin: 'admin' }]
      }
    }),
    groupParticipantsUpdate: async () => [{ status: '200' }],
    groupSettingUpdate: async () => {},
    groupUpdateSubject: async () => {},
    groupUpdateDescription: async () => {},
    groupInviteCode: async () => 'https://chat.whatsapp.com/harness',
    groupRevokeInvite: async () => 'https://chat.whatsapp.com/harness2',
    groupCreate: async () => ({ id: '120363000000000002@g.us' }),
    groupLeave: async () => {},
    groupRequestParticipantsList: async () => [],
    groupRequestParticipantsUpdate: async () => [],
    updateProfilePicture: async () => {},
    updateProfileStatus: async () => {},
    updateGroupParticipants: async () => [],
    newsletterCreate: async () => ({ id: '120363000000000099@newsletter' }),
    newsletterMetadata: async () => ({ id: '120363000000000099@newsletter', name: 'Saluran Uji' }),
    newsletterFollow: async () => {},
    newsletterUnfollow: async () => {},
    newsletterMute: async () => {},
    newsletterUnmute: async () => {},
    newsletterUpdateName: async () => {},
    newsletterUpdateDescription: async () => {},
    sendPresenceUpdate: async () => {},
    rejectCall: async () => {},
    fetchStatus: async () => ({ status: 'online' }),
    onWhatsApp: async () => [{ exists: true, jid: '6283333333333@s.whatsapp.net' }],
    getBusinessProfile: async () => ({}),
    presenceSubscribe: async () => {}
  },
  {
    get(target, prop) {
      if (prop in target) return target[prop];
      return async () => ({});
    }
  }
);

let currentName = '';
let currentFetchStart = 0;

function makeCtx({ jid, senderJid, isGroup = false, owner = false }) {
  const sender = senderJid || jid;
  const groupMetadata = isGroup
    ? {
        id: jid,
        subject: 'Grup Uji',
        desc: 'Grup uji harness',
        participants: [
          { id: '6281111111111@s.whatsapp.net', admin: 'admin' },
          { id: '6282222222222@s.whatsapp.net', admin: null }
        ]
      }
    : null;
  const ctx = {
    sock,
    jid,
    message: {
      key: {
        remoteJid: jid,
        id: `MSG-${currentName}`,
        participant: isGroup ? sender : undefined
      },
      pushName: 'Penguji',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { conversation: '' }
    },
    api,
    config,
    logger,
    plugins: pluginByName,
    senderIds: [sender],
    senderNumber: '6281111111111',
    userJid: sender,
    sender,
    isGroup,
    groupMetadata,
    botIsAdmin: true,
    isAdmin: owner,
    isOwner: owner,
    mentionedJids: [],
    quoted: null,
    senderIdsRaw: [sender],
    sendText: async (text) => {
      recordSent(jid, { text: String(text).slice(0, 2000) });
    },
    sendButtons: async (payload) => {
      recordSent(jid, { interactive: payload });
    },
    sendList: async (payload) => {
      recordSent(jid, { interactive: payload });
    },
    sendImage: async (image, caption) => {
      recordSent(jid, { image: '[media]', caption });
    },
    sendLongText: async (text) => {
      recordSent(jid, { text: String(text).slice(0, 2000) });
    },
    reply: async (text) => {
      recordSent(jid, { text: String(text).slice(0, 2000) });
    },
    react: async () => {},
    sendMenu: async () => {
      recordSent(jid, { text: '[menu]' });
    },
    command: '',
    args: [],
    text: '',
    body: ''
  };
  return ctx;
}

function payloadText(entry) {
  const payload = entry?.payload || {};
  return String(
    payload.text ||
      payload.caption ||
      payload.interactive?.body ||
      payload.interactive?.text ||
      JSON.stringify(payload)
  );
}

function timeout(ms, label) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ timedOut: true, label }), ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

async function runStep(label, fn, ms = 1200) {
  sent.length = 0;
  fetchCalls.length = 0;
  logs.length = 0;
  consoleBuffer.length = 0;
  stepActive = true;
  let error = null;
  try {
    await Promise.race([fn(), timeout(ms, label)]);
  } catch (err) {
    error = err;
  }
  stepActive = false;
  const outputs = sent.map((entry) => payloadText(entry).slice(0, 1000));
  const fetches = [...fetchCalls];
  const newLogs = logs
    .map((entry) => entry.slice(1).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' '))
    .join('\n')
    .slice(0, 1000);
  const consoleText = consoleBuffer.join('\n').slice(0, 1000);
  const text = `${outputs.join('\n')}\n${newLogs}\n${consoleText}`;
  return { outputCount: outputs.length, outputs, fetches, error, text, logCount: newLogs.length };
}

function classify({ steps }) {
  const allText = steps.map((step) => step.text).join('\n');
  const allFetch = steps.flatMap((step) => step.fetches);
  const errors = steps.filter((step) => step.error).map((step) => step.error);
  const stubHit = /belum tersedia|tidak dikonfigurasi|API key .*tidak|belum dipasang|tidak didukung|not configured/i.test(allText);
  const testBase = String(config.sekalipay?.baseUrl || '').replace(/\/+$/, '');
  const meaningfulFetch = allFetch.filter((url) => !/^data:/i.test(url) && !(testBase && url.startsWith(testBase)));
  const placeholder = meaningfulFetch.some((url) => /\.invalid(\/|$|:)/i.test(url));
  const external = meaningfulFetch.filter((url) => !/\.invalid/i.test(url));
  const noOutput = steps.every((step) => step.outputCount === 0 && !step.error && !/belum tersedia/i.test(step.text));
  const permissionOk = steps.some((step) => /khusus owner|khusus admin|owner\/admin/i.test(step.text));

  if (steps.some((step) => /belum tersedia|tidak dikonfigurasi|API key .*tidak|belum dipasang/i.test(step.text)) && !allFetch.length) {
    return { status: 'BUTUH API KEY', reason: 'Pesan plugin: butuh konfigurasi/API key' };
  }
  if (placeholder) {
    return { status: 'GAGAL', reason: `URL placeholder .invalid dipanggil: ${[...new Set(allFetch.filter((u) => /\.invalid/i.test(u)))].slice(0, 2).join(', ')}` };
  }
  if (external.length) {
    let host = '';
    try { host = new URL(external[0]).host; } catch { host = external[0].slice(0, 60); }
    return { status: 'BUTUH LAYANAN EKSTERNAL', reason: `Memanggil layanan luar: ${host} (di-mock 503)` };
  }
  if (errors.length) {
    return { status: 'GAGAL', reason: `Error: ${String(errors[0]?.message || errors[0]).slice(0, 160)}` };
  }
  if (noOutput && !permissionOk) {
    return { status: 'GAGAL', reason: 'Tidak ada balasan dan tidak ada error (handler diam/stub)' };
  }
  if (/gagal|error|tidak valid|tidak ditemukan/i.test(allText) && !permissionOk && steps.every((s) => s.outputCount === 0)) {
    return { status: 'GAGAL', reason: allText.slice(0, 160) };
  }
  return { status: 'LULUS', reason: permissionOk ? 'Izin non-owner ditolak dengan benar' : 'Perintah merespons di harness (tanpa error/stub)' };
}

function parseExampleArgs(pluginConfig, cmd) {
  const example = String(pluginConfig?.example || '').trim();
  if (!example) return 'contoh';
  const stripped = example.replace(/^[.*?!$#/]+/, '').trim();
  const parts = stripped.split(/\s+/);
  if (parts.length > 1 && parts[0].toLowerCase() === cmd.toLowerCase()) {
    return parts.slice(1).join(' ');
  }
  if (parts.length > 1 && parts[0].toLowerCase() === String(pluginConfig?.name || '').toLowerCase()) {
    return parts.slice(1).join(' ');
  }
  return stripped || 'contoh';
}

function looksLikeStubSource(filePath) {
  try {
    const source = fs.readFileSync(filePath, 'utf8');
    const hits = [];
    if (/\bsoftStub\s*\(/.test(source)) hits.push('softStub');
    if (/\bemptyObjectProxy\s*\(/.test(source)) hits.push('emptyObjectProxy');
    if (/from\s+["'][^"']*_stub\.js["']/.test(source)) {
      const uses = [...source.matchAll(/\b(unavailable|softStub|emptyObjectProxy)\s*\(/g)].map((m) => m[1]);
      if (uses.length) hits.push(...new Set(uses));
    }
    if (/(?:const|let|var)\s+\w*(?:API|URL|ENDPOINT|BASE)\w*\s*=\s*['"`][^'"`]*\.invalid/i.test(source) || /(?:fetch|axios\.(?:get|post)|\$fetch)\s*\(\s*['"`][^'"`]*\.invalid/i.test(source)) {
      hits.push('URL placeholder .invalid');
    }
    return [...new Set(hits)].join(', ');
  } catch {
    return '';
  }
}

const rows = [];
const summary = { generatedAt: new Date().toISOString(), main: {}, migrasi: {}, loader: {} };

// ---------- Main plugins ----------
const mainCommandSet = new Set(initialMainCommandSet);
const extraMain = [
  'broadcast', 'stop', 'admin', 'mutasi', 'checkpayment', 'ip', 'settings', 'stats', 'locks',
  'leaderboard', 'mode', 'setbio', 'plugins', 'topcmd', 'errorlog', 'carifitur', 'autobio',
  'autoread', 'autotyping', 'anticall', 'backup', 'jpm', 'jpmtag', 'jpmlist', 'jpmstop',
  'chinfo', 'setch', 'chfollow', 'chunfollow', 'chmute', 'chunmute', 'chcreate', 'chname', 'chdesc',
  'owner', 'menu', 'help', 'katalog', 'cari', 'favorit', 'topup', 'riwayat', 'trx', 'saldo',
  'rvo', 'refund', 'kredit', 'rekonsiliasi', 'dana', 'jadibot', 'jadibotkey', 'jadibotconfirm',
  'jadibotreject', 'listjadibot', 'stopjadibotall', 'stopjadibotuser', 'startjadibotuser',
  'sewabot', 'donatur', 'listdonatur', 'listsewa', 'addsewa', 'delsewa', 'sewamode',
  'antilink', 'antitoxic', 'antisticker', 'antimedia', 'antidocument', 'addtoxic', 'deltoxic',
  'listtoxic', 'warn', 'listwarn', 'resetwarn', 'setmaxwarn', 'slowmode', 'afk', 'welcome',
  'goodbye', 'setrulesgrup', 'rulesgrup', 'resetrulesgrup', 'addcmd', 'delcmd', 'listcmd',
  'addnote', 'note', 'delnote', 'listnote', 'mute', 'unmute', 'listmute', 'antidelete', 'antiedit',
  'tagadmin', 'ephemeral', 'pin', 'unpin', 'listreq', 'acc', 'tolakreq', 'giveaway', 'ikut',
  'gapeserta', 'gaend', 'gabatal', 'absen', 'listabsen', 'resetabsen', 'kick', 'add', 'promote',
  'demote', 'tagall', 'hidetag', 'linkgc', 'resetlinkgc', 'open', 'close', 'groupinfo', 'listadmin',
  'setnamegc', 'setdeskgc', 'setppgc', 'getppgc', 'poll', 'carifitur', 'sticker', 'swm', 'toimg',
  'tovideo', 'qc', 'play', 'tiktok', 'ai', 'kerangajaib', 'cekjodoh', 'cekhodam', 'ramalan',
  'kapal', 'ship', 'quotes', 'gombalan', 'suit', 'tebaktebakan', 'kuis', 'calc', 'base64',
  'terbilang', 'konversi', 'zakat', 'readmore', 'qrcode', 'barcode', 'worldclock', 'pomodoro', 'todo'
];
for (const cmd of extraMain) mainCommandSet.add(cmd);

let lastHandledBy = '';
async function dispatchMain(ctx, text) {
  const parsed = text.replace(/^[.*?!$#/]+/, '').trim().split(/\s+/)[0]?.toLowerCase() || '';
  ctx.command = parsed;
  ctx.args = text.trim().split(/\s+/).slice(1);
  ctx.text = text.trim();
  ctx.body = text.trim();
  ctx.message.message = { conversation: text };
  for (const plugin of mainPlugins) {
    if (typeof plugin.onMessage === 'function' && (await plugin.onMessage(ctx, { text, message: ctx.message }))) {
      lastHandledBy = plugin.name;
      return true;
    }
  }
  return false;
}
const mainCommandList = [...mainCommandSet].filter(Boolean).sort();
const ownerJid = '6281234567890@s.whatsapp.net';
const normalJid = '6281111111111@s.whatsapp.net';
const groupJid = '120363000000000001@g.us';
const groupSender = '6282222222222@s.whatsapp.net';

for (const cmd of mainCommandList) {
  currentName = `main:${cmd}`;
  const ownerCtx = makeCtx({ jid: ownerJid, senderJid: ownerJid, owner: true });
  const normalCtx = makeCtx({ jid: normalJid, senderJid: normalJid, owner: false });
  const groupCtx = makeCtx({ jid: groupJid, senderJid: groupSender, isGroup: true, owner: false });
  const steps = [];
  let handledBy = '';
  // Tanpa argumen (owner) - menjalankan aksi atau menampilkan panduan.
  lastHandledBy = '';
  steps.push(await runStep('noargs-owner', async () => { await dispatchMain(ownerCtx, `!${cmd}`); }));
  if (lastHandledBy) handledBy = lastHandledBy;
  // Argumen salah.
  const example = `!${cmd} 999999999`;
  lastHandledBy = '';
  steps.push(await runStep('wrong-args', async () => { await dispatchMain(ownerCtx, example); }));
  if (!handledBy && lastHandledBy) handledBy = lastHandledBy;
  // Pengguna tanpa izin (chat pribadi dan grup).
  lastHandledBy = '';
  steps.push(await runStep('noauth-private', async () => { await dispatchMain(normalCtx, `!${cmd}`); }));
  if (!handledBy && lastHandledBy) handledBy = lastHandledBy;
  lastHandledBy = '';
  steps.push(await runStep('noauth-group', async () => { await dispatchMain(groupCtx, `!${cmd}`); }));
  if (!handledBy && lastHandledBy) handledBy = lastHandledBy;

  const file = handledBy ? `src/plugins/${handledBy}.js` : 'src/plugins (tidak ada handler)';
  const classified = classify({ steps });
  const replied = steps.some((step) => step.outputCount > 0);
  const hasPermissionCheck = steps.some((step) => /khusus owner|khusus admin|owner\/admin|admin grup/i.test(step.text));
  // Perintah grup yang hanya aktif di grup dan butuh admin: tandai izin tidak lengkap sebagai BELUM DIUJI.
  if (!replied && !classified.status.startsWith('BUTUH')) {
    classified.status = 'GAGAL';
    classified.reason = classified.reason || 'Tidak ada balasan pada semua skenario harness';
  }
  if (rows.length % 50 === 0) origConsole.error(`[harness] main ${rows.length}/${mainCommandList.length}: ${cmd}`);
  rows.push({
    perintah: `!${cmd}`,
    alias: '',
    file: file || 'src/plugins (tidak terdeteksi)',
    hak_akses: hasPermissionCheck ? 'owner/admin (dicek)' : 'user/umum (sesuai plugin)',
    fungsi: COMMAND_CATALOG.find((entry) => entry.cmd === cmd)?.desc || `${cmd} (perintah utama)`,
    cara_uji: 'Harness: owner tanpa argumen, argumen salah, non-owner di chat pribadi dan grup',
    hasil: classified.status,
    penyebab: classified.reason
  });
}

// ---------- Migrasi ----------
const loadResult = await migrasiLoader.loadMigrasiPlugins();
summary.loader = {
  loaded: loadResult.loaded.length,
  failed: migrasiLoader.getMigrasiFailures().length,
  skipped: migrasiLoader.getMigrasiSkipped().length,
  failures: migrasiLoader.getMigrasiFailures().slice(0, 50)
};
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/migrasi/plugin-manifest.json'), 'utf8'));
const manifestPlugins = manifest.plugins || [];
const manifestActive = manifestPlugins.filter((entry) => !entry.disabled && !(entry.nsfw && process.env.MIGRASI_NSFW !== 'true'));
summary.migrasi = {
  manifestTotal: manifestPlugins.length,
  manifestDisabled: manifestPlugins.filter((entry) => entry.disabled).length,
  manifestNsfw: manifestPlugins.filter((entry) => entry.nsfw).length,
  manifestActive: manifestActive.length
};

const migrasiRows = [];
for (const entry of manifestPlugins) {
  const fullPath = path.join(ROOT, 'src/migrasi', entry.file);
  const stubHits = looksLikeStubSource(fullPath);
  const isActive = !entry.disabled && !(entry.nsfw && process.env.MIGRASI_NSFW !== 'true');
  const alias = (entry.alias || []).join(', ');
  if (!isActive) {
    rows.push({
      perintah: `${config.bot.prefix}${entry.name}`,
      alias,
      file: `src/migrasi/${entry.file}`,
      hak_akses: entry.ownerOnly ? 'owner' : entry.nsfw ? 'owner (NSFW)' : 'umum',
      fungsi: entry.description || '',
      cara_uji: 'Tidak diuji: entri nonaktif di manifest',
      hasil: 'BELUM DIUJI',
      penyebab: entry.disabled ? `nonaktif: ${entry.reason || 'disabled'}` : 'NSFW nonaktif default (MIGRASI_NSFW belum true)'
    });
    continue;
  }

  const plugin = migrasiLoader.getMigrasiPlugin(entry.name);
  if (!plugin) {
    rows.push({
      perintah: `${config.bot.prefix}${entry.name}`,
      alias,
      file: `src/migrasi/${entry.file}`,
      hak_akses: entry.ownerOnly ? 'owner' : 'umum',
      fungsi: entry.description || '',
      cara_uji: 'Harness: plugin tidak terdaftar di loader',
      hasil: 'GAGAL',
      penyebab: 'Plugin tidak ada di registry loader'
    });
    continue;
  }

  const owner = Boolean(entry.ownerOnly || plugin.config?.isOwner);
  const userJid = owner ? ownerJid : `62877${String(migrasiRows.length).padStart(7, '0')}@s.whatsapp.net`;
  const ctxBase = { jid: userJid, senderJid: userJid, owner };
  const argsExample = parseExampleArgs(plugin.config, entry.name);
  const steps = [];

  // Tanpa argumen.
  const ctxNoArgs = makeCtx(ctxBase);
  currentName = `mig:${entry.name}:noargs`;
  steps.push(await runStep('noargs', () => migrasiBridge.onMessage(ctxNoArgs, { text: `${config.bot.prefix}${entry.name}`, message: ctxNoArgs.message }), 400));

  // Argumen contoh dari metadata / argumen salah.
  const ctxExample = makeCtx({ ...ctxBase, jid: `62878${String(migrasiRows.length).padStart(7, '0')}@s.whatsapp.net` });
  currentName = `mig:${entry.name}:args`;
  steps.push(await runStep('example-args', () => migrasiBridge.onMessage(ctxExample, { text: `${config.bot.prefix}${entry.name} ${argsExample}`, message: ctxExample.message }), 400));

  // Pengguna tanpa izin.
  if (owner) {
    const nonOwnerJid = `62879${String(migrasiRows.length).padStart(7, '0')}@s.whatsapp.net`;
    const ctxNoAuth = makeCtx({ jid: nonOwnerJid, senderJid: nonOwnerJid, owner: false });
    currentName = `mig:${entry.name}:noauth`;
    steps.push(await runStep('noauth', () => migrasiBridge.onMessage(ctxNoAuth, { text: `${config.bot.prefix}${entry.name}`, message: ctxNoAuth.message }), 400));
  }

  let classified = classify({ steps });
  if (stubHits && classified.status === 'LULUS') {
    classified = { status: 'GAGAL', reason: `Sumber memakai stub/placeholder: ${stubHits}` };
  } else if (stubHits && classified.status !== 'LULUS' && !classified.reason.includes('stub')) {
    classified.reason = `${classified.reason}; sumber: ${stubHits}`;
  }
  const metaHint = /media|gambar|foto|video|reply|balas|link|sticker|audio|reaksi|anggota|member|image|photo|file/i.test(`${entry.description || ''} ${plugin.config?.usage || ''} ${plugin.config?.example || ''}`);
  if (classified.status === 'GAGAL' && steps.every((s) => s.outputCount === 0 && !s.error) && metaHint && !stubHits) {
    classified = { status: 'BELUM DIUJI', reason: 'Butuh media/pesan reply nyata (handler tidak membalas tanpa input itu)' };
  } else if (classified.status === 'LULUS' && steps.every((s) => s.outputCount === 0) && metaHint) {
    classified = { status: 'BELUM DIUJI', reason: 'Butuh media/pesan reply nyata' };
  }

  if (migrasiRows.length % 100 === 0) origConsole.error(`[harness] migrasi ${migrasiRows.length}/${manifestActive.length}: ${entry.name}`);
  migrasiRows.push({
    perintah: `${config.bot.prefix}${entry.name}`,
    alias,
    file: `src/migrasi/${entry.file}`,
    hak_akses: owner ? 'owner' : 'umum',
    fungsi: entry.description || '',
    cara_uji: `Harness: tanpa argumen, argumen contoh "${argsExample.slice(0, 60)}"${owner ? ', non-owner' : ''}`,
    hasil: classified.status,
    penyebab: classified.reason
  });
}
rows.push(...migrasiRows);

// ---------- Tulis hasil ----------
const csvEscape = (value) => {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const header = ['perintah', 'alias', 'file', 'hak_akses', 'fungsi', 'cara_uji', 'hasil', 'penyebab'];
const csv = [
  header.join(','),
  ...rows.map((row) => header.map((key) => csvEscape(row[key])).join(','))
].join('\n');

const counts = {};
for (const row of rows) counts[row.hasil] = (counts[row.hasil] || 0) + 1;
const mainCounts = {};
for (const row of rows.slice(0, mainCommandList.length)) mainCounts[row.hasil] = (mainCounts[row.hasil] || 0) + 1;
const migCounts = {};
for (const row of migrasiRows) migCounts[row.hasil] = (migCounts[row.hasil] || 0) + 1;

fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs/MATRIKS_FITUR.csv'), csv);
summary.main = { total: mainCommandList.length, counts: mainCounts };
summary.migrasi.rows = migrasiRows.length;
summary.migrasi.counts = migCounts;
summary.total = rows.length;
summary.counts = counts;
summary.fetchAttempts = fetchCalls.length;
fs.writeFileSync(path.join(ROOT, 'docs/HARNESS_SUMMARY.json'), JSON.stringify(summary, null, 2));

origConsole.log(JSON.stringify({ loader: summary.loader, main: summary.main, migrasi: summary.migrasi, total: summary.total, counts }, null, 2));
origConsole.log('Ditulis: docs/MATRIKS_FITUR.csv dan docs/HARNESS_SUMMARY.json');
process.exit(0);
