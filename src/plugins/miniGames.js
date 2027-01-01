import config from '../../config.js';
import { footerText } from '../helpers.js';
import { parseGroupCommand } from '../services/groupStore.js';
import { createSessions, pick, playerKey, randomInt, reward, shuffle } from '../services/permainan/sesi.js';
import {
  canDrop, canMove2048, connect4BotMove, connect4Winner, dropPiece, move2048, new2048, newConnect4, newMines, newSnake,
  openMine, parseCell, render2048, renderConnect4, renderMines, renderSnake, spawn2048, stepSnake
} from '../services/permainan/papan.js';
import { ANAGRAM_WORDS, EMOJI_QUIZ, HANGMAN_WORDS, WORDLE_WORDS, codeFeedback, isSolved, maskWord, wordleMarks } from '../services/permainan/kata.js';

/** Game ringan tanpa internet. Hadiahnya koin, tanpa taruhan. */

const sessions = Object.fromEntries(
  ['2048', 'connect4', 'ranjau', 'ular', 'hangman', 'mastermind', 'wordle', 'anagram', 'emoji'].map((name) => [name, createSessions()])
);

const buttons = (...list) => list.map(([id, text]) => ({ id: `mg:${id}`, text }));
// Hanya 3 tombol per pesan, jadi perintah ketik selalu ikut ditulis.
const show = (ctx, title, body, list = []) =>
  list.length ? ctx.sendButtons({ title, body, footer: footerText(), buttons: buttons(...list) }) : ctx.sendText(`*${title}*\n\n${body}`);

const DIRECTION = { w: 'w', a: 'a', s: 's', d: 'd', atas: 'w', kiri: 'a', bawah: 's', kanan: 'd' };

async function play2048(ctx, [arg = ''], p) {
  const key = playerKey(ctx);
  const store = sessions['2048'];
  let state = store.get(key);
  const help = `Geser: *${p}2048 w* (atas) / *a* (kiri) / *s* (bawah) / *d* (kanan)`;
  if (arg === 'stop') {
    if (!state) return ctx.sendText('Tidak ada game 2048 yang berjalan.');
    store.delete(key);
    return show(ctx, '🔢 2048 selesai', `${render2048(state.board)}\nSkor: *${state.score}*\n${reward(ctx, Math.min(3000, state.score))}`, [['2048', '🔁 Main lagi']]);
  }
  if (!state || arg === 'baru') {
    state = store.set(key, { board: new2048(), score: 0, won: false });
    return show(ctx, '🔢 2048', `${render2048(state.board)}\n${help}\nBerhenti dan ambil hadiah: *${p}2048 stop*`);
  }
  const direction = DIRECTION[arg];
  if (!direction) return show(ctx, '🔢 2048', `${render2048(state.board)}\nSkor: *${state.score}*\n${help}`);
  const result = move2048(state.board, direction);
  if (!result.moved) return ctx.sendText('Tidak bisa bergeser ke arah itu. Coba arah lain.');
  state.board = result.board;
  state.score += result.gain;
  spawn2048(state.board);
  const top = Math.max(...state.board.flat());
  let note = '';
  if (top >= 2048 && !state.won) {
    state.won = true;
    note = `\n🏆 *Angka 2048 tercapai!*\n${reward(ctx, 5000)}`;
  }
  if (!canMove2048(state.board)) {
    store.delete(key);
    return show(ctx, '🔢 2048 - Game over', `${render2048(state.board)}\nSkor: *${state.score}*, angka tertinggi ${top}${note}\n${reward(ctx, Math.min(3000, state.score))}`, [['2048', '🔁 Main lagi']]);
  }
  return show(ctx, '🔢 2048', `${render2048(state.board)}\nSkor: *${state.score}*${note}`);
}

const C4_LEVEL = { mudah: { depth: 2, prize: 300 }, sedang: { depth: 4, prize: 1000 }, sulit: { depth: 5, prize: 2500 } };

async function playConnect4(ctx, [arg = ''], p) {
  const key = playerKey(ctx);
  const store = sessions.connect4;
  let state = store.get(key);
  if (arg === 'stop') {
    store.delete(key);
    return ctx.sendText('Game Connect 4 dihentikan.');
  }
  if (!state || C4_LEVEL[arg]) {
    const level = C4_LEVEL[arg] ? arg : 'sedang';
    state = store.set(key, { board: newConnect4(), level });
    return ctx.sendText(`*🔴 Connect 4 (${level})*\nSambungkan 4 bidak. Kamu 🔴, bot 🟡.\n\n${renderConnect4(state.board)}\n\nJatuhkan bidak: *${p}c4 <1-7>*\nTingkat: *${p}c4 mudah / sedang / sulit*`);
  }
  const col = Number(arg) - 1;
  if (!/^[1-7]$/.test(arg)) return ctx.sendText(`${renderConnect4(state.board)}\n\nPilih kolom 1-7, contoh: *${p}c4 4*`);
  if (!canDrop(state.board, col)) return ctx.sendText('Kolom itu sudah penuh, pilih kolom lain.');
  dropPiece(state.board, col, 1);
  let winner = connect4Winner(state.board);
  let bot = '';
  if (!winner) {
    const choice = connect4BotMove(state.board, C4_LEVEL[state.level].depth);
    dropPiece(state.board, choice, 2);
    bot = `\nBot memilih kolom ${choice + 1}.`;
    winner = connect4Winner(state.board);
  }
  if (!winner) return ctx.sendText(`${renderConnect4(state.board)}\n${bot}\nGiliranmu: *${p}c4 <1-7>*`);
  store.delete(key);
  const ending = { 1: `🏆 *Kamu menang!*\n${winner === 1 ? reward(ctx, C4_LEVEL[state.level].prize) : ''}`, 2: '😅 *Bot menang.*', 3: '🤝 *Seri, papan penuh.*' }[winner];
  return show(ctx, '🔴 Connect 4', `${renderConnect4(state.board)}\n${bot}\n\n${ending}`, [[`c4 ${state.level}`, '🔁 Main lagi']]);
}

const MINE_LEVEL = { mudah: { size: 5, mines: 4, prize: 400 }, sedang: { size: 6, mines: 7, prize: 1000 }, sulit: { size: 8, mines: 14, prize: 2500 } };

async function playMines(ctx, [arg = '', cellArg = ''], p) {
  const key = playerKey(ctx);
  const store = sessions.ranjau;
  let state = store.get(key);
  if (MINE_LEVEL[arg] || (!state && !arg)) {
    const level = MINE_LEVEL[arg] ? arg : 'mudah';
    state = store.set(key, { ...newMines(MINE_LEVEL[level]), level });
    return ctx.sendText(`*💣 Ranjau (${level})*\n${state.mines} ranjau tersembunyi. Kotak pertama pasti aman.\n${renderMines(state)}\nBuka: *${p}ranjau B3*\nBendera: *${p}ranjau bendera B3*\nTingkat: *${p}ranjau mudah / sedang / sulit*`);
  }
  if (!state) return ctx.sendText(`Mulai dulu dengan *${p}ranjau*.`);
  if (arg === 'stop') {
    store.delete(key);
    return ctx.sendText(`Game ranjau dihentikan.\n${renderMines(state, true)}`);
  }
  const flagging = arg === 'bendera';
  const cell = parseCell(flagging || arg === 'buka' ? cellArg : arg, state.size);
  if (!cell) return ctx.sendText(`${renderMines(state)}\nContoh: *${p}ranjau B3* atau *${p}ranjau bendera B3*`);
  const [row, col] = cell;
  if (state.open[row][col]) return ctx.sendText('Kotak itu sudah terbuka.');
  if (flagging) {
    state.flag[row][col] = !state.flag[row][col];
    return ctx.sendText(renderMines(state));
  }
  if (state.flag[row][col]) return ctx.sendText('Kotak itu berbendera. Lepas dulu benderanya.');
  const result = openMine(state, row, col);
  if (!result) return ctx.sendText(renderMines(state));
  store.delete(key);
  const text = result === 'boom' ? '💥 *Kamu menginjak ranjau!*' : `🏆 *Semua kotak aman terbuka!*\n${reward(ctx, MINE_LEVEL[state.level].prize)}`;
  return show(ctx, '💣 Ranjau', `${renderMines(state, true)}\n${text}`, [[`ranjau ${state.level}`, '🔁 Main lagi']]);
}

async function playSnake(ctx, args, p) {
  const key = playerKey(ctx);
  const store = sessions.ular;
  let state = store.get(key);
  const arg = args.join('').toLowerCase();
  const finish = (why) => {
    store.delete(key);
    return show(ctx, '🐍 Ular - selesai', `${renderSnake(state)}\n\n${why}.\nSkor: *${state.score}* apel\n${reward(ctx, Math.min(4000, state.score * 200))}`, [['ular', '🔁 Main lagi']]);
  };
  if (arg === 'stop') return state ? finish('Game dihentikan') : ctx.sendText('Tidak ada game ular yang berjalan.');
  if (!state || arg === 'baru') {
    state = store.set(key, newSnake());
    return ctx.sendText(`*🐍 Ular*\n${renderSnake(state)}\n\nw = atas, a = kiri, s = bawah, d = kanan. Boleh beberapa langkah sekaligus: *${p}ular ddss*`);
  }
  const moves = DIRECTION[arg] || (/^[wasd]{1,6}$/.test(arg) ? arg : '');
  if (!moves) return ctx.sendText(`${renderSnake(state)}\n\nContoh: *${p}ular dds* (maksimal 6 langkah)`);
  for (const move of moves) {
    const ended = stepSnake(state, move);
    if (ended) return finish(ended);
  }
  return ctx.sendText(`${renderSnake(state)}\n\nSkor: *${state.score}*`);
}

const HANGMAN_LIVES = 6;

// Hangman, anagram, dan tebak emoji dimainkan bersama satu chat.
async function playHangman(ctx, [arg = ''], p) {
  const store = sessions.hangman;
  let state = store.get(ctx.jid);
  const board = (note = '') =>
    [`Kategori: ${state.category}`, '', `*${maskWord(state.word, state.guessed)}*`, '', `Nyawa: ${'❤️'.repeat(state.lives)}${'🖤'.repeat(HANGMAN_LIVES - state.lives)}`, `Salah: ${[...state.wrong].join(' ').toUpperCase() || '-'}`, note, '', `Tebak: *${p}hangman <huruf atau kata>*`].filter((line, i) => line || i < 8).join('\n');
  const options = [['hangman petunjuk', '💡 Petunjuk (-1 nyawa)'], ['hangman stop', '🏳️ Menyerah']];
  const end = (won) => {
    store.delete(ctx.jid);
    return show(ctx, '🪢 Hangman', `${won ? '🎉 *Benar!*' : '💀 *Game over.*'} Katanya: *${state.word.toUpperCase()}*${won ? `\n${reward(ctx, 500)}` : ''}`, [['hangman', '🔁 Main lagi']]);
  };
  if (!state) {
    if (arg === 'stop') return ctx.sendText('Tidak ada game hangman yang berjalan.');
    const category = pick(Object.keys(HANGMAN_WORDS));
    state = store.set(ctx.jid, { category, word: pick(HANGMAN_WORDS[category]), guessed: new Set(), wrong: new Set(), lives: HANGMAN_LIVES });
    return show(ctx, '🪢 Hangman', board(), options);
  }
  if (arg === 'stop') return end(false);
  if (arg === 'petunjuk') {
    if (state.lives <= 1) return ctx.sendText('Nyawa tinggal satu, petunjuk tidak bisa dipakai.');
    state.lives -= 1;
    state.guessed.add(pick([...new Set(state.word)].filter((char) => !state.guessed.has(char))));
    return isSolved(state.word, state.guessed) ? end(true) : show(ctx, '🪢 Hangman', board(), options);
  }
  if (!/^[a-z]+$/.test(arg)) return show(ctx, '🪢 Hangman', board(), options);
  if (arg === state.word) return end(true);
  if (arg.length === 1) {
    if (state.guessed.has(arg) || state.wrong.has(arg)) return ctx.sendText(`Huruf ${arg.toUpperCase()} sudah ditebak.`);
    if (state.word.includes(arg)) {
      state.guessed.add(arg);
      return isSolved(state.word, state.guessed) ? end(true) : show(ctx, '🪢 Hangman', board(`✅ Ada huruf ${arg.toUpperCase()}.`), options);
    }
    state.wrong.add(arg);
  }
  state.lives -= 1;
  return state.lives <= 0 ? end(false) : show(ctx, '🪢 Hangman', board(`❌ Bukan "${arg.toUpperCase()}".`), options);
}

const CODE_TRIES = 10;

async function playMastermind(ctx, [arg = ''], p) {
  const key = playerKey(ctx);
  const store = sessions.mastermind;
  let state = store.get(key);
  const board = () => state.history.map(({ guess, exact, partial }, i) => `${i + 1}. ${guess}  ${'🟢'.repeat(exact)}${'🟡'.repeat(partial)}${'⚫'.repeat(4 - exact - partial)}`).join('\n');
  if (arg === 'stop') {
    store.delete(key);
    return ctx.sendText(state ? `Menyerah. Kodenya *${state.code}*.` : 'Tidak ada game yang berjalan.');
  }
  if (!state || arg === 'baru') {
    store.set(key, { code: Array.from({ length: 4 }, () => randomInt(1, 6)).join(''), history: [] });
    return ctx.sendText(`*🔐 Tebak Kode*\nBot menyimpan kode 4 angka (1-6, boleh berulang). Kamu punya ${CODE_TRIES} percobaan.\n\n🟢 angka dan posisi benar\n🟡 angka benar, posisi salah\n\nTebak: *${p}tebakkode 1234*`);
  }
  if (!/^[1-6]{4}$/.test(arg)) return ctx.sendText(`${board()}\n\nTebakan harus 4 angka dari 1 sampai 6, contoh: *${p}tebakkode 1234*`);
  const feedback = codeFeedback(state.code, arg);
  state.history.push({ guess: arg, ...feedback });
  if (feedback.exact === 4) {
    store.delete(key);
    return show(ctx, '🔐 Tebak Kode', `${board()}\n\n🎉 *Kode terpecahkan!*\n${reward(ctx, Math.max(200, 1500 - state.history.length * 130))}`, [['tebakkode', '🔁 Main lagi']]);
  }
  if (state.history.length >= CODE_TRIES) {
    store.delete(key);
    return show(ctx, '🔐 Tebak Kode', `${board()}\n\nPercobaan habis. Kodenya *${state.code}*.`, [['tebakkode', '🔁 Main lagi']]);
  }
  return ctx.sendText(`${board()}\n\nSisa percobaan: ${CODE_TRIES - state.history.length}`);
}

async function playWordle(ctx, [arg = ''], p) {
  const key = playerKey(ctx);
  const store = sessions.wordle;
  const state = store.get(key);
  if (!state) {
    if (arg === 'stop') return ctx.sendText('Tidak ada game Wordle yang berjalan.');
    store.set(key, { word: pick(WORDLE_WORDS), tries: [] });
    return ctx.sendText(`*🟩 Wordle*\nTebak kata 5 huruf dalam 6 percobaan.\n\n🟩 huruf dan posisi tepat\n🟨 huruf ada, posisi salah\n⬛ huruf tidak ada\n\nTebak: *${p}wordle rumah*`);
  }
  if (arg === 'stop') {
    store.delete(key);
    return ctx.sendText(`Katanya: *${state.word.toUpperCase()}*`);
  }
  if (!/^[a-z]{5}$/.test(arg)) return ctx.sendText(`Tebakan harus 5 huruf, contoh: *${p}wordle rumah*`);
  state.tries.push(`${wordleMarks(state.word, arg)} ${arg.toUpperCase()}`);
  const board = state.tries.join('\n');
  const won = arg === state.word;
  if (!won && state.tries.length < 6) return ctx.sendText(`${board}\n\nSisa percobaan: ${6 - state.tries.length}`);
  store.delete(key);
  return show(ctx, '🟩 Wordle', `${board}\n\n${won ? `🎉 *Benar!*\n${reward(ctx, 250 * (7 - state.tries.length))}` : `Katanya: *${state.word.toUpperCase()}*`}`, [['wordle', '🔁 Main lagi']]);
}

/** Game satu soal per chat: soal baru bila belum ada, atau periksa jawaban. */
function questionGame({ store, title, command, create, prize }) {
  return async (ctx, args, p) => {
    const state = store.get(ctx.jid);
    const answer = args.join(' ').toLowerCase().trim();
    if (state && answer === 'stop') {
      store.delete(ctx.jid);
      return ctx.sendText(`Jawabannya: *${state.answer}*`);
    }
    if (state && !answer) return show(ctx, title, `${state.question}\n\nJawab: *${p}${command} <jawaban>*`);
    if (state) {
      if (answer !== state.answer) return ctx.sendText('❌ Belum tepat, coba lagi.');
      store.delete(ctx.jid);
      return show(ctx, title, `🎉 *Benar!* Jawabannya: *${state.answer}*\n${reward(ctx, prize)}`, [[command, '🔁 Soal lagi']]);
    }
    const next = store.set(ctx.jid, create());
    return show(ctx, title, `${next.question}\n\nJawab: *${p}${command} <jawaban>*\nMenyerah: *${p}${command} stop*`);
  };
}

const playAnagram = questionGame({
  store: sessions.anagram,
  title: '🔀 Anagram',
  command: 'anagram',
  prize: 400,
  create() {
    const answer = pick(ANAGRAM_WORDS);
    let letters = answer;
    for (let i = 0; i < 6 && letters === answer; i += 1) letters = shuffle(answer).join('');
    return { answer, question: `Susun huruf ini menjadi kata:\n*${letters.toUpperCase().split('').join(' ')}*\n\nPetunjuk: diawali huruf ${answer[0].toUpperCase()}` };
  }
});

const playEmoji = questionGame({
  store: sessions.emoji,
  title: '😀 Tebak Emoji',
  command: 'tebakemoji',
  prize: 400,
  create() {
    const [emoji, answer] = pick(EMOJI_QUIZ);
    return { answer, question: `${emoji}\n\nPetunjuk: ${answer.split(' ').map((word) => `${word[0].toUpperCase()}${'_'.repeat(word.length - 1)}`).join(' ')}` };
  }
});

const GAMES = {
  2048: play2048,
  c4: playConnect4, connect4: playConnect4,
  ranjau: playMines, minesweeper: playMines,
  ular: playSnake, snake: playSnake,
  hangman: playHangman,
  tebakkode: playMastermind, mastermind: playMastermind,
  wordle: playWordle,
  anagram: playAnagram,
  tebakemoji: playEmoji
};

export default {
  name: 'miniGames',
  description: 'Game ringan: 2048, c4, ranjau, ular, hangman, tebakkode, wordle, anagram, tebakemoji.',
  commands: Object.keys(GAMES),

  async onMessage(ctx, { text }) {
    const parsed = parseGroupCommand(text);
    if (!parsed || !Object.hasOwn(GAMES, parsed.cmd)) return false;
    await GAMES[parsed.cmd](ctx, parsed.args.map((arg) => arg.toLowerCase()), config.bot.prefix);
    return true;
  },

  async onButton(ctx, interaction) {
    if (!interaction.id.startsWith('mg:')) return false;
    const [name, ...args] = interaction.id.slice(3).split(' ');
    if (!Object.hasOwn(GAMES, name)) return false;
    await GAMES[name](ctx, args, config.bot.prefix);
    return true;
  }
};
