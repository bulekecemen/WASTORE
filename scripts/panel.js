/**
 * Penjalan bot untuk panel Pterodactyl/Pelican.
 * Memperbarui kode dari GitHub saat start dan berkala, menyalakan ulang bot bila berhenti,
 * dan kembali ke versi lama bila versi baru gagal dipasang.
 */
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const STOP_TIMEOUT_MS = 20_000;
const QUICK_CRASH_MS = 30_000;
const MAX_QUICK_CRASHES = 5;
const log = (text) => console.log(`[panel] ${text}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Variabel panel yang kosong tidak boleh menutupi isi .env. */
export function botEnv(env) {
  const result = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  if (result.SERVER_PORT && !result.PAYMENT_WEBHOOK_PORT) result.PAYMENT_WEBHOOK_PORT = result.SERVER_PORT;
  if (result.SERVER_PORT && !result.JADIBOT_WEB_PORT) result.JADIBOT_WEB_PORT = result.SERVER_PORT;
  return result;
}

const run = (command, args, { cwd, timeout = 120_000 }) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { cwd, timeout, maxBuffer: 20 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message).trim().split('\n').slice(-3).join(' | ').slice(0, 400)));
      else resolve(stdout.trim());
    });
  });

export function createUpdater({ root, branch = 'main', install, check }) {
  const git = (...args) => run('git', args, { cwd: root });
  const skipFile = path.join(root, '.git', 'panel-versi-gagal');
  const readSkip = () => (fs.existsSync(skipFile) ? fs.readFileSync(skipFile, 'utf8').trim() : '');

  /** Versi baru yang bisa dipasang, atau null. */
  async function findUpdate() {
    if (!fs.existsSync(path.join(root, '.git'))) return null;
    await git('fetch', '--quiet', 'origin', branch);
    const [current, next] = await Promise.all([git('rev-parse', 'HEAD'), git('rev-parse', 'FETCH_HEAD')]);
    if (current === next || readSkip() === next) return null;
    return { current, next };
  }

  async function applyUpdate({ current, next }) {
    // npm kadang menulis ulang lockfile; itu bukan perubahan dari pengguna.
    await git('checkout', '--', 'package-lock.json').catch(() => {});
    // Hanya maju lurus: file yang diubah pengguna tidak pernah ditimpa.
    try {
      await git('merge', '--ff-only', '--quiet', next);
    } catch (error) {
      log(`⚠️ Update dilewati karena ada file bot yang Anda ubah sendiri: ${error.message}`);
      return false;
    }
    const changed = (await git('diff', '--name-only', current, next)).split('\n');
    const needInstall = changed.some((file) => file === 'package.json' || file === 'package-lock.json');
    try {
      if (needInstall) await install();
      await check();
    } catch (error) {
      log(`❌ Versi baru bermasalah, kembali ke versi lama: ${error.message}`);
      await git('checkout', '--', 'package-lock.json').catch(() => {});
      await git('reset', '--keep', current);
      fs.writeFileSync(skipFile, next);
      if (needInstall) await install();
      return false;
    }
    log(`✅ Bot diperbarui: ${await git('log', '-1', '--format=%h %s')}`);
    return true;
  }

  return { findUpdate, applyUpdate };
}

async function main(root) {
  const env = botEnv(process.env);
  const autoUpdate = env.AUTO_UPDATE !== '0';
  const hours = Number(env.UPDATE_INTERVAL_HOURS ?? 6);
  const install = async () => {
    log('Memasang paket npm, tunggu sebentar...');
    await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: root, timeout: 900_000 });
  };
  const check = () => run(process.execPath, ['scripts/check.js'], { cwd: root, timeout: 300_000 });
  const updater = createUpdater({ root, branch: env.BRANCH || 'main', install, check });

  let child = null;
  let stopping = false;
  let updating = false;

  const stopBot = async () => {
    const target = child;
    if (!target) return;
    const closed = new Promise((resolve) => target.once('exit', resolve));
    target.kill('SIGINT');
    const timer = setTimeout(() => target.kill('SIGKILL'), STOP_TIMEOUT_MS);
    await closed;
    clearTimeout(timer);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      void stopBot().then(() => process.exit(0));
    });
  }

  if (autoUpdate) {
    try {
      const update = await updater.findUpdate();
      if (update) await updater.applyUpdate(update);
      else log('Bot sudah versi terbaru.');
    } catch (error) {
      log(`⚠️ Gagal memeriksa update, bot tetap dijalankan: ${error.message}`);
    }
  }
  if (!fs.existsSync(path.join(root, 'node_modules', 'baileys'))) await install();
  // Container baru tidak mungkin punya bot lain; kunci yang tersisa berasal dari server yang dimatikan paksa.
  fs.rmSync(path.join(path.dirname(path.resolve(root, env.DATABASE_FILE || 'data/db.json')), 'bot.lock'), { force: true });

  if (autoUpdate && hours > 0) {
    setInterval(async () => {
      if (updating || stopping) return;
      try {
        const update = await updater.findUpdate();
        if (!update || stopping) return;
        updating = true;
        log('Versi baru ditemukan, bot dihentikan sebentar untuk update.');
        await stopBot();
        await updater.applyUpdate(update);
      } catch (error) {
        log(`⚠️ Update gagal: ${error.message}`);
      } finally {
        updating = false;
      }
    }, Math.max(hours, 0.25) * 3_600_000);
  }

  let quickCrashes = 0;
  while (!stopping) {
    if (updating) {
      await sleep(500);
      continue;
    }
    const startedAt = Date.now();
    child = spawn(process.execPath, ['src/index.js'], { cwd: root, env, stdio: 'inherit' });
    const code = await new Promise((resolve) => {
      child.once('exit', resolve);
      child.once('error', () => resolve(1));
    });
    child = null;
    if (stopping || updating) continue;
    quickCrashes = Date.now() - startedAt < QUICK_CRASH_MS ? quickCrashes + 1 : 0;
    if (quickCrashes >= MAX_QUICK_CRASHES) {
      log('❌ Bot berulang kali berhenti saat baru menyala. Periksa pesan error di atas, lalu start lagi.');
      process.exit(1);
    }
    log(`Bot berhenti (kode ${code}), dinyalakan lagi dalam 5 detik.`);
    await sleep(5000);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
}
