/** Uji dukungan kartu rich HTML di HP pemakai (!teshtml, khusus owner). */
import { AIRich } from '../lib/akszyn-builder.js';

const page = (number) => `<style>body{margin:0;padding:16px;background:#14122b;color:#fff;font-family:sans-serif}b{color:#45dcc0;font-size:20px}</style><b>Tes ${number} berhasil</b><p>Kartu HTML tampil di HP ini.</p>`;

function htmlCard(sock, number) {
  const rich = new AIRich(sock);
  rich._addContent(
    {
      view_model: {
        primitive: { __typename: 'GenAIaeacdsnwHtmlPrimitive', payload: page(number), trusted_sources: [] },
        __typename: 'GenAISingleLayoutViewModel'
      }
    },
    { messageType: 2, messageText: `Tes ${number}` }
  );
  return rich;
}

const BIZ_NODE = [
  {
    tag: 'biz',
    attrs: {},
    content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }]
  }
];

const TESTS = [
  ['teks rich tanpa HTML', (sock, jid) => new AIRich(sock).addText('Tes 1 berhasil: teks rich tampil.').send(jid, { bypassDownload: false })],
  ['HTML biasa', (sock, jid) => htmlCard(sock, 2).send(jid, { bypassDownload: false })],
  ['HTML dengan pemicu unduh', (sock, jid) => htmlCard(sock, 3).send(jid, { additionalNodes: BIZ_NODE })],
  ['HTML tanpa label diteruskan', (sock, jid) => htmlCard(sock, 4).send(jid, { forwarded: false })]
];

/** Kirim semua cara berurutan, masing-masing didahului labelnya. */
export async function sendHtmlTests(sock, jid, { sendText, logger }) {
  for (const [index, [label, send]] of TESTS.entries()) {
    await sendText(`*Tes ${index + 1}*: ${label}`);
    try {
      await send(sock, jid);
    } catch (error) {
      logger?.warn?.({ test: index + 1, error: error.message }, 'Tes kartu HTML gagal dikirim');
      await sendText(`❌ Tes ${index + 1} gagal dikirim: ${error.message}`);
    }
  }
  await sendText('Selesai. Kirim screenshot hasilnya: nomor mana yang tampil dan mana yang kosong.');
}
