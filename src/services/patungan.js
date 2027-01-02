/** Hitungan patungan dan QRIS bernominal. */
const CRC_TAG = '63';

/** "150000", "150.000", "150rb", "1,5jt" menjadi angka. 0 bila bukan nominal. */
export function bacaNominal(text) {
  const match = /^(?:rp\.?\s*)?(\d[\d.,]*)(k|rb|ribu|jt|juta)?$/i.exec(String(text || '').trim());
  if (!match) return 0;
  const unit = { k: 1000, rb: 1000, ribu: 1000, jt: 1e6, juta: 1e6 }[(match[2] || '').toLowerCase()];
  const value = unit ? Number(match[1].replace(',', '.')) * unit : Number(match[1].replace(/[.,](?=\d{3}(?:\D|$))/g, ''));
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/** Bagian tiap orang, dibulatkan ke atas ke Rp 100 supaya mudah dibayar. */
export const bagiRata = (total, people) => Math.ceil(total / people / 100) * 100;

function crc16(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
function parse(text) {
  const tags = [];
  for (let i = 0; i < text.length; ) {
    const size = Number(text.slice(i + 2, i + 4));
    if (!/^\d{4}$/.test(text.slice(i, i + 4)) || i + 4 + size > text.length) return null;
    tags.push([text.slice(i, i + 2), text.slice(i + 4, i + 4 + size)]);
    i += 4 + size;
  }
  return tags;
}
const build = (tags) => tags.map(([tag, value]) => `${tag}${String(value.length).padStart(2, '0')}${value}`).join('');

/** @returns pesan kesalahan, atau kosong bila QRIS ini bisa dipakai untuk patungan. */
export function periksaQris(text) {
  const tags = /^000201/.test(text) ? parse(text) : null;
  const last = tags?.at(-1);
  if (!tags || last[0] !== CRC_TAG || !tags.some(([tag]) => tag === '59')) return 'Itu bukan QRIS pembayaran.';
  if (crc16(text.slice(0, -4)) !== last[1].toUpperCase()) return 'QRIS ini rusak atau terbaca tidak lengkap. Kirim fotonya sekali lagi.';
  if (tags.some(([tag]) => tag === '54') || tags.find(([tag]) => tag === '01')?.[1] === '12') return 'QRIS ini hanya berlaku untuk satu transaksi. Pakai QRIS toko atau QRIS pribadi yang tetap.';
  return '';
}

/** QRIS tetap menjadi QRIS dengan nominal yang sudah terisi. */
export function qrisBernominal(text, amount) {
  const tags = parse(text).filter(([tag]) => !['01', '54', '55', '56', '57', CRC_TAG].includes(tag));
  tags.push(['01', '12'], ['54', String(amount)]);
  tags.sort(([a], [b]) => a.localeCompare(b));
  const body = `${build(tags)}${CRC_TAG}04`;
  return body + crc16(body);
}
