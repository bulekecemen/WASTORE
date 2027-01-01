import os from 'os';
import { execFileSync } from 'child_process';
import botConfig from '../../../../config.js';
import { renderStatusCard } from '../../../services/statusCard.js';

const pluginConfig = {
  name: "pinglive",
  alias: ["ping", "serverlive", "status"],
  category: "info",
  description: "Cek kecepatan, uptime, CPU, RAM, dan penyimpanan bot",
  usage: ".pinglive",
  example: ".pinglive",
  cooldown: 5,
  energi: 1,
  isEnabled: true,
};


function formatSize(bytes) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = bytes;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 2)} ${u[i]}`;
}

function getDisk() {
  try {
    const out = execFileSync('df', ['-kP', process.cwd()], { timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split('\n');
    const r = out.slice(1).map(l => l.trim().split(/\s+/))[0];
    const total = +r[1] * 1024, used = +r[2] * 1024;
    return {
      total,
      used,
      percent: +(used / total * 100).toFixed(1)
    };
  } catch {
    return null;
  }
}

function collect() {
  // Android membatasi info CPU: daftar core bisa kosong dan beban selalu 0.
  const cores = os.cpus().length;
  const load = os.loadavg()[0];
  const totalMem = os.totalmem();
  const disk = getDisk();
  return {
    cpu: cores && load ? Math.min(99.9, (load / cores) * 100).toFixed(1) : null,
    ram: (((totalMem - os.freemem()) / totalMem) * 100).toFixed(1),
    ramUsed: formatSize(totalMem - os.freemem()),
    ramTotal: formatSize(totalMem),
    diskUsed: disk ? formatSize(disk.used) : '',
    diskTotal: disk ? formatSize(disk.total) : '',
    disk: disk ? disk.percent : null,
    cores,
    rss: formatSize(process.memoryUsage().rss),
    osType: `${os.type()} ${os.release()}`,
    arch: os.arch(),
    botUpSec: Math.floor(process.uptime()),
    sysUpSec: Math.floor(os.uptime()),
  };
}

function formatUptime(seconds) {
  const parts = [[86400, 'hari'], [3600, 'jam'], [60, 'menit']];
  const out = [];
  let left = seconds;
  for (const [size, label] of parts) {
    const value = Math.floor(left / size);
    left %= size;
    if (value) out.push(`${value} ${label}`);
  }
  return out.slice(0, 2).join(' ') || `${left} detik`;
}

async function handler(m, { sock } = {}) {
  const start = process.hrtime.bigint();
  await m.react('📡');
  const speed = Number(process.hrtime.bigint() - start) / 1e6;
  const d = collect();
  try {
    const image = await renderStatusCard({
      botName: botConfig.bot.name,
      speed,
      botUptime: formatUptime(d.botUpSec),
      serverUptime: formatUptime(d.sysUpSec),
      usage: [
        { label: 'CPU', percent: d.cpu === null ? null : Number(d.cpu), detail: `${d.cores} core` },
        { label: 'RAM', percent: Number(d.ram), detail: `${d.ramUsed} dari ${d.ramTotal}` },
        { label: 'Penyimpanan', percent: d.disk, detail: `${d.diskUsed} dari ${d.diskTotal}` }
      ],
      system: `${d.osType.split(' ')[0]} ${d.arch}, Node.js ${process.version}, RAM bot ${d.rss}`
    });
    if (image) {
      await sock.sendMessage(m.chat, { image, caption: `📡 Respons *${speed.toFixed(0)} ms*` }, { quoted: m });
      return;
    }
  } catch (error) {
    console.error('[PING] kartu gagal, kirim teks:', error.message);
  }
  await m.reply(
    [
      '📡 *STATUS BOT*',
      '',
      `Respons: *${speed.toFixed(0)} ms*`,
      `Bot aktif: *${formatUptime(d.botUpSec)}*`,
      `Server aktif: *${formatUptime(d.sysUpSec)}*`,
      '',
      `CPU: *${d.cpu === null ? 'tidak terbaca' : `${d.cpu}% dari ${d.cores} core`}*`,
      `RAM: *${d.ram}%* (bot memakai ${d.rss})`,
      `Penyimpanan: *${d.disk === null ? 'tidak terbaca' : `${d.disk}%`}*`,
      `Sistem: ${d.osType} ${d.arch}`,
      `Node.js: ${process.version}`
    ].join('\n')
  );
}

export { pluginConfig as config, handler };