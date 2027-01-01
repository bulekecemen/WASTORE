/** Bank kata dan logika game tebak: hangman, wordle, mastermind, anagram, emoji. (Diadaptasi dari paket V10, Apache-2.0.) */
export const HANGMAN_WORDS = {
  Hewan: ['kucing', 'harimau', 'jerapah', 'kelinci', 'kambing', 'bebek', 'burung', 'buaya', 'komodo', 'orangutan', 'cicak', 'penyu'],
  Buah: ['mangga', 'jeruk', 'pisang', 'semangka', 'durian', 'rambutan', 'nanas', 'apel', 'anggur', 'salak', 'melon', 'manggis'],
  Makanan: ['rendang', 'bakso', 'gudeg', 'sate', 'soto', 'tempe', 'pempek', 'martabak', 'ketupat', 'siomay'],
  Kota: ['jakarta', 'bandung', 'surabaya', 'medan', 'makassar', 'palembang', 'semarang', 'yogyakarta', 'pontianak', 'denpasar', 'balikpapan', 'padang'],
  Benda: ['kursi', 'lemari', 'televisi', 'payung', 'kompor', 'sepatu', 'kacamata', 'dompet', 'jendela', 'kulkas', 'gitar', 'sepeda'],
  Teknologi: ['komputer', 'internet', 'aplikasi', 'server', 'program', 'laptop', 'kamera', 'router', 'database']
};

export const WORDLE_WORDS =
  'bakso bakar bantu batik benar besar bumbu cabai candi cinta damai dapur datar doyan gagah garam gelap gigih gulai hadir halus hujan impor indah jalan jambu janji jeruk kabar kaget kakak kapal karya kasih kebun kecil kursi lapar lemah lemak luwes makan malam manis masak mobil motor musim nasib nyata pagar pasar pelan pintu pohon puisi rajin ramai rapat rindu rumah sabar salju sawah sehat semut senja sunyi surat tahan tamat tanah tebal teman tidur tikus tulis udara untuk wajah warga warna yakin zaman'.split(' ');

export const ANAGRAM_WORDS = ['komputer', 'sekolah', 'bahagia', 'perpustakaan', 'indonesia', 'matahari', 'keluarga', 'petualang', 'makanan', 'telepon', 'pelangi', 'universitas', 'pesawat', 'gunung', 'kebudayaan', 'olahraga', 'internet', 'sahabat', 'kemerdekaan', 'jendela'];

// Emoji di paket aslinya rusak, jadi soalnya disusun ulang.
export const EMOJI_QUIZ = [
  ['🦁👑', 'raja hutan'], ['☔', 'payung'], ['🍚🐔', 'nasi ayam'], ['🏫', 'sekolah'], ['🌙⭐', 'malam'], ['🎣🐟', 'memancing'],
  ['🍜🌶️', 'mie pedas'], ['⛽', 'bensin'], ['☕', 'kopi'], ['🏠', 'rumah'], ['🏄🌊', 'selancar'], ['🎂🎉', 'ulang tahun'],
  ['🕌🌙', 'ramadan'], ['🏖️🧳', 'liburan'], ['🎤🎶', 'karaoke'], ['⚽🥅', 'sepak bola'], ['🌋', 'gunung berapi'], ['🍕', 'pizza'],
  ['🚑🏥', 'rumah sakit'], ['✈️👨‍✈️', 'pilot'], ['🔥🚒', 'pemadam kebakaran'], ['🐝🍯', 'madu']
];

export const maskWord = (word, guessed) => [...word].map((char) => (guessed.has(char) ? char.toUpperCase() : '_')).join(' ');
export const isSolved = (word, guessed) => [...word].every((char) => guessed.has(char));

/** Warna tebakan wordle, menangani huruf ganda dengan benar. */
export function wordleMarks(word, guess) {
  const marks = Array(word.length).fill('⬛');
  const left = [...word];
  for (let i = 0; i < word.length; i += 1) {
    if (guess[i] === word[i]) {
      marks[i] = '🟩';
      left[i] = null;
    }
  }
  for (let i = 0; i < word.length; i += 1) {
    if (marks[i] !== '⬛') continue;
    const at = left.indexOf(guess[i]);
    if (at >= 0) {
      marks[i] = '🟨';
      left[at] = null;
    }
  }
  return marks.join('');
}

/** Mastermind: jumlah angka tepat posisi, dan angka benar di posisi salah. */
export function codeFeedback(code, guess) {
  let exact = 0;
  const codeLeft = {};
  const guessLeft = {};
  for (let i = 0; i < code.length; i += 1) {
    if (code[i] === guess[i]) exact += 1;
    else {
      codeLeft[code[i]] = (codeLeft[code[i]] || 0) + 1;
      guessLeft[guess[i]] = (guessLeft[guess[i]] || 0) + 1;
    }
  }
  const partial = Object.keys(guessLeft).reduce((sum, digit) => sum + Math.min(guessLeft[digit], codeLeft[digit] || 0), 0);
  return { exact, partial };
}
