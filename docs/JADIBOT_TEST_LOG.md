# Log Uji Jadibot

Uji otomatis lewat `npm run smoke` (socket WhatsApp tiruan, gateway tiruan, tanpa jaringan).
Hasil akhir: 132 test lulus, 0 gagal.

| # | Skenario | Hasil | Catatan / perbaikan |
|---|----------|-------|---------------------|
| 1 | Pairing: kode terkirim, salah/kedaluwarsa di-refresh, 5x gagal cooldown, sukses kirim konfirmasi | Lulus | Perbaikan: status instance tidak lagi ditimpa `PENDING` saat refresh kode. |
| 2 | QR: gambar terkirim, refresh 60 detik, batal 3 menit tutup socket + bersihkan resource | Lulus | - |
| 3 | Trial 24 jam sekali per nomor; nomor expired tidak dapat trial kedua | Lulus | Perbaikan bersama skenario 1 (status EXPIRED dipertahankan). |
| 4 | Webhook otomatis mengaktifkan paket; ganda/replay tidak menggandakan masa aktif; amount/order salah ditolak | Lulus | - |
| 5 | Pembayaran manual: konfirmasi mengaktifkan; tolak membatalkan dan kirim notifikasi | Lulus | - |
| 6 | Expiry: peringatan H-3/H-1; expired tutup socket + status EXPIRED; perpanjangan menumpuk; sesi tenggang pulih | Lulus | - |
| 7 | Add-on Store: belum PAID ditolak; PAID jalan; expired nonaktif tapi bot tetap jalan; data antar instance terpisah | Lulus | - |
| 8 | Owner stop: non-owner ditolak; `!stopjadibotall` konfirmasi YA menghentikan semua; `!stopjadibotuser` hanya target; data tersimpan; socket turun | Lulus | Perbaikan: sesi konfirmasi owner dibuat dengan `setSession` (sebelumnya `updateSession` tidak membuat sesi baru). |
| 9 | Isolasi: error satu instance tidak keluar ke proses utama dan tercatat di log; pesan instance tidak ke bot utama; instance lain tidak ikut mati | Lulus | Perbaikan: balasan instance dibungkus try/catch agar error kirim tidak bocor. |
| 10 | Edge: reconnect tanpa instance ganda; dua permintaan nomor sama tidak membuat dua socket; pesan sebelum siap tidak hilang; restore dari DB hanya menyambungkan yang aktif | Lulus | - |
| 11 | Pembayaran otomatis kontrak gateway: webhook tanpa `price` (hanya `amount` + fee) dicek ke gateway; nominal kurang ditolak tanpa mengunci event ID; webhook tidak masuk dipulihkan polling transaksi; respons invoice hilang dipulihkan dengan ref yang sama | Lulus | Perbaikan: ref invoice = ID order (deterministik), pemulihan saat timeout/5xx, verifikasi nominal lewat `transaction`, polling tiap `PAYMENT_POLL_INTERVAL_MS`, event webhook gagal tidak ditandai selesai. |

Belum diuji: perilaku nyata di Termux dan WhatsApp asli (pairing/QR ke server WhatsApp, webhook gateway asli, panel admin di browser). Sandbox tidak punya `PAYMENT_API_KEY`/`PAYMENT_WEBHOOK_SECRET`, jadi kontrak gateway diuji dengan server SekaliPay tiruan yang mengikuti format yang sama dengan bot utama.
