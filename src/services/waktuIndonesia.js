/** Baca waktu dari kalimat sehari-hari: "besok jam 7", "10 menit lagi", "setiap senin jam 8 malam", "5 januari 19.30". */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HARI = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
const BULAN = ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu', 'sep', 'okt', 'nov', 'des'];
const SATUAN = { detik: 1000, menit: MINUTE, mnt: MINUTE, jam: HOUR, hari: DAY, minggu: 7 * DAY };
const JAM_BAWAAN = { subuh: 5, pagi: 7, siang: 12, sore: 16, petang: 17, malam: 19 };
export const ZONA = { wib: 7, wita: 8, wit: 9 };
const ZONA_IANA = { 7: 'Asia/Jakarta', 8: 'Asia/Makassar', 9: 'Asia/Jayapura' };
export const namaZona = (zone) => Object.keys(ZONA).find((name) => ZONA[name] === zone).toUpperCase();

const HARI_RE = "(minggu|ahad|senin|selasa|rabu|kamis|jum'?at|sabtu)";
const BAGIAN_RE = '(subuh|pagi|siang|sore|petang|malam|malem)';
const hariKe = (name) => HARI.indexOf(name.toLowerCase().replace("'", '').replace('ahad', 'minggu'));

export function formatWaktu(at, zone = 7) {
  const part = (options) => new Date(at).toLocaleString('id-ID', { timeZone: ZONA_IANA[zone], ...options });
  const tanggal = part({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return `${tanggal} pukul ${part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':', '.')} ${namaZona(zone)}`;
}

/** Jadwal berulang berikutnya setelah `now`. */
export function berikutnya(at, ulang, now) {
  const step = ulang === 'mingguan' ? 7 * DAY : DAY;
  return at > now ? at : at + Math.ceil((now - at + 1) / step) * step;
}

/** Jam dinding sesudah melihat "pagi/sore/malam". `geser` = hari yang ditambahkan, karena jam 12 malam milik hari berikutnya. */
function clockOf(hour, part) {
  if (['sore', 'petang'].includes(part)) return { hour: hour < 12 ? hour + 12 : hour, geser: 0 };
  if (part === 'siang') return { hour: hour < 6 ? hour + 12 : hour, geser: 0 };
  if (part === 'pagi' || part === 'subuh') return { hour: hour === 12 ? 0 : hour, geser: 0 };
  if (part === 'malam') return hour === 12 || hour < 6 ? { hour: hour % 12, geser: 1 } : { hour: hour < 12 ? hour + 12 : hour, geser: 0 };
  return hour === 24 ? { hour: 0, geser: 1 } : { hour, geser: 0 };
}

/**
 * @returns {{at: number, ulang: ''|'harian'|'mingguan', sisa: string, zona: number, jamBawaan: boolean}|{salah: string}|null}
 * null bila tidak ada waktu yang dikenali. `sisa` adalah kalimatnya tanpa bagian waktu.
 */
export function bacaWaktu(kalimat, { now = Date.now(), zona = 7 } = {}) {
  let text = ` ${String(kalimat || '').replace(/\s+/g, ' ')} `;
  const take = (pattern) => {
    const match = text.match(new RegExp(pattern, 'i'));
    if (match) text = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
    return match;
  };
  const finish = (at, extra = {}) => ({
    at, ulang: '', zona, jamBawaan: false, ...extra,
    sisa: text.replace(/\s+/g, ' ').trim().replace(/^(?:(?:untuk|buat|bahwa|agar|supaya|kalau)\s+|[,:;-]\s*)+/i, '').replace(/[\s,:;-]+$/, '')
  });

  let part = '';
  let clock = null;
  const setPart = (value) => { if (value) part = value.toLowerCase().replace('malem', 'malam'); };

  let relative = take('(?<=\\s)(\\d+(?:[.,]\\d+)?|setengah|satu)\\s*(detik|menit|mnt|jam|hari|minggu)\\s+(?:lagi|kemudian)(?=[\\s,])');
  if (!relative) {
    const single = take('(?<=\\s)se(menit|jam|hari|minggu)\\s+(?:lagi|kemudian)(?=[\\s,])');
    if (single) relative = [single[0], '1', single[1]];
  }
  relative ||= take('^\\s(\\d+)\\s*(menit|mnt|jam|hari)(?=[\\s,])');
  const unit = relative && relative[2].toLowerCase();
  const amount = relative && ({ setengah: 0.5, satu: 1 }[relative[1].toLowerCase()] ?? Number(relative[1].replace(',', '.')));
  if (relative && !['hari', 'minggu'].includes(unit)) return finish(now + amount * SATUAN[unit]);

  const weekly = take(`(?<=\\s)(?:setiap|tiap)\\s+(?:hari\\s+)?${HARI_RE}(?=[\\s,])`);
  const daily = !weekly && take(`(?<=\\s)(?:setiap|tiap)\\s+(?:hari|${BAGIAN_RE})(?=[\\s,])`);
  if (daily) setPart(daily[1]);

  // Tanggal dihitung sebagai hari ke berapa sejak 1970 di zona pengguna.
  const today = Math.floor((now + zona * HOUR) / DAY);
  const weekday = (day) => (day + 4) % 7;
  let day = null;
  let roll = ''; // cara mencari tanggal berikutnya bila waktunya sudah lewat
  if (relative) day = today + Math.round(amount * (unit === 'minggu' ? 7 : 1));
  if (weekly) {
    day = today + ((hariKe(weekly[1]) - weekday(today) + 7) % 7);
    roll = 'minggu';
  }
  if (daily) {
    day = today;
    roll = 'hari';
  }
  if (day === null) {
    const nextWeek = take('(?<=\\s)minggu depan(?=[\\s,])');
    if (nextWeek) day = today + 7;
  }
  if (day === null) {
    const word = take(`(?<=\\s)(besok|bsk|lusa|hari ini|nanti)(?:\\s+${BAGIAN_RE})?(?=[\\s,])`);
    if (word) {
      const offset = { besok: 1, bsk: 1, lusa: 2 }[word[1].toLowerCase()];
      if (offset) day = today + offset;
      else if (word[1].toLowerCase() === 'hari ini') day = today;
      setPart(word[2]);
    }
  }
  if (day === null) {
    const tonight = take(`(?<=\\s)${BAGIAN_RE} ini(?=[\\s,])`);
    if (tonight) setPart(tonight[1]);
  }
  const makeDay = (year, month, date) => {
    const ms = Date.UTC(year, month, date);
    return new Date(ms).getUTCDate() === date && new Date(ms).getUTCMonth() === month ? ms / DAY : null;
  };
  if (day === null) {
    const current = new Date(today * DAY);
    const named = take(`(?<=\\s)(?:(?:tanggal|tgl)\\.?\\s*)?(\\d{1,2})\\s+(${BULAN.join('|')}|agt|may)[a-z]*(?:\\s+(\\d{4}))?(?=[\\s,])`);
    const slash = !named && take('(?<=\\s)(?:(?:tanggal|tgl)\\.?\\s*)?(\\d{1,2})[/-](\\d{1,2})(?:[/-](\\d{4}|\\d{2}))?(?=[\\s,])');
    const only = !named && !slash && take('(?<=\\s)(?:tanggal|tgl)\\.?\\s*(\\d{1,2})(?=[\\s,])');
    if (named || slash) {
      const [, date, monthText, yearText] = named || slash;
      const month = named ? BULAN.indexOf(monthText.toLowerCase().replace('agt', 'agu').replace('may', 'mei')) : Number(monthText) - 1;
      const year = yearText ? Number(yearText) + (yearText.length === 2 ? 2000 : 0) : current.getUTCFullYear();
      day = makeDay(year, month, Number(date));
      if (day !== null && !yearText && day < today) day = makeDay(year + 1, month, Number(date));
      if (day === null) return { salah: 'Tanggal itu tidak ada di kalender.' };
    } else if (only) {
      const date = Number(only[1]);
      for (let i = date >= current.getUTCDate() ? 0 : 1; i < 4 && day === null; i += 1) day = makeDay(current.getUTCFullYear(), current.getUTCMonth() + i, date) ?? null;
      if (day === null) return { salah: 'Tanggal itu tidak ada di kalender.' };
    }
  }
  if (day === null) {
    const name = take(`(?<=\\s)(?:hari\\s+)?${HARI_RE}(\\s+depan)?(?:\\s+${BAGIAN_RE})?(?=[\\s,])`);
    if (name) {
      day = today + ((hariKe(name[1]) - weekday(today) + 7) % 7);
      if (name[2] && day === today) day += 7;
      roll = 'minggu';
      setPart(name[3]);
    }
  }

  const time = take(`(?<=\\s)(?:jam|pukul|pkl|pk)\\.?\\s*(setengah\\s+)?(\\d{1,2})(?:[.:](\\d{2}))?(?:\\s+${BAGIAN_RE})?(?:\\s*(wita|wit|wib))?(?=[\\s,])`)
    || take(`(?<=\\s)()(\\d{1,2})[.:](\\d{2})(?:\\s+${BAGIAN_RE})?(?:\\s*(wita|wit|wib))?(?=[\\s,])`);
  if (time) {
    setPart(time[4]);
    if (time[5]) zona = ZONA[time[5].toLowerCase()];
    let hour = Number(time[2]);
    let minute = Number(time[3] || 0);
    if (hour > 24 || minute > 59 || (hour === 24 && minute)) return { salah: 'Jamnya tidak valid. Contoh: jam 19.30.' };
    if (time[1]) {
      // "Setengah 8" = 07.30.
      hour = (hour + 23) % 24;
      minute = 30;
    }
    clock = { ...clockOf(hour, part), minute };
  } else if (part) clock = { ...clockOf(JAM_BAWAAN[part], part), minute: 0 };
  if (day === null && !clock) return null;

  const jamBawaan = !time;
  clock ||= { hour: 8, geser: 0, minute: 0 };
  const explicit = day !== null;
  let at = ((day ?? today) + clock.geser) * DAY + clock.hour * HOUR + clock.minute * MINUTE - zona * HOUR;
  if (!explicit) {
    while (at - DAY > now) at -= DAY;
    while (at <= now) at += DAY;
  } else if (at <= now) {
    if (roll === 'minggu') at += 7 * DAY;
    else if (roll === 'hari') at += DAY;
    else return { salah: 'Waktu itu sudah lewat.' };
  }
  return finish(at, { zona, jamBawaan, ulang: weekly ? 'mingguan' : daily ? 'harian' : '' });
}
