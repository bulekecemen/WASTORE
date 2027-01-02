/**
 * Perintah owner hasil migrasi yang boleh dipakai pemilik jadibot di botnya sendiri: hanya yang
 * menyentuh profil bot itu, grup yang diikutinya, atau data pemain di bot itu. Selain daftar ini
 * ditolak, karena perintah owner lain bisa membaca berkas server atau mengganggu bot utama.
 * Tambahkan nama baru hanya bila kodenya tidak memakai fs, proses, kunci API, atau data bot lain.
 */
export const IZIN_PEMILIK_JADIBOT = new Set([
  'setname', 'setpp', 'delpp', 'join', 'leave', 'editmsg',
  'addkoin', 'delkoin', 'addexp', 'delexp', 'addlevel', 'dellevel', 'addenergi', 'delenergi', 'addenergiall', 'resetlevel', 'ceklimit', 'clearspouse', 'listdaftar'
]);

/** Menu owner yang tampil di jadibot. Menu lain (bot utama, JPM, admin toko) disembunyikan. */
export const jadibotOwnerCommands = (group) => (group.key === 'channel' ? group.commands : group.key === 'owner' ? group.commands.filter((entry) => IZIN_PEMILIK_JADIBOT.has(entry.cmd)) : []);
