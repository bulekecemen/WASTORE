import crypto from 'node:crypto';
import config from '../../config.js';
import db from '../db.js';
import { formatRupiah, truncate, userJidOf } from '../helpers.js';
import { qrisInfo, readQr } from '../services/dokumen.js';
import { isBotIdentity, parseGroupCommand, resolveMember, userPart } from '../services/groupStore.js';
import { memberKey } from '../services/groupSecurity.js';
import { downloadMedia, findMedia } from '../services/mediaSource.js';
import { bacaNominal, bagiRata, periksaQris, qrisBernominal } from '../services/patungan.js';
import { MAX_PER_USER, addReminder, countReminders, listReminders, removeReminders, runReminders, setUserZone, userZone } from '../services/pengingat.js';
import { renderQrPng } from '../services/qrImage.js';
import { ZONA, bacaWaktu, formatWaktu, namaZona } from '../services/waktuIndonesia.js';
import { fetchAvatar } from '../services/welcomeCard.js';
import { HARI, julukan, monthOf, readWrapped, recordWrapped, renderGroupWrapped, renderPersonalWrapped } from '../services/wrappedGrup.js';

/** Patungan, acara, pengingat, dan Wrapped. Nama berkasnya sengaja di urutan awal supaya semua pesan grup ikut terhitung. */

const ALIASES = { splitbill: 'patungan', pengingat: 'ingatkan', remind: 'ingatkan' };
const DAY = 86_400_000;
const MAX_AHEAD = 366 * DAY;
const BILL_LIFE = 30 * DAY;
const BILLS_MAX = 10;
const REMIND_GAP = 30 * 60_000;
const QRIS_KEY = 'patungan.qris';
const TICK_MS = 20_000;
const tag = (jid) => `@${userPart(jid)}`;
const meOf = (ctx) => ctx.senderMember?.mentionJid || ctx.sender || userJidOf(ctx);
const say = (ctx, text, mentions = []) => ctx.sock.sendMessage(ctx.jid, { text, ...(mentions.length ? { mentions } : {}) }, { quoted: ctx.message });
const MARK = ['⬜', '🟡', '✅'];

// ---------- Patungan ----------
const bills = (jid) => (db.getGroup(jid)?.patungan || []).filter((bill) => Date.now() - bill.at < BILL_LIFE);
const saveBills = (jid, list) => void db.setGroup(jid, { patungan: list.slice(-BILLS_MAX) });
function keepBill(jid, bill) {
  const rest = bills(jid).filter((item) => item.id !== bill.id);
  saveBills(jid, bill.orang.every((person) => person.status === 2) ? rest : [...rest, bill]);
}
/** Anggota yang disebut atau dibalas, tanpa bot. */
const mentioned = (ctx) => [...new Map([...(ctx.mentionedJids || []), ctx.quoted?.sender].filter(Boolean)
  .filter((jid) => !isBotIdentity(ctx.sock, [jid]))
  .map((jid) => resolveMember(ctx.participants, [jid])?.mentionJid || jid).map((jid) => [memberKey(jid), jid])).values()];
const billText = (bill) => `*💸 Patungan ${bill.judul}*\nTotal ${formatRupiah(bill.total)}, tiap orang *${formatRupiah(bill.tiap)}*\nDibayar ke ${tag(bill.oleh)}\n\n${bill.orang.map((person) => `${MARK[person.status]} ${tag(person.jid)}${person.status === 1 ? ' (menunggu dicek)' : ''}`).join('\n')}`;
const billPeople = (bill) => [bill.oleh, ...bill.orang.map((person) => person.jid)];

async function saveQris(ctx, value, p) {
  const key = userPart(meOf(ctx));
  const all = { ...db.getSetting(QRIS_KEY) };
  if (/^qris\s+hapus$/i.test(value)) {
    delete all[key];
    db.setSetting(QRIS_KEY, all);
    return say(ctx, '✅ QRIS patunganmu dihapus.');
  }
  const source = findMedia(ctx, ['imageMessage']);
  if (!source) return say(ctx, `Kirim foto QRIS-mu dengan keterangan *${p}patungan qris*, atau balas fotonya.\n\nHapus lagi: *${p}patungan qris hapus*`);
  const text = await readQr(await downloadMedia(ctx, source, 10 * 1024 * 1024));
  const problem = text ? periksaQris(text) : 'QR tidak terbaca. Kirim foto yang lebih dekat, lurus, dan terang.';
  if (problem) return say(ctx, `❌ ${problem}`);
  db.setSetting(QRIS_KEY, { ...all, [key]: text });
  return say(ctx, `✅ QRIS *${qrisInfo(text).nama}* disimpan. Patungan yang kamu buat akan memakai QRIS ini dengan nominal yang sudah terisi.`);
}

async function createBill(ctx, value, p) {
  const [amountText, ...words] = value.split(/\s+/);
  const total = bacaNominal(amountText);
  if (!total) {
    return say(ctx, `*💸 Patungan*\n\n• Buat: *${p}patungan 150000 futsal @budi @ani*\n• Sudah transfer: *${p}patungan sudah*\n• Tandai lunas: *${p}patungan lunas @budi*\n• Lihat daftar: *${p}patungan cek*\n• Ingatkan yang belum: *${p}patungan tagih*\n• Batalkan: *${p}patungan batal*\n• Pasang QRIS-mu: *${p}patungan qris*\n\nKamu ikut dihitung. Tambahkan *tanpa aku* bila tidak ikut. Admin bisa menulis *semua* untuk seluruh anggota.`);
  }
  if (total < 1000 || total > 100_000_000) return say(ctx, '❌ Totalnya harus antara Rp 1.000 dan Rp 100.000.000.');
  const me = meOf(ctx);
  let title = words.filter((word) => !word.startsWith('@')).join(' ');
  const without = /\btanpa (?:aku|saya|gw|gue)\b/i.test(title);
  const everyone = /\bsemua\b/i.test(title);
  title = title.replace(/\btanpa (?:aku|saya|gw|gue)\b|\bsemua\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (everyone && !ctx.isAdmin) return say(ctx, '❌ Patungan untuk *semua* hanya bisa dibuat admin grup. Sebut saja orangnya dengan @.');
  const people = (everyone ? (ctx.participants || []).map((item) => resolveMember([item], [item.id])?.mentionJid || item.id).filter((jid) => !isBotIdentity(ctx.sock, [jid])) : mentioned(ctx))
    .filter((jid) => memberKey(jid) !== memberKey(me));
  if (!people.length) return say(ctx, `❌ Sebut siapa yang ikut patungan.\nContoh: *${p}patungan ${amountText} ${title || 'futsal'} @budi @ani*`);
  if (people.length > 100) return say(ctx, '❌ Paling banyak 100 orang.');
  const list = bills(ctx.jid);
  if (list.length >= BILLS_MAX) return say(ctx, `❌ Sudah ada ${BILLS_MAX} patungan berjalan di grup ini. Selesaikan atau batalkan dulu.`);
  const bill = { id: crypto.randomBytes(3).toString('hex'), oleh: me, judul: truncate(title || 'bareng', 60), total, tiap: bagiRata(total, people.length + (without ? 0 : 1)), orang: people.map((jid) => ({ jid, status: 0 })), at: Date.now(), ditagih: Date.now() };
  saveBills(ctx.jid, [...list, bill]);
  const qris = db.getSetting(QRIS_KEY)?.[userPart(me)];
  const note = without ? '' : `\n\nBagian ${tag(me)} sudah dihitung.`;
  const how = `\n\nSudah bayar? Ketik *${p}patungan sudah*`;
  const mentions = billPeople(bill);
  if (!qris) return say(ctx, `${billText(bill)}${note}${how}\n\n${tag(me)}, pasang QRIS-mu dengan *${p}patungan qris* supaya patungan berikutnya tinggal scan.`, mentions);
  return ctx.sock.sendMessage(ctx.jid, { image: renderQrPng(qrisBernominal(qris, bill.tiap), { width: 720 }), caption: `${billText(bill)}${note}\n\nScan QRIS ini, nominalnya sudah terisi. Pastikan penerimanya *${qrisInfo(qris).nama}*.${how}`, mentions }, { quoted: ctx.message });
}

async function patungan(ctx, { value, p }) {
  if (/^qris\b/i.test(value)) return saveQris(ctx, value, p);
  if (!ctx.isGroup) return say(ctx, `ℹ️ Patungan dibuat di grup. Di sini kamu bisa memasang QRIS: *${p}patungan qris*`);
  const action = value.split(/\s+/)[0].toLowerCase();
  const list = bills(ctx.jid);
  const me = memberKey(meOf(ctx));
  const mine = list.filter((bill) => memberKey(bill.oleh) === me);
  if (action === 'cek') return list.length ? say(ctx, list.map(billText).join('\n\n'), [...new Set(list.flatMap(billPeople))]) : say(ctx, 'ℹ️ Tidak ada patungan yang berjalan.');
  if (action === 'sudah') {
    const bill = list.findLast((item) => item.orang.some((person) => memberKey(person.jid) === me && person.status === 0));
    if (!bill) return say(ctx, 'ℹ️ Kamu tidak punya patungan yang belum dibayar di grup ini.');
    bill.orang.find((person) => memberKey(person.jid) === me).status = 1;
    keepBill(ctx.jid, bill);
    return say(ctx, `🟡 ${tag(meOf(ctx))} bilang sudah bayar *${formatRupiah(bill.tiap)}* untuk ${bill.judul}.\n\n${tag(bill.oleh)}, kalau uangnya sudah masuk, ketik *${p}patungan lunas ${tag(meOf(ctx))}*`, [meOf(ctx), bill.oleh]);
  }
  if (!['lunas', 'tagih', 'batal'].includes(action)) return createBill(ctx, value, p);
  if (!mine.length) return say(ctx, 'ℹ️ Hanya pembuat patungan yang bisa melakukan itu, dan kamu tidak punya patungan yang berjalan.');
  if (action === 'batal') {
    const bill = mine.at(-1);
    saveBills(ctx.jid, list.filter((item) => item.id !== bill.id));
    return say(ctx, `✅ Patungan *${bill.judul}* dibatalkan.`);
  }
  if (action === 'tagih') {
    const bill = mine.findLast((item) => item.orang.some((person) => person.status === 0));
    if (!bill) return say(ctx, 'ℹ️ Semua orang sudah membayar atau menunggu kamu cek.');
    const wait = Math.ceil((bill.ditagih + REMIND_GAP - Date.now()) / 60_000);
    if (wait > 0) return say(ctx, `ℹ️ Baru saja ditagih. Coba lagi ${wait} menit lagi.`);
    bill.ditagih = Date.now();
    keepBill(ctx.jid, bill);
    const late = bill.orang.filter((person) => person.status === 0).map((person) => person.jid);
    return say(ctx, `⏰ Patungan *${bill.judul}* belum lunas.\n\n${late.map(tag).join(' ')}, bagianmu *${formatRupiah(bill.tiap)}* ke ${tag(bill.oleh)}.`, [...late, bill.oleh]);
  }
  // Tanpa menyebut orang, yang ditandai lunas hanya yang sudah bilang membayar.
  const wanted = mentioned(ctx).map(memberKey);
  const hit = (person) => person.status < 2 && (wanted.length ? wanted.includes(memberKey(person.jid)) : person.status === 1);
  const bill = mine.findLast((item) => item.orang.some(hit));
  if (!bill) return say(ctx, `ℹ️ Tidak ada yang cocok. Contoh: *${p}patungan lunas @budi*`);
  for (const person of bill.orang) if (hit(person)) person.status = 2;
  keepBill(ctx.jid, bill);
  return say(ctx, `${billText(bill)}${bill.orang.every((person) => person.status === 2) ? '\n\n🎉 Semua lunas. Patungan selesai.' : ''}`, billPeople(bill));
}

// ---------- Pengingat ----------
async function ingatkan(ctx, { value, p }) {
  const me = meOf(ctx);
  const zone = userZone(me);
  const list = listReminders(ctx.jid, me);
  const [first = '', second = ''] = value.toLowerCase().split(/\s+/);
  if (first === 'zona') {
    if (!Object.hasOwn(ZONA, second)) return say(ctx, `Zona waktumu: *${namaZona(zone)}*\nGanti: *${p}ingatkan zona wib*, *wita*, atau *wit*`);
    setUserZone(me, ZONA[second]);
    return say(ctx, `✅ Zona waktumu sekarang *${second.toUpperCase()}*.`);
  }
  if (first === 'list' && !second) return say(ctx, list.length ? `*⏰ Pengingatmu di chat ini*\n\n${list.map((item, i) => `${i + 1}. ${truncate(item.teks, 80)}\n    ${item.ulang ? `${item.ulang === 'harian' ? 'Setiap hari' : 'Setiap minggu'}, berikutnya ` : ''}${formatWaktu(item.at, item.zona)}`).join('\n')}\n\nHapus: *${p}ingatkan hapus 1*` : 'ℹ️ Kamu belum punya pengingat di chat ini.');
  if (first === 'hapus' && /^\d*$/.test(second)) {
    const item = list[Number(second) - 1];
    if (!item) return say(ctx, `Tulis nomornya. Lihat daftarnya dengan *${p}ingatkan list*.`);
    removeReminders((entry) => entry.id === item.id);
    return say(ctx, `✅ Pengingat *${truncate(item.teks, 80)}* dihapus.`);
  }
  const quoted = ctx.quoted?.message || {};
  const result = bacaWaktu(value.replace(/^(?:aku|saya|gw|gue)\s+/i, ''), { zona: zone });
  if (!result) return say(ctx, `*⏰ Pengingat*\n\nTulis waktunya dengan bahasa biasa:\n• *${p}ingatkan besok jam 7 bayar listrik*\n• *${p}ingatkan 10 menit lagi angkat jemuran*\n• *${p}ingatkan sabtu jam 8 malam futsal*\n• *${p}ingatkan setiap hari jam 6 minum obat*\n\nLihat: *${p}ingatkan list*\nZona waktumu: *${namaZona(zone)}*, ganti dengan *${p}ingatkan zona wit*`);
  if (result.salah) return say(ctx, `❌ ${result.salah}`);
  const teks = truncate(result.sisa || quoted.conversation || quoted.extendedTextMessage?.text || '', 500);
  if (!teks) return say(ctx, `❌ Mau diingatkan soal apa? Contoh: *${p}ingatkan ${value} bayar listrik*`);
  if (result.at - Date.now() > MAX_AHEAD) return say(ctx, '❌ Paling jauh satu tahun dari sekarang.');
  if (countReminders(me) >= MAX_PER_USER) return say(ctx, `❌ Paling banyak ${MAX_PER_USER} pengingat. Hapus yang lama dulu.`);
  addReminder({ jid: ctx.jid, oleh: me, teks, at: result.at, zona: result.zona, ulang: result.ulang });
  const repeat = { harian: 'Setiap hari, mulai ', mingguan: 'Setiap minggu, mulai ' }[result.ulang] || '';
  return say(ctx, `✅ Siap, nanti diingatkan.\n\n*${teks}*\n${repeat}${formatWaktu(result.at, result.zona)}${result.jamBawaan ? '\n\nJamnya tidak disebut, jadi saya pilihkan. Tulis misalnya *jam 7* untuk menentukan sendiri.' : ''}`);
}

// ---------- Acara ----------
const events = (jid) => (db.getGroup(jid)?.acara || []).filter((item) => item.at > Date.now() - DAY).sort((a, b) => a.at - b.at);

async function acara(ctx, { value, p }) {
  if (!ctx.isGroup) return say(ctx, 'ℹ️ Acara hanya bisa dibuat di grup.');
  const list = events(ctx.jid);
  const [action = '', number = ''] = value.toLowerCase().split(/\s+/);
  if (action === 'list' && !number) return say(ctx, list.length ? `*📅 Acara grup ini*\n\n${list.map((item, i) => `${i + 1}. *${item.nama}*\n    ${formatWaktu(item.at, item.zona)}${item.tempat ? `\n    ${item.tempat}` : ''}`).join('\n')}` : 'ℹ️ Belum ada acara.');
  if (!ctx.isAdmin) return say(ctx, `❌ Membuat dan membatalkan acara khusus admin grup. Lihat acara: *${p}acara list*`);
  if (action === 'batal' && /^\d*$/.test(number)) {
    const item = list[number ? Number(number) - 1 : list.length === 1 ? 0 : -1];
    if (!item) return say(ctx, `Tulis nomor acaranya. Lihat dengan *${p}acara list*, lalu *${p}acara batal 1*.`);
    await ctx.sock.sendMessage(ctx.jid, { eventEdit: { key: item.key, messageSecret: Buffer.from(item.rahasia, 'hex'), name: item.nama, description: item.ket || undefined, startDate: new Date(item.at), ...(item.tempat ? { location: { name: item.tempat } } : {}), isCancelled: true } });
    db.setGroup(ctx.jid, { acara: list.filter((entry) => entry.id !== item.id) });
    removeReminders((entry) => entry.acara === item.id);
    return say(ctx, `✅ Acara *${item.nama}* dibatalkan.`);
  }
  const parts = value.split('|').map((part) => part.trim());
  const time = bacaWaktu(parts[1] || parts[0], { zona: userZone(meOf(ctx)) });
  const [name, ...place] = parts.length > 1 ? [parts[0]] : (time?.sisa || '').split(/\s+di\s+/i);
  const nama = truncate(name || '', 100);
  if (!time || !nama) return !time || !time.salah ? say(ctx, `*📅 Buat acara*\n\n• *${p}acara Futsal sabtu jam 7 malam di GOR Sudirman*\n• *${p}acara Rapat | besok jam 10 | Kantor | Bawa laptop*\n\nAnggota bisa menjawab ikut atau tidak langsung di undangannya.\nLihat: *${p}acara list*\nBatalkan: *${p}acara batal 1*`) : say(ctx, `❌ ${time.salah}`);
  if (time.at - Date.now() > MAX_AHEAD) return say(ctx, '❌ Paling jauh satu tahun dari sekarang.');
  if (list.length >= 10) return say(ctx, '❌ Paling banyak 10 acara. Batalkan yang lama dulu.');
  const tempat = truncate(parts[2] || place.join(' di '), 200);
  const ket = truncate(parts.slice(3).join(' | '), 1000);
  const secret = crypto.randomBytes(32);
  const sent = await ctx.sock.sendMessage(ctx.jid, { event: { name: nama, description: ket || undefined, startDate: new Date(time.at), ...(tempat ? { location: { name: tempat } } : {}), messageSecret: secret } });
  const id = crypto.randomBytes(3).toString('hex');
  db.setGroup(ctx.jid, { acara: [...list, { id, nama, tempat, ket, at: time.at, zona: time.zona, key: sent?.key, rahasia: secret.toString('hex') }] });
  // Diingatkan satu jam sebelumnya, atau 10 menit sebelumnya bila acaranya sudah dekat.
  const left = time.at - Date.now();
  const before = left > 90 * 60_000 ? 60 : left > 20 * 60_000 ? 10 : 0;
  if (before) addReminder({ jid: ctx.jid, oleh: meOf(ctx), acara: id, at: time.at - before * 60_000, zona: time.zona, teks: `📅 *${nama}* dimulai ${before === 60 ? 'satu jam' : '10 menit'} lagi.${tempat ? `\nTempat: ${tempat}` : ''}` });
  return say(ctx, `✅ Acara dibuat untuk *${formatWaktu(time.at, time.zona)}*.${before ? ` Grup diingatkan ${before === 60 ? 'satu jam' : '10 menit'} sebelumnya.` : ''}${time.jamBawaan ? '\n\nJamnya tidak disebut, jadi saya pilihkan.' : ''}`);
}

// ---------- Wrapped ----------
async function wrapped(ctx, { value, p }) {
  if (!ctx.isGroup) return say(ctx, 'ℹ️ Wrapped hanya untuk grup.');
  const words = value.toLowerCase().split(/\s+/);
  const data = readWrapped(ctx.jid, words.includes('bulan') ? monthOf(Date.now()) : '');
  if (!data.total) return say(ctx, 'ℹ️ Belum ada obrolan yang tercatat. Coba lagi setelah grup ramai.');
  const grup = ctx.groupMetadata?.subject || 'Grup';
  const jidOf = new Map((ctx.participants || []).map((item) => resolveMember([item], [item.id])?.mentionJid).filter(Boolean).map((jid) => [memberKey(jid), jid]));
  const options = { grup, bot: config.bot.name };
  const send = async (render, caption, mentions) => {
    const image = await render().catch((error) => {
      ctx.logger?.warn?.({ error: error.message }, 'Kartu Wrapped gagal dibuat');
      return null;
    });
    return image ? ctx.sock.sendMessage(ctx.jid, { image, caption, mentions }, { quoted: ctx.message }) : say(ctx, caption, mentions);
  };
  const photo = (key) => (jidOf.has(key) ? fetchAvatar(ctx.sock, [jidOf.get(key)]) : null);
  const name = (person) => (jidOf.has(person.key) ? tag(jidOf.get(person.key)) : person.nama || 'Anggota lama');
  if (['aku', 'saya', 'gw', 'gue'].some((word) => words.includes(word))) {
    const index = data.people.findIndex((person) => person.key === memberKey(meOf(ctx)));
    if (index < 0) return say(ctx, 'ℹ️ Belum ada pesanmu yang tercatat di periode ini.');
    const person = { ...data.people[index], nama: data.people[index].nama || ctx.message?.pushName || '' };
    return send(async () => renderPersonalWrapped(data, person, index + 1, { ...options, foto: await photo(person.key) }),
      `*🎁 Wrapped ${tag(meOf(ctx))}*\n${data.periode}\n\nJulukan: *${julukan(person, index + 1, data.people.length)}*\nPeringkat ${index + 1} dari ${data.people.length}\n${person.pesan} pesan, ${person.stiker} stiker, ${person.foto} foto dan video, ${person.vn} voice note`, [meOf(ctx)]);
  }
  const kings = [['Raja stiker', data.rajaStiker], ['Raja foto', data.rajaFoto], ['Raja voice note', data.rajaVn]].filter(([, person]) => person);
  const top = data.people.slice(0, 3);
  const caption = [`*🎁 Wrapped ${truncate(grup, 60)}*`, data.periode, '', `Total *${data.total.toLocaleString('id-ID')}* pesan dari ${data.people.length} orang`,
    ...top.map((person, i) => `${['🥇', '🥈', '🥉'][i]} ${name(person)}: ${person.pesan.toLocaleString('id-ID')} pesan`), '',
    ...(data.jamRamai >= 0 ? [`Jam paling ramai: ${String(data.jamRamai).padStart(2, '0')}.00 WIB`] : []), ...(data.hariRamai >= 0 ? [`Hari paling ramai: ${HARI[data.hariRamai]}`] : []),
    ...kings.map(([label, person]) => `${label}: ${name(person)}`), ...(data.emoji.length ? [`Emoji andalan: ${data.emoji.join(' ')}`] : []), '', `Punyamu sendiri: *${p}wrapped aku*`].join('\n');
  const mentions = [...top, ...kings.map(([, person]) => person)].map((person) => jidOf.get(person.key)).filter(Boolean);
  return send(async () => renderGroupWrapped(data, { ...options, foto: await Promise.all(top.map((person) => photo(person.key))) }), caption, [...new Set(mentions)]);
}

const COMMANDS = { patungan, ingatkan, acara, wrapped };
let timer = null;

export default {
  name: 'acaraGrup',
  description: 'Patungan, acara, pengingat, dan Wrapped grup.',
  commands: Object.keys(COMMANDS),
  aliases: ALIASES,

  /** Hanya untuk bot utama. Pengingat jadibot dijalankan jagaBot.js. */
  init({ getSock } = {}) {
    clearInterval(timer);
    timer = setInterval(() => void runReminders(getSock?.()).catch(() => null), TICK_MS);
    timer.unref?.();
  },

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    if (ctx.isGroup && !parsed && !ctx.message?.key?.fromMe) recordWrapped(ctx.jid, memberKey(meOf(ctx)), ctx.message?.pushName, ctx.message?.message);
    const cmd = parsed && (ALIASES[parsed.cmd] || parsed.cmd);
    if (!cmd || !Object.hasOwn(COMMANDS, cmd)) return false;
    try {
      await COMMANDS[cmd](ctx, { value: parsed.rest.trim(), p: config.bot.prefix });
    } catch (error) {
      ctx.logger?.warn?.({ cmd, error: error.message }, 'Fitur acara grup gagal');
      await ctx.sendText(`❌ ${truncate(error.message, 200)}`);
    }
    return true;
  }
};
