/**
 * Cek server pihak ketiga yang dipakai perintah bot: npm run cek-server
 * Hanya membuka halaman depan tiap server. Server yang hidup belum tentu
 * fiturnya jalan, tetapi server yang mati pasti membuat perintahnya gagal.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/migrasi');
const IGNORED = /(^|\.)(example\.com|contoh\.com|internal\.temp|w3\.org)$|\.(jpg|png|temp)$/i;
const PARALLEL = 10;
const TIMEOUT_MS = 15_000;

/** Map host -> Set nama perintah, termasuk host di scraper yang diimpor plugin. */
export function collectHosts() {
  const { plugins } = JSON.parse(fs.readFileSync(path.join(root, 'plugin-manifest.json'), 'utf8'));
  const hosts = new Map();
  for (const plugin of plugins) {
    if (plugin.disabled) continue;
    const queue = [path.join(root, plugin.file)];
    const seen = new Set(queue);
    for (const file of queue) {
      // Link contoh di config plugin bukan server yang dipakai.
      const source = fs.readFileSync(file, 'utf8').replace(/^\s*["']?(usage|example|description)["']?\s*:.*$/gm, '').replace(/^\s*(\*|\/\/).*$/gm, '');
      for (const [, host] of source.matchAll(/https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) {
        if (IGNORED.test(host)) continue;
        if (!hosts.has(host)) hosts.set(host, new Set());
        hosts.get(host).add(plugin.name);
      }
      for (const [, target] of source.matchAll(/(?:from|import\()\s*["'](\.{1,2}\/[^"']*scraper\/[^"']+|\.\/[^"']+)["']/g)) {
        const next = path.resolve(path.dirname(file), target);
        if (!seen.has(next) && next.startsWith(path.join(root, 'scraper')) && fs.existsSync(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
  }
  return hosts;
}

export async function checkHost(host, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`https://${host}/`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/147.0.0.0 Mobile Safari/537.36' }
    });
    await response.body?.cancel();
    return response.status >= 500 ? { state: 'rusak', info: `HTTP ${response.status}` } : { state: 'hidup', info: `HTTP ${response.status}` };
  } catch (error) {
    const code = error.cause?.code || error.name;
    const info = { ENOTFOUND: 'alamat tidak ada', ECONNREFUSED: 'koneksi ditolak', TimeoutError: 'tidak merespons' }[code] || code;
    return { state: code === 'EAI_AGAIN' ? 'gangguan internet' : 'mati', info };
  }
}

async function main() {
  const online = await checkHost('registry.npmjs.org');
  if (online.state !== 'hidup') {
    console.error(`Internet sepertinya bermasalah (${online.info}). Coba lagi nanti.`);
    process.exit(1);
  }
  const entries = [...collectHosts()];
  console.log(`Mengecek ${entries.length} server, tunggu sebentar...\n`);
  const problems = [];
  let index = 0;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (index < entries.length) {
        const [host, commands] = entries[index++];
        let result = await checkHost(host);
        if (result.state !== 'hidup') result = await checkHost(host); // pastikan bukan gangguan sesaat
        if (result.state !== 'hidup') problems.push({ host, commands, ...result });
      }
    })
  );
  problems.sort((a, b) => a.state.localeCompare(b.state) || a.host.localeCompare(b.host));
  for (const { host, commands, state, info } of problems) {
    console.log(`❌ ${host} (${state}: ${info})\n   Perintah: ${[...commands].join(', ')}`);
  }
  console.log(`\nSelesai: ${entries.length - problems.length} hidup, ${problems.length} bermasalah.`);
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
