/** Bukti transfer manual jadibot: simpan berkas lalu teruskan ke owner. Dipakai chat dan web. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../../config.js';
import db, { flushDatabase } from '../../db.js';
import { footerText, formatRupiah, sendButtons } from '../../helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;

const EXTENSIONS = { 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const proofExtension = (mimetype, type) => EXTENSIONS[mimetype] || (type === 'image' ? 'jpg' : 'bin');

/** Jenis berkas dari isinya; yang dikirim browser tidak dipercaya. */
export function sniffProof(buffer) {
  if (buffer.length < 12) return '';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

export function saveProof(order, { buffer, type, mimetype }) {
  const dir = path.resolve(ROOT, config.jadibot.proofDir || 'data/jadibot-proof');
  const proofPath = path.join(dir, `${String(order.id).replace(/[^a-zA-Z0-9_-]/g, '')}.${proofExtension(mimetype, type)}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(proofPath, buffer, { mode: 0o600 });
  try {
    fs.chmodSync(dir, 0o700);
    fs.chmodSync(proofPath, 0o600);
  } catch {
    // Abaikan filesystem tanpa chmod.
  }
  db.updateJbOrder(order.id, { proofPath, proofType: type, proofMime: mimetype, proofAt: Date.now(), bukti: type });
  flushDatabase();
}

/** @returns {Promise<number>} jumlah owner yang menerima bukti */
export async function sendProofToOwners(order, { buffer, type, mimetype, prefix, sock, numbers }) {
  const summary = `Nomor bot: ${order.number}\nPaket: ${order.paket} (${formatRupiah(order.harga)})`;
  const caption =
    `💳 *Bukti pembayaran jadibot*\nOrder: *${order.id}*\n${summary}\nTipe: ${type} • ${Math.round(buffer.length / 1024)} KB` +
    `\n\nKetik *${prefix}jadibotconfirm ${order.id}* atau *${prefix}jadibotreject ${order.id}*.`;
  const payload =
    type === 'image'
      ? { image: buffer, caption }
      : { document: buffer, mimetype: mimetype || 'application/pdf', fileName: `bukti-${order.id}.${proofExtension(mimetype, type)}`, caption };
  let sent = 0;
  for (const number of numbers) {
    const jid = `${number}@s.whatsapp.net`;
    try {
      await sock.sendMessage(jid, payload, { antiban: false });
      sent += 1;
      // Tombol cepat; perintah teks di caption tetap berlaku bila tombol gagal.
      await sendButtons(
        sock,
        jid,
        {
          title: '💳 Konfirmasi Pembayaran',
          body: `🧾 Order manual *${order.id}* menunggu konfirmasi.\n${summary}`,
          footer: footerText(),
          buttons: [
            { id: `jb:confirm:${order.id}`, text: '✅ Konfirmasi' },
            { id: `jb:reject:${order.id}`, text: '❌ Tolak' }
          ]
        },
        undefined,
        { antiban: false }
      );
    } catch {
      // Owner lain tetap dicoba.
    }
  }
  return sent;
}
