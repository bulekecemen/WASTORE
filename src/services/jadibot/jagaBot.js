/** Tugas berkala semua jadibot: pengingat sholat, masa sewa grup, dan bio otomatis. */
import { waktuSholat, jamKota } from '../waktuSholat.js';
import { botMessage, readRules, saveRules } from './aturanBot.js';
import { brandFor } from './merekBot.js';
import db from '../../db.js';
import { runReminders } from '../pengingat.js';
import { MAIN_BOT, botScope, runInScope } from '../scope.js';

const TICK_MS = 30_000;
const WARN_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const BIO_EVERY_MS = 30 * 60_000;
const sent = new Map(); // kunci pengingat -> waktu kirim
const bioAt = new Map();
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function prayers(inst, record, rules, now) {
  const { aktif, kota, grup } = rules.sholat;
  if (!aktif || !grup.length) return;
  for (const { nama, at } of waktuSholat(kota, now)) {
    for (const [pesan, due] of [['tarhim', at - WARN_MS], ['sholat', at]]) {
      const key = `${inst.key}|${nama}|${pesan}|${at}`;
      if (now < due || now - due > 3 * TICK_MS || sent.has(key)) continue;
      sent.set(key, now);
      const text = botMessage(rules, pesan, { prayer: nama, city: kota, time: jamKota(kota, at), botname: brandFor(record).botName });
      for (const jid of grup) {
        await inst.socket.sendMessage(jid, { text }).catch(() => null);
        await pause(1200);
      }
    }
  }
}

async function rentals(inst, rules, now) {
  const entries = Object.entries(rules.sewa);
  if (!entries.length) return;
  const keep = (jid, item) => {
    const sewa = { ...readRules(inst.key).sewa };
    if (item) sewa[jid] = item;
    else delete sewa[jid];
    saveRules(inst.key, { sewa });
  };
  for (const [jid, item] of entries) {
    const left = item.sampai - now;
    if (left > DAY_MS || (left > 0 && item.diingatkan)) continue;
    if (left > 0) {
      keep(jid, { ...item, diingatkan: true });
      await inst.socket.sendMessage(jid, { text: '⏰ Masa sewa bot di grup ini berakhir kurang dari 24 jam lagi. Hubungi pemilik bot untuk memperpanjang.' }).catch(() => null);
      continue;
    }
    await inst.socket.sendMessage(jid, { text: 'Masa sewa bot di grup ini sudah habis. Terima kasih sudah memakai bot ini.' }).catch(() => null);
    try {
      await inst.socket.groupLeave(jid);
      keep(jid, null);
    } catch {
      // Dicoba lagi besok, bukan setiap 30 detik.
      keep(jid, { ...item, sampai: now + DAY_MS, diingatkan: true });
    }
  }
}

async function bio(inst, record, rules, now) {
  if (!rules.autoBio || now - (bioAt.get(inst.key) || 0) < BIO_EVERY_MS) return;
  bioAt.set(inst.key, now);
  const time = new Date(now).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
  await inst.socket.updateProfileStatus?.(`${brandFor(record).botName} aktif, diperbarui ${time} WIB`).catch(() => null);
}

export async function runBotCare(manager, now = Date.now(), mainSock = null) {
  for (const [key, at] of sent) if (now - at > DAY_MS) sent.delete(key);
  // Sewa dan bio bot utama sudah diurus plugin rental dan index.js.
  if (mainSock) await prayers({ key: MAIN_BOT, socket: mainSock }, null, readRules(MAIN_BOT), now).catch(() => null);
  await Promise.all([...manager.sockets.values()].filter((inst) => inst.ready).map(async (inst) => {
    const record = db.getJbInstance(inst.key);
    if (!record || Number(record.expiresAt || 0) <= now) return;
    const rules = readRules(inst.key);
    // Satu bot bermasalah tidak menghentikan bot lain.
    await runInScope(botScope(inst.key), () => runReminders(inst.socket, now)).catch(() => null);
    await prayers(inst, record, rules, now).catch(() => null);
    await rentals(inst, rules, now).catch(() => null);
    await bio(inst, record, rules, now).catch(() => null);
  }));
}

let timer = null;
export function startBotCare(manager, getSock = () => null) {
  clearInterval(timer);
  let busy = false;
  timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void runBotCare(manager, Date.now(), getSock()).catch(() => null).finally(() => { busy = false; });
  }, TICK_MS);
  timer.unref?.();
}
