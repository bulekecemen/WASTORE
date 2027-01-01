import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import config from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function loadPlugins(ctx, { pluginsDir = path.join(__dirname, 'plugins'), logger = ctx?.logger } = {}) {
  const files = (await fs.readdir(pluginsDir)).filter((file) => file.endsWith('.js'));
  const plugins = [];
  const failed = [];

  for (const file of files.sort()) {
    const moduleUrl = pathToFileURL(path.join(pluginsDir, file)).href;
    try {
      const module = await import(moduleUrl);
      const plugin = module.default;

      if (!plugin || !plugin.name) {
        failed.push({ file, reason: 'tidak ada export default dengan name' });
        logger?.warn?.({ file }, 'Plugin dilewati: tidak ada export default dengan name.');
        continue;
      }

      if (config.features[plugin.name] === false || plugin.enabled === false) {
        logger?.info?.({ plugin: plugin.name }, 'Plugin nonaktif.');
        continue;
      }

      if (typeof plugin.init === 'function') {
        await plugin.init(ctx);
      }

      plugins.push(plugin);
      logger?.info?.({ plugin: plugin.name }, 'Plugin aktif.');
    } catch (error) {
      // Satu plugin rusak tidak boleh menghentikan startup bot.
      failed.push({ file, reason: String(error?.message || error) });
      logger?.error?.({ file, error: String(error?.message || error) }, 'Plugin gagal dimuat dan dilewati.');
    }
  }

  plugins.failed = failed;
  return plugins;
}
