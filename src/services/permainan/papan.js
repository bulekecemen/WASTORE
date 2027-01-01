/** Logika murni game papan: 2048, connect four, minesweeper, dan ular. (Diadaptasi dari paket V10, Apache-2.0.) */

// ---------- 2048 ----------
const rotate = (board) => board[0].map((_, col) => board.map((row) => row[col]).reverse());

function slideLeft(row) {
  const tiles = row.filter(Boolean);
  let gain = 0;
  for (let i = 0; i < tiles.length - 1; i += 1) {
    if (tiles[i] === tiles[i + 1]) {
      tiles[i] *= 2;
      gain += tiles[i];
      tiles.splice(i + 1, 1);
    }
  }
  while (tiles.length < 4) tiles.push(0);
  return { row: tiles, gain };
}

export function spawn2048(board) {
  const free = board.flatMap((row, r) => row.flatMap((value, c) => (value ? [] : [[r, c]])));
  if (!free.length) return;
  const [r, c] = free[Math.floor(Math.random() * free.length)];
  board[r][c] = Math.random() < 0.9 ? 2 : 4;
}

export function new2048() {
  const board = Array.from({ length: 4 }, () => Array(4).fill(0));
  spawn2048(board);
  spawn2048(board);
  return board;
}

/** Arah w/a/s/d. Papan diputar supaya geseran selalu ke kiri. */
export function move2048(board, direction) {
  const turns = { a: 0, s: 1, d: 2, w: 3 }[direction];
  let next = board.map((row) => [...row]);
  for (let i = 0; i < turns; i += 1) next = rotate(next);
  let gain = 0;
  next = next.map((row) => {
    const result = slideLeft(row);
    gain += result.gain;
    return result.row;
  });
  for (let i = 0; i < (4 - turns) % 4; i += 1) next = rotate(next);
  const moved = next.some((row, r) => row.some((value, c) => value !== board[r][c]));
  return { board: next, gain, moved };
}

export const canMove2048 = (board) => ['w', 'a', 's', 'd'].some((direction) => move2048(board, direction).moved);

export function render2048(board) {
  const rows = board.map((row) => row.map((value) => String(value || '·').padStart(5)).join(''));
  return ['```', ...rows, '```'].join('\n');
}

// ---------- Connect four ----------
const ROWS = 6;
const COLS = 7;
const ORDER = [3, 2, 4, 1, 5, 0, 6];
const DIRECTIONS = [[0, 1], [1, 0], [1, 1], [1, -1]];

export const newConnect4 = () => Array.from({ length: ROWS }, () => Array(COLS).fill(0));
export const canDrop = (board, col) => board[0][col] === 0;

export function dropPiece(board, col, player) {
  for (let r = ROWS - 1; r >= 0; r -= 1) {
    if (!board[r][col]) {
      board[r][col] = player;
      return r;
    }
  }
  return -1;
}

/** 0 = belum selesai, 1/2 = pemenang, 3 = seri. */
export function connect4Winner(board) {
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const player = board[r][c];
      if (!player) continue;
      for (const [dr, dc] of DIRECTIONS) {
        let length = 1;
        while (length < 4 && board[r + dr * length]?.[c + dc * length] === player) length += 1;
        if (length === 4) return player;
      }
    }
  }
  return board[0].every(Boolean) ? 3 : 0;
}

function evaluate(board) {
  let total = 0;
  for (let r = 0; r < ROWS; r += 1) total += { 0: 0, 1: -3, 2: 3 }[board[r][3]];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      for (const [dr, dc] of DIRECTIONS) {
        if (r + dr * 3 >= ROWS || c + dc * 3 < 0 || c + dc * 3 >= COLS) continue;
        const cells = [0, 1, 2, 3].map((k) => board[r + dr * k][c + dc * k]);
        const mine = cells.filter((cell) => cell === 2).length;
        const theirs = cells.filter((cell) => cell === 1).length;
        if (mine && theirs) continue;
        total += [0, 0, 3, 8, 1000][mine] - [0, 0, 2, 9, 0][theirs];
      }
    }
  }
  return total;
}

function minimax(board, depth, alpha, beta, maximizing) {
  const winner = connect4Winner(board);
  if (winner === 2) return 1e6 + depth;
  if (winner === 1) return -1e6 - depth;
  if (winner === 3 || depth === 0) return evaluate(board);
  let best = maximizing ? -Infinity : Infinity;
  for (const col of ORDER) {
    if (!canDrop(board, col)) continue;
    const row = dropPiece(board, col, maximizing ? 2 : 1);
    const value = minimax(board, depth - 1, alpha, beta, !maximizing);
    board[row][col] = 0;
    if (maximizing) {
      best = Math.max(best, value);
      alpha = Math.max(alpha, best);
    } else {
      best = Math.min(best, value);
      beta = Math.min(beta, best);
    }
    if (alpha >= beta) break;
  }
  return best;
}

export function connect4BotMove(board, depth) {
  let best = -Infinity;
  let choice = ORDER.find((col) => canDrop(board, col));
  for (const col of ORDER) {
    if (!canDrop(board, col)) continue;
    const row = dropPiece(board, col, 2);
    const value = minimax(board, depth - 1, -Infinity, Infinity, false);
    board[row][col] = 0;
    if (value > best) {
      best = value;
      choice = col;
    }
  }
  return choice;
}

export const renderConnect4 = (board) =>
  ['1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣', ...board.map((row) => row.map((cell) => ['⚪', '🔴', '🟡'][cell]).join(''))].join('\n');

// ---------- Minesweeper ----------
const LETTERS = 'ABCDEFGH';

function neighbours(row, col, size) {
  const out = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      if ((dr || dc) && row + dr >= 0 && row + dr < size && col + dc >= 0 && col + dc < size) out.push([row + dr, col + dc]);
    }
  }
  return out;
}

export function newMines({ size, mines }) {
  const grid = () => Array.from({ length: size }, () => Array(size).fill(false));
  return { size, mines, planted: false, open: grid(), flag: grid(), mine: grid() };
}

// Ranjau ditanam setelah kotak pertama dibuka supaya langkah pertama selalu aman.
function plant(state, row, col) {
  const { size, mines } = state;
  const safe = new Set([[row, col], ...neighbours(row, col, size)].map(String));
  const cells = Array.from({ length: size * size }, (_, i) => [Math.floor(i / size), i % size]).filter((cell) => !safe.has(String(cell)));
  for (let i = cells.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  for (const [r, c] of cells.slice(0, mines)) state.mine[r][c] = true;
  state.planted = true;
}

const mineCount = (state, row, col) => neighbours(row, col, state.size).filter(([r, c]) => state.mine[r][c]).length;

/** Buka kotak. Mengembalikan 'boom', 'menang', atau ''. */
export function openMine(state, row, col) {
  if (!state.planted) plant(state, row, col);
  if (state.mine[row][col]) {
    state.open[row][col] = true;
    return 'boom';
  }
  const stack = [[row, col]];
  while (stack.length) {
    const [r, c] = stack.pop();
    if (state.open[r][c] || state.flag[r][c]) continue;
    state.open[r][c] = true;
    if (mineCount(state, r, c) === 0) stack.push(...neighbours(r, c, state.size));
  }
  return state.open.flat().filter(Boolean).length === state.size ** 2 - state.mines ? 'menang' : '';
}

export function parseCell(value, size) {
  const text = String(value || '').toUpperCase();
  const match = text.match(/^([A-H])(\d)$/) || text.match(/^(\d)([A-H])$/);
  if (!match) return null;
  const [letter, digit] = /\d/.test(match[1]) ? [match[2], match[1]] : [match[1], match[2]];
  const col = LETTERS.indexOf(letter);
  const row = Number(digit) - 1;
  return col < size && row >= 0 && row < size ? [row, col] : null;
}

export function renderMines(state, reveal = false) {
  const rows = state.open.map((line, r) => {
    const cells = line.map((opened, c) => {
      if (reveal && state.mine[r][c]) return opened ? '✹' : '*';
      if (opened) return String(mineCount(state, r, c) || '·');
      return state.flag[r][c] ? 'F' : '■';
    });
    return `${r + 1} ${cells.join(' ')}`;
  });
  return ['```', `  ${LETTERS.slice(0, state.size).split('').join(' ')}`, ...rows, '```'].join('\n');
}

// ---------- Ular ----------
const SNAKE_SIZE = 8;
const STEP = { w: [-1, 0], s: [1, 0], a: [0, -1], d: [0, 1] };
const OPPOSITE = { w: 's', s: 'w', a: 'd', d: 'a' };

function placeApple(state) {
  const taken = new Set(state.body.map(String));
  const free = Array.from({ length: SNAKE_SIZE ** 2 }, (_, i) => [Math.floor(i / SNAKE_SIZE), i % SNAKE_SIZE]).filter((cell) => !taken.has(String(cell)));
  state.apple = free.length ? free[Math.floor(Math.random() * free.length)] : null;
}

export function newSnake() {
  const state = { body: [[3, 4], [3, 3], [3, 2]], direction: 'd', score: 0, apple: null };
  placeApple(state);
  return state;
}

/** Jalankan satu langkah. Mengembalikan alasan game selesai, atau ''. */
export function stepSnake(state, input) {
  const direction = input === OPPOSITE[state.direction] ? state.direction : input;
  state.direction = direction;
  const head = [state.body[0][0] + STEP[direction][0], state.body[0][1] + STEP[direction][1]];
  if (head.some((value) => value < 0 || value >= SNAKE_SIZE)) return 'Menabrak dinding';
  const grow = state.apple && String(head) === String(state.apple);
  const tail = grow ? state.body : state.body.slice(0, -1);
  if (tail.some((cell) => String(cell) === String(head))) return 'Menabrak badan sendiri';
  state.body = [head, ...tail];
  if (grow) {
    state.score += 1;
    placeApple(state);
    if (!state.apple) return 'Papan penuh, kamu hebat';
  }
  return '';
}

export function renderSnake(state) {
  const grid = Array.from({ length: SNAKE_SIZE }, () => Array(SNAKE_SIZE).fill('⬛'));
  if (state.apple) grid[state.apple[0]][state.apple[1]] = '🍎';
  state.body.forEach(([r, c], index) => {
    grid[r][c] = index ? '🟩' : '🟢';
  });
  return grid.map((row) => row.join('')).join('\n');
}
