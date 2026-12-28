/**
 * Setelan bot yang bisa diubah owner saat runtime (akszyn).
 * Nilai disimpan di database agar bertahan setelah restart.
 */
import config from '../../config.js';
import db from '../db.js';

export const normalizeBotMode = (value = '') =>
  /^(self|pribadi|private)$/i.test(String(value || '').trim()) ? 'Pribadi' : 'Publik';

export function getBotMode() {
  return normalizeBotMode(db.getSetting('bot.mode') || config.bot.mode);
}

export function setBotMode(value) {
  const mode = normalizeBotMode(value);
  db.setSetting('bot.mode', mode);
  config.bot.mode = mode;
  return mode;
}

export const isSelfMode = () => getBotMode() === 'Pribadi';
