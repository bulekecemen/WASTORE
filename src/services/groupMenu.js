/** Pembagian dan teks Menu Grup per bagian. */
const SECTIONS = [
  ['Member', ['kick', 'add', 'promote', 'demote', 'tagall', 'hidetag', 'hidetag2', 'totag', 'tagadmin', 'listadmin', 'listreq', 'acc', 'tolakreq', 'cekonline', 'cekmember', 'votekick', 'listinaktif', 'kickinaktif', 'getpp', 'kudeta', 'ceklimitgrup']],
  ['Grup', ['groupinfo', 'linkgc', 'resetlinkgc', 'open', 'close', 'jadwalgc', 'setnamegc', 'setdeskgc', 'setppgc', 'getppgc', 'delppgc', 'temagc', 'temajuara', 'tema', 'ephemeral', 'rekapgrup', 'notifgrup', 'swgc', 'cekidgc2']],
  ['Keamanan', ['antilink', 'whitelistlink', 'antitoxic', 'addtoxic', 'deltoxic', 'listtoxic', 'filterkata', 'antisticker', 'antidocument', 'antimedia', 'antivirtex', 'antiraid', 'captcha', 'slowmode', 'antidelete', 'antiedit', 'antispam', 'antijudol', 'antitagsw', 'antiaudiohf', 'antifake', 'antikudeta', 'trusted']],
  ['Sanksi', ['warn', 'listwarn', 'resetwarn', 'setmaxwarn', 'mute', 'unmute', 'listmute', 'delete']],
  ['Sambutan', ['welcome', 'goodbye', 'teswelcome', 'tesgoodbye', 'setrulesgrup', 'rulesgrup', 'resetrulesgrup', 'intro', 'setintro', 'resetintro']],
  ['Acara', ['patungan', 'acara', 'wrapped', 'poll', 'giveaway', 'ikut', 'gapeserta', 'gaend', 'gabatal', 'undi', 'absen', 'listabsen', 'resetabsen', 'mulaiabsen', 'cekabsen', 'hapusabsen']],
  ['Lainnya', ['afk', 'addnote', 'note', 'delnote', 'listnote', 'addcmd', 'delcmd', 'listcmd', 'autoreply', 'autosticker', 'pin', 'unpin', 'pinchat', 'colongsw', 'spammessage']]
];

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

/** Baris satu bagian: perintah, cara pakai, dan keterangannya. */
export function groupSectionLines(section, { prefix = '!' } = {}) {
  return section.items.flatMap((item) => {
    const { info, args } = splitDescription(item, prefix);
    return [`◦ *${prefix}${item.cmd}*${args ? ` ${args}` : ''}`, `   ${info}`];
  });
}

// Deskripsi inti berbentuk "Keluarkan member: !kick @user".
function splitDescription({ cmd, desc = '' }, prefix) {
  const match = desc.match(/^(.*?):\s*!(\S+)\s*(.*)$/);
  if (!match || match[2] !== cmd) return { info: desc.replace(/!(?=[a-z])/g, prefix), args: '' };
  return { info: match[1], args: match[3] };
}
