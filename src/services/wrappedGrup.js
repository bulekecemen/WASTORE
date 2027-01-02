/**
 * Rangkuman grup ala "Wrapped". Yang dicatat hanya jumlahnya per bulan (pesan, stiker, foto, voice note, jam, hari, emoji),
 * bukan isi pesannya. Disimpan 13 bulan.
 */
import db from '../db.js';
import { cardText, fitText, loadCanvas } from './canvas.js';
import { getGroupSettings } from './groupStore.js';
import { drawAvatar } from './welcomeCard.js';

const KEEP_MONTHS = 13;
const MAX_PEOPLE = 1500;
const MAX_EMOJI = 60;
const WIB_MS = 7 * 3_600_000;
export const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const SLOT = { stickerMessage: 1, imageMessage: 2, videoMessage: 2, audioMessage: 3, conversation: 0, extendedTextMessage: 0, documentMessage: 0 };

const empty = () => ({ jam: Array(24).fill(0), hari: Array(7).fill(0), orang: {}, emoji: {} });
export const monthOf = (at) => new Date(at + WIB_MS).toISOString().slice(0, 7);
export const monthName = (key) => `${BULAN[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`;

/** Isi awal dari catatan aktivitas 30 hari, supaya grup lama tidak mulai dari nol. */
function seed(jid) {
  const data = {};
  for (const [date, people] of Object.entries(getGroupSettings(jid).activity || {})) {
    const month = (data[date.slice(0, 7)] ||= empty());
    for (const [key, count] of Object.entries(people)) {
      (month.orang[key] ||= [0, 0, 0, 0])[0] += Number(count) || 0;
      month.hari[new Date(`${date}T00:00:00Z`).getUTCDay()] += Number(count) || 0;
    }
  }
  return data;
}

export function recordWrapped(jid, key, name, message, now = Date.now()) {
  const content = message?.ephemeralMessage?.message || message || {};
  const type = Object.keys(SLOT).find((item) => content[item]);
  if (!key || !type) return;
  const group = db.getGroup(jid);
  const wrapped = group?.wrapped || seed(jid);
  const names = group?.wrappedNama || {};
  const id = monthOf(now);
  const month = (wrapped[id] ||= empty());
  if (!month.orang[key]) {
    if (Object.keys(month.orang).length >= MAX_PEOPLE) return;
    month.orang[key] = [0, 0, 0, 0];
  }
  month.orang[key][0] += 1;
  if (SLOT[type]) month.orang[key][SLOT[type]] += 1;
  const local = new Date(now + WIB_MS);
  month.jam[local.getUTCHours()] += 1;
  month.hari[local.getUTCDay()] += 1;
  const text = content.conversation || content.extendedTextMessage?.text || '';
  for (const emoji of (text.match(/\p{Extended_Pictographic}/gu) || []).slice(0, 5)) month.emoji[emoji] = (month.emoji[emoji] || 0) + 1;
  const emojis = Object.entries(month.emoji);
  if (emojis.length > MAX_EMOJI) month.emoji = Object.fromEntries(emojis.sort((a, b) => b[1] - a[1]).slice(0, MAX_EMOJI / 2));
  if (name) names[key] = String(name).slice(0, 30);
  for (const old of Object.keys(wrapped).sort().slice(0, -KEEP_MONTHS)) delete wrapped[old];
  db.setGroup(jid, { wrapped, wrappedNama: names });
}

/** @param {string} month "2027-01", atau kosong untuk semua yang tercatat (paling lama 12 bulan). */
export function readWrapped(jid, month = '', now = Date.now()) {
  const group = db.getGroup(jid);
  const all = group?.wrapped || seed(jid);
  const keys = Object.keys(all).filter((key) => (month ? key === month : key > monthOf(now - 365 * 86_400_000))).sort();
  const sum = empty();
  for (const key of keys) {
    all[key].jam.forEach((count, i) => { sum.jam[i] += count; });
    all[key].hari.forEach((count, i) => { sum.hari[i] += count; });
    for (const [id, counts] of Object.entries(all[key].orang)) counts.forEach((count, i) => { (sum.orang[id] ||= [0, 0, 0, 0])[i] += count; });
    for (const [emoji, count] of Object.entries(all[key].emoji)) sum.emoji[emoji] = (sum.emoji[emoji] || 0) + count;
  }
  const people = Object.entries(sum.orang).map(([key, [pesan, stiker, foto, vn]]) => ({ key, nama: group?.wrappedNama?.[key] || '', pesan, stiker, foto, vn })).sort((a, b) => b.pesan - a.pesan);
  const best = (list) => (Math.max(...list) > 0 ? list.indexOf(Math.max(...list)) : -1);
  const king = (field) => people.toSorted((a, b) => b[field] - a[field]).find((item) => item[field] > 0) || null;
  return {
    periode: !keys.length ? '' : keys.length === 1 ? monthName(keys[0]) : `${monthName(keys[0])} sampai ${monthName(keys.at(-1))}`,
    total: people.reduce((total, item) => total + item.pesan, 0), people, jam: sum.jam, jamRamai: best(sum.jam), hariRamai: best(sum.hari),
    rajaStiker: king('stiker'), rajaFoto: king('foto'), rajaVn: king('vn'),
    emoji: Object.entries(sum.emoji).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([emoji]) => emoji)
  };
}

export function julukan(person, rank, people) {
  const share = (field) => person[field] / Math.max(1, person.pesan);
  if (rank === 1) return 'Ketua Paling Cerewet';
  if (share('vn') > 0.2) return 'Penyiar Radio Grup';
  if (share('stiker') > 0.4) return 'Kolektor Stiker';
  if (share('foto') > 0.3) return 'Wartawan Grup';
  if (rank <= Math.max(3, people / 10)) return 'Anggota Inti';
  if (person.pesan < 10) return 'Pengamat Senyap';
  return 'Teman Ngobrol';
}

const W = 1080;
const H = 1350;
const C = { dasar: '#1a1433', panel: '#271f4d', teks: '#f1eefe', redup: '#a79fce', pink: '#ff7ab8', cyan: '#7fe7ee' };
const THEME = { accent: C.pink, shape: C.panel, muted: C.redup };
const angka = (value) => Number(value).toLocaleString('id-ID');
const jam = (hour) => (hour < 0 ? '-' : `${String(hour).padStart(2, '0')}.00`);
const kotak = (ctx, x, y, w, h, color, skew = 0) => {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x + skew, y);
  ctx.lineTo(x + w + skew, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.fill();
};

/** @returns {Promise<Buffer|null>} null bila canvas tidak terpasang */
async function kartu({ judul, periode, besar, ket, foto }, isi) {
  const lib = await loadCanvas();
  if (!lib) return null;
  const canvas = lib.createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const write = (value, x, y, size, color, { bold = true, max = W - 120, align = 'left' } = {}) => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(fitText(ctx, String(value), bold ? 'Card Bold' : 'Card Medium', size, Math.min(size, 22), max), x, y);
  };
  ctx.fillStyle = C.dasar;
  ctx.fillRect(0, 0, W, H);
  write(cardText(judul, 'Grup'), 60, 108, 62, C.teks);
  write(periode, 60, 156, 30, C.redup, { bold: false });
  kotak(ctx, 34, 200, W - 130, 250, C.pink, 62);
  write(besar, 130, 362, 150, C.dasar, { max: 800 });
  write(ket, 120, 418, 34, C.dasar, { bold: false, max: 800 });
  const photos = await Promise.all((foto || []).map((buffer) => (buffer ? lib.loadImage(buffer).catch(() => null) : null)));
  isi({ ctx, write, photos });
  return canvas.encode('jpeg', 90);
}
const sel = ({ ctx, write }, x, y, w, label, value, color = C.teks) => {
  kotak(ctx, x, y, w, 150, C.panel, 0);
  write(label, x + 30, y + 52, 27, C.redup, { bold: false, max: w - 60 });
  write(value, x + 30, y + 112, 46, color, { max: w - 60 });
};

export const renderGroupWrapped = (data, { grup, bot, foto }) =>
  kartu({ judul: grup, periode: data.periode, besar: angka(data.total), ket: `pesan dari ${angka(data.people.length)} orang`, foto }, ({ ctx, write, photos }) => {
    write('Paling cerewet', 60, 530, 38, C.teks);
    data.people.slice(0, 3).forEach((person, i) => {
      const x = 220 + i * 320;
      drawAvatar(ctx, photos[i], { ...THEME, accent: [C.pink, C.cyan, C.redup][i] }, x, 648, 78);
      ctx.textBaseline = 'alphabetic';
      write(`${i + 1}. ${cardText(person.nama, 'Anggota')}`, x, 790, 33, C.teks, { align: 'center', max: 290 });
      write(`${angka(person.pesan)} pesan`, x, 830, 27, C.redup, { bold: false, align: 'center', max: 290 });
    });
    const top = Math.max(1, ...data.jam);
    write(data.jamRamai < 0 ? 'Jam ramai mulai dicatat hari ini' : `Paling ramai jam ${jam(data.jamRamai)} WIB`, 60, 908, 38, C.teks);
    data.jam.forEach((count, hour) => {
      const height = 8 + (count / top) * 120;
      kotak(ctx, 60 + hour * 40, 1066 - height, 30, height, hour === data.jamRamai ? C.pink : C.panel, 0);
    });
    for (const hour of [0, 6, 12, 18, 23]) write(String(hour).padStart(2, '0'), 75 + hour * 40, 1100, 24, C.redup, { bold: false, align: 'center' });
    sel({ ctx, write }, 60, 1130, 470, 'Hari paling ramai', data.hariRamai < 0 ? '-' : HARI[data.hariRamai], C.cyan);
    sel({ ctx, write }, 550, 1130, 470, 'Raja stiker', data.rajaStiker ? cardText(data.rajaStiker.nama, 'Anggota') : 'Belum ada', C.pink);
    write(cardText(bot, 'Bot'), W / 2, 1325, 24, C.redup, { bold: false, align: 'center' });
  });

export const renderPersonalWrapped = (data, person, rank, { grup, bot, foto }) =>
  kartu({ judul: cardText(person.nama, 'Kamu'), periode: `${cardText(grup, 'Grup')}, ${data.periode}`, besar: angka(person.pesan), ket: 'pesan kamu kirim', foto: [foto] }, ({ ctx, write, photos }) => {
    drawAvatar(ctx, photos[0], THEME, W / 2, 640, 120);
    ctx.textBaseline = 'alphabetic';
    write(julukan(person, rank, data.people.length), W / 2, 840, 58, C.cyan, { align: 'center' });
    sel({ ctx, write }, 60, 900, 470, 'Peringkat', `${rank} dari ${data.people.length}`, C.pink);
    sel({ ctx, write }, 550, 900, 470, 'Bagian obrolan grup', `${((person.pesan / Math.max(1, data.total)) * 100).toFixed(1).replace('.', ',')}%`);
    ['stiker', 'foto', 'vn'].forEach((field, i) => sel({ ctx, write }, 60 + i * 323, 1070, 313, { stiker: 'Stiker', foto: 'Foto dan video', vn: 'Voice note' }[field], angka(person[field])));
    write(cardText(bot, 'Bot'), W / 2, 1300, 24, C.redup, { bold: false, align: 'center' });
  });
