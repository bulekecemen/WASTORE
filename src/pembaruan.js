/**
 * Perbaikan per rilis, diumumkan ke pengguna saat `!maintenance off`.
 * Tambahkan entri baru di akhir dengan id lebih besar. Fitur baru tidak perlu ditulis
 * di sini karena dideteksi dari daftar perintah.
 */
export const PEMBARUAN = [
  {
    id: 1,
    perbaikan: [
      'Perintah bisa diawali . ! # $ atau / di grup maupun chat pribadi',
      'Stiker dari video besar tidak gagal lagi',
      'Perintah saat mengisi data top up dan pesanan sudah dikenali'
    ]
  },
  { id: 2, perbaikan: ['Nama pack dan pembuat sekarang tampil di stiker bot'] },
  { id: 3, perbaikan: ['Jadibot lewat scan QR sekarang tersambung sampai selesai', 'Menu jadibot memakai nama bot pemiliknya'] },
  { id: 4, perbaikan: ['QRIS paket jadibot sekarang bisa dibayar langsung dari aplikasi bank atau e-wallet'] },
  { id: 5, perbaikan: ['Fitur grup di jadibot (kick, antilink, buka tutup grup) sekarang bekerja', 'Jadwal buka tutup grup di jadibot tetap jalan setelah bot dinyalakan ulang'] },
  { id: 6, perbaikan: ['Pemilik jadibot bisa mematikan perintah, mengatur mode, pengingat sholat, dan gambar menu lewat web', 'Web bisa dibuka dengan akun Google atau kata sandi'] },
  { id: 7, perbaikan: ['Tema kartu Top Global dan batas Anti Audio HF bisa diatur per grup lewat chat atau web'] }
];
