/** Nama dan watermark bot jadibot. Selama trial, watermark bot utama tetap dipakai. */
import { baseConfig } from '../../../config.js';
import db, { flushDatabase } from '../../db.js';

export const NAME_MIN = 2;
export const NAME_MAX = 30;

/** Nama yang aman ditampilkan, atau '' bila tidak sah. */
export function cleanBotName(value) {
  const name = String(value ?? '')
    .normalize('NFC')
    // Karakter tak terlihat, pembalik arah teks, dan tanda format WhatsApp.
    .replace(/[\p{Cc}\p{Cs}\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, ' ')
    .replace(/[*_~`{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const length = [...name].length;
  return length >= NAME_MIN && length <= NAME_MAX && /[\p{L}\p{N}]/u.test(name) ? name : '';
}

/** Tetap benar setelah trial dihentikan lalu dinyalakan lagi (statusnya menjadi ACTIVE). */
export const isTrialRecord = (record) => record?.status === 'TRIAL' || record?.plan === 'trial';

export function brandFor(record) {
  const { bot, owner } = baseConfig;
  const custom = cleanBotName(record?.botName);
  const original = {
    botName: custom || bot.name,
    footer: bot.footer.replaceAll('{name}', bot.name),
    watermark: bot.name,
    watermarkAuthor: owner.name,
    menuImage: record?.menuImage || ''
  };
  if (isTrialRecord(record)) return original;
  const own = custom ? { ...original, footer: `© ${custom}`, watermark: custom, watermarkAuthor: custom } : original;
  return {
    ...own,
    footer: cleanBotName(record?.footerTeks) || own.footer,
    watermark: cleanBotName(record?.stickerPack) || own.watermark,
    watermarkAuthor: cleanBotName(record?.stickerAuthor) || own.watermarkAuthor
  };
}

/** Simpan nama; teks kosong mengembalikan nama bot utama. */
export function setBotName(record, value) {
  const wanted = String(value ?? '').trim();
  const name = wanted ? cleanBotName(wanted) : '';
  if (wanted && !name) return { ok: false, error: `Nama bot harus ${NAME_MIN} sampai ${NAME_MAX} karakter dan berisi huruf atau angka.` };
  const updated = db.setJbInstance(record.key, { botName: name });
  flushDatabase();
  return { ok: true, name: name || baseConfig.bot.name, trial: isTrialRecord(updated), record: updated };
}
