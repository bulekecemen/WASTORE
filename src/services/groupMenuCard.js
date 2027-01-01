/**
 * Menu grup: daftar bagian (list bawaan WhatsApp), teks tiap bagian, dan kartu
 * HTML percobaan. Kartu HTML (AIRich) tampil kosong di sebagian HP dan bot tidak
 * bisa mengetahuinya, jadi hanya dikirim bila diminta lewat `!menugroup html`.
 */
import { AIRich } from '../lib/akszyn-builder.js';

const SECTIONS = [
  ['Member', ['kick', 'add', 'promote', 'demote', 'tagall', 'hidetag', 'hidetag2', 'totag', 'tagadmin', 'listadmin', 'listreq', 'acc', 'tolakreq', 'cekonline', 'listinaktif', 'kickinaktif', 'getpp', 'kudeta', 'ceklimitgrup']],
  ['Grup', ['groupinfo', 'linkgc', 'resetlinkgc', 'open', 'close', 'jadwalgc', 'setnamegc', 'setdeskgc', 'setppgc', 'getppgc', 'delppgc', 'temagc', 'tema', 'ephemeral', 'rekapgrup', 'cekidgc2']],
  ['Keamanan', ['antilink', 'whitelistlink', 'antitoxic', 'addtoxic', 'deltoxic', 'listtoxic', 'filterkata', 'antisticker', 'antidocument', 'antimedia', 'antivirtex', 'antiraid', 'captcha', 'slowmode', 'antidelete', 'antiedit', 'trusted']],
  ['Sanksi', ['warn', 'listwarn', 'resetwarn', 'setmaxwarn', 'mute', 'unmute', 'listmute', 'delete']],
  ['Sambutan', ['welcome', 'goodbye', 'setrulesgrup', 'rulesgrup', 'resetrulesgrup', 'intro', 'setintro', 'resetintro']],
  ['Acara', ['poll', 'giveaway', 'ikut', 'gapeserta', 'gaend', 'gabatal', 'absen', 'listabsen', 'resetabsen', 'mulaiabsen', 'cekabsen', 'hapusabsen']],
  ['Lainnya', ['afk', 'addnote', 'note', 'delnote', 'listnote', 'addcmd', 'delcmd', 'listcmd', 'pin', 'unpin', 'pinchat', 'colongsw', 'spammessage']]
];

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

/** Bagi perintah ke tab. Perintah baru yang belum dikenal masuk tab Lainnya. */
export function groupMenuSections(commands) {
  const left = new Map(commands.map((entry) => [entry.cmd, entry]));
  const sections = SECTIONS.map(([title, names]) => {
    const items = names.filter((name) => left.has(name)).map((name) => left.get(name));
    for (const item of items) left.delete(item.cmd);
    return { key: title.toLowerCase(), title, items };
  });
  sections.at(-1).items.push(...left.values());
  return sections.filter((section) => section.items.length);
}

/** Teks satu bagian: perintah, cara pakai, dan keterangannya. */
export function groupSectionText(section, { prefix = '!' } = {}) {
  const rows = section.items.map((item) => {
    const { info, args } = splitDescription(item, prefix);
    return `*${prefix}${item.cmd}*${args ? ` ${args}` : ''}\n${info}`;
  });
  return [`🧩 *Menu Grup: ${section.title}*`, ...rows].join('\n\n');
}

// Deskripsi inti berbentuk "Keluarkan member: !kick @user".
function splitDescription({ cmd, desc = '' }, prefix) {
  const match = desc.match(/^(.*?):\s*!(\S+)\s*(.*)$/);
  if (!match || match[2] !== cmd) return { info: desc.replace(/!(?=[a-z])/g, prefix), args: '' };
  return { info: match[1], args: match[3] };
}

export function groupMenuHtml(commands, { prefix = '!', botName = 'Bot', groupName = '' } = {}) {
  const sections = groupMenuSections(commands);
  const rules = sections.map((_, i) => `#t${i}:checked~.tabs label[for=t${i}]{background:#45dcc0;color:#14122b}#t${i}:checked~.list .p${i}{display:block}`).join('');
  const inputs = sections.map((_, i) => `<input type="radio" name="tab" id="t${i}"${i ? '' : ' checked'}>`).join('');
  const tabs = sections.map(({ title, items }, i) => `<label for="t${i}">${title} <small>${items.length}</small></label>`).join('');
  const panels = sections
    .map(({ items }, i) => {
      const rows = items
        .map((item) => {
          const { info, args } = splitDescription(item, prefix);
          return `<div class="row"><b>${escapeHtml(prefix + item.cmd)}${args ? ` <i>${escapeHtml(args)}</i>` : ''}</b><span>${escapeHtml(info)}</span></div>`;
        })
        .join('');
      return `<div class="p p${i}">${rows}</div>`;
    })
    .join('');
  return `<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
body{background:#14122b;color:#fff;font-family:system-ui,Roboto,Arial,sans-serif;padding:14px}
h1{font-size:20px;line-height:1.25}
.sub{color:#b3b0d6;font-size:13px;margin:2px 0 12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
input{position:absolute;opacity:0;pointer-events:none}
.tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.tabs label{background:#252150;color:#dddaf5;border-radius:16px;padding:8px 12px;font-size:13px;font-weight:600}
.tabs small{opacity:.7;font-weight:500}
.list{height:360px;overflow-y:auto;background:#1d1a40;border-radius:12px;padding:0 14px}
.p{display:none}
.row{padding:11px 0;border-bottom:1px solid #322d63}
.row:last-child{border-bottom:0}
.row b{display:block;color:#45dcc0;font-size:15px;overflow-wrap:anywhere}
.row i{color:#fff;font-style:normal;font-weight:500}
.row span{display:block;color:#c9c6e6;font-size:13px;line-height:1.4;margin-top:2px}
.foot{color:#b3b0d6;font-size:12px;margin-top:10px}
${rules}
</style>
<h1>Menu Grup</h1>
<div class="sub">${escapeHtml(groupName || botName)}, ${commands.length} perintah</div>
${inputs}<div class="tabs">${tabs}</div><div class="list">${panels}</div>
<div class="foot">Ketik perintahnya di chat. Sebagian hanya untuk admin grup.</div>`;
}

/** Kirim kartu. `fallbackText` tampil di aplikasi yang tidak mendukung kartu HTML. */
export async function sendGroupMenuCard(sock, jid, { commands, prefix, botName, groupName, fallbackText, quoted }) {
  const rich = new AIRich(sock);
  const section = {
    view_model: {
      primitive: {
        __typename: 'GenAIaeacdsnwHtmlPrimitive',
        payload: groupMenuHtml(commands, { prefix, botName, groupName }),
        trusted_sources: []
      },
      __typename: 'GenAISingleLayoutViewModel'
    }
  };
  // Kartu dan teks cadangannya harus satu pasang.
  rich._addContent(section, { messageType: 2, messageText: fallbackText });
  await rich.send(jid, { quoted, bypassDownload: false });
}
