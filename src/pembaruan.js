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

/**
 * Fitur baru untuk lonceng notifikasi di web. Hanya fitur yang bisa dipakai pengguna,
 * bukan perbaikan atau perubahan kode. Tambahkan di akhir; tampil selama 30 hari.
 */
export const FITUR_BARU = [
  { id: 'sholat', tanggal: '2027-01-02', judul: 'Pengingat waktu sholat', isi: 'Bot mengingatkan grup 5 menit sebelum waktu sholat. Atur di Bot, Pengaturan, Jadwal sholat.' },
  { id: 'top-global', tanggal: '2027-01-02', judul: 'Kartu Top Global', isi: 'Ketik !topglobal level, !topglobal koin, atau !topglobal chat. Tema kartunya bisa dipilih di tiap grup.' },
  { id: 'anti-audio-hf', tanggal: '2027-01-02', judul: 'Anti Audio HF', isi: 'Hapus voice note dan stiker bersuara yang melengking tajam. Nyalakan di Grup, Penjaga grup.' },
  { id: 'daftar-akun', tanggal: '2027-01-02', judul: 'Masuk dengan username atau email', isi: 'Isi nama, username, email, dan kata sandi di Akun, Profil. Setelah itu bisa masuk tanpa menunggu kode WhatsApp.' },
  { id: 'grup-lengkap', tanggal: '2027-01-02', judul: 'Setelan grup makin lengkap di web', isi: 'Saring kata, situs yang boleh, batas peringatan, kode negara, dan vote kick bisa diatur di Grup, Penjaga grup.' },
  { id: 'store-topup', tanggal: '2027-01-02', judul: 'Store Topup di web', isi: 'Top up game, pulsa, dan produk lain langsung dari menu Toko. Bayar dengan QRIS, hasilnya dikirim ke WhatsApp.' },
  { id: 'dua-langkah', tanggal: '2027-01-02', judul: 'Verifikasi dua langkah', isi: 'Lindungi akunmu dengan kode WhatsApp setelah kata sandi. Nyalakan di Akun, Profil.' },
  { id: 'ai-gambar-video', tanggal: '2027-01-02', judul: 'AI, gambar, dan video baru di bot', isi: 'Coba !gemini, !flux, !aivideo, !veo, !suara, dan !deepl. Ada juga !fakewa untuk stiker chat WhatsApp.' },
  { id: 'dokumen', tanggal: '2027-01-02', judul: 'Baca QR dan olah PDF', isi: 'Balas foto QR dengan !bacaqr, ambil teks dengan !bacapdf, ubah foto jadi PDF dengan !topdf, dan satukan dengan !gabungpdf.' },
  { id: 'andalan-grup', tanggal: '2027-01-02', judul: 'Patungan, acara, dan Wrapped grup', isi: 'Bagi tagihan dengan !patungan, undang teman dengan !acara, dan lihat rangkuman grup dengan !wrapped. Butuh diingatkan? Ketik !ingatkan besok jam 7 bayar listrik.' }
];
