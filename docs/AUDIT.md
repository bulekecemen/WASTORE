# AUDIT WASTORE — Tahap 1

Tanggal: 31 Desember 2026
Branch kerja: `audit/produksi-2026-12` (dibuat dari `cdb1fe1`, tidak push ke `main`)
Repo: `https://github.com/bulekecemen/WASTORE.git`

Dokumen ini hanya berisi hasil audit. Belum ada perubahan kode aplikasi.

## 1. Ringkasan eksekusi

| Langkah | Hasil |
|---|---|
| `npm ci --ignore-scripts` | Lulus, exit 0 |
| `npm audit` | 0 kerentanan (0 low, 0 moderate, 0 high, 0 critical) |
| `npm run check` | 1470/1470 file lulus cek sintaks, exit 0 |
| `npm run smoke` | 191 lulus, 0 gagal, exit 0 |
| `npm start` / `npm run dev` | Tidak dijalankan. Perintah ini membuka koneksi WhatsApp dan mengambil IP publik. Aturan audit melarang koneksi/pesan WhatsApp asli. |
| `scripts/catalog-preview.js` | Tidak dijalankan. Bukan script `package.json`, membutuhkan API key dan memanggil API SekaliPay asli. |

Lingkungan: Node `v24.22.1`, npm `11.19.1`.

Catatan smoke: stack trace `Error: URL gambar tidak diizinkan...` dari `console.error` plugin `upscale.js` muncul saat tes review 69. Itu bagian dari tes negatif dan tes tetap lulus.

## 2. Perbedaan kode dengan ringkasan prompt

- Struktur utama sesuai prompt: `src/index.js`, `src/sekalipay.js`, `src/services/paymentGateway.js`, `orderService.js`, `manualOrderService.js`, `paymentService.js`, `src/order.js`, `src/state.js`, `src/db.js`, `src/notifier.js`, `src/errors.js` ada.
- Repo lebih besar dari ringkasan: ada `src/services/jadibot/*` (bot instance berbayar), `src/services/rental.js`, `src/plugins/*` (28 plugin), dan `src/migrasi/*` (loader + katalog plugin hasil migrasi, ribuan file).
- `package.json`: nama paket `akszynowner`, versi `1.1.0`. Script hanya `start`, `dev`, `check`, `smoke`. Tidak ada `test`, `lint`, atau direktori `.github/workflows`.
- `README.md` masih menyebut `175 test` padahal smoke saat ini 191 tes, dan perintah clone masih memakai URL lama `ownerakszyn/BOTWA-AKSZYN`.
- `.env` dan `data/` tidak dilacak Git. `src/migrasi/data/` ada di disk tetapi ikut ter-ignore aturan `data/`, sehingga data statis migrasi disimpan di `src/migrasi/static/`.
- Pemeriksaan nama file sensitif di riwayat Git (`git log --all --name-only`) tidak menemukan `.env`, `auth_info*`, `sessions/`, `data/`, `*.key`, atau `*.pem` yang pernah di-commit. Pemindaian pola `sk_live_`/private key hanya menemukan data contoh di folder `data/` yang tidak dilacak dan data mock di `scripts/smoke-test.js`. Pemindaian ini tidak menjamin tidak ada rahasia dengan format lain. Jika pernah ada API key asli yang bocor lewat chat/backup, ganti key tersebut.

## 3. Temuan

Status bukti:
- **Eksekusi**: sudah dibuktikan dengan perintah/tes.
- **Kode**: terbukti dari alur kode yang dibaca, belum dibuat tes reproduksi.
- **Dugaan**: perlu verifikasi tambahan.

Tidak ada temuan berstatus Kritis yang terbukti pada HEAD ini.

### Tinggi

#### T-01 — Approve manual tidak idempoten saat proses terputus
- File: `src/services/manualOrderService.js:319-336`, `src/services/manualOrderService.js:388-412`.
- Status: Kode.
- Pemicu: owner menekan Approve; `POST /v1/trx` berhasil di gateway, lalu bot crash sebelum `db.updateManualOrder`/`db.addOrder`. Atau owner menekan Approve lagi setelah timeout yang sebenarnya sudah membuat order.
- Dampak: order sudah ada di gateway dan saldo terpotong, tetapi record manual tetap `waiting_approval`; Approve berikutnya memakai `ref_id` sama, gateway menjawab `REF_ID_ALREADY_EXIST`, dan kode hanya masuk cabang error umum. User tidak menerima hasil; owner diminta menekan Approve lagi tanpa akhir. Tidak ada pengecekan `GET /v1/trx/{ref}` sebelum `POST /v1/trx`.
- Usulan: sebelum `submitOrder`, cek transaksi dengan `ref_id` yang sama; simpan status perantara (`approving`) secara sinkron sebelum POST; tangani `REF_ID_ALREADY_EXIST` dengan mengambil transaksi lama lalu finalisasi; kunci per `ref_id` di database, bukan hanya `Set` di memori.

#### T-02 — Harga dan stok tidak dicek ulang tepat sebelum `POST /v1/trx`
- File: `src/services/paymentService.js:815-895`, `src/services/manualOrderService.js:319-336`, `src/services/orderService.js:61-89`; pengecekan hanya di `src/plugins/store.js:1280-1297`.
- Status: Kode.
- Pemicu: harga produk naik atau stok habis setelah user melihat ringkasan/membuat invoice (otomatis) atau setelah bukti manual dikirim. `purchase_check` dan harga akhir hanya diambil saat ringkasan/channel dipilih (`fetchFinalOrderPrice` di `paymentService.js:343-416`), bukan tepat sebelum order.
- Dampak: setelah uang masuk, bot tetap memanggil `/v1/trx` dengan harga lama. Bila harga gateway sudah naik, saldo reseller bisa terpotong lebih besar dari yang dibayar user, atau order gagal setelah pembayaran sudah diterima. Stok juga bisa sudah tidak tersedia.
- Usulan: fungsi tunggal `verifyOrderBeforeSubmit` yang mengambil detail item + `purchase_check` untuk quantity/nominal saat ini, membandingkan total dengan dana yang diterima, dan hanya memanggil `POST /v1/trx` bila harga dan stok valid. Jika harga naik, jangan panggil `/v1/trx`; arahkan ke `paid_but_insufficient` atau minta konfirmasi ulang.

#### T-03 — Poller pembayaran tidak dilanjutkan setelah restart untuk status selain `pending`
- File: `src/plugins/payment.js:32`, `src/services/paymentService.js:595-610`.
- Status: Kode.
- Pemicu: bot restart saat record pending berstatus `cancel_requested` (user membatalkan saat invoice masih pending), `paid` (pembayaran sudah masuk tetapi pembuatan order gagal sementara), atau `order_uncertain`.
- Dampak: `init()` hanya memanggil `ensurePoller()` bila ada record `status === 'pending'`. Setelah restart, record `cancel_requested` tidak direkonsiliasi lagi dan record `paid` tidak dicoba ulang. Notifier melewati record `purpose === 'purchase'`, jadi tidak ada pihak lain yang melanjutkan. Uang bisa menggantung tanpa order.
- Usulan: mulai poller bila ada record dengan status yang bisa dilanjutkan (`pending`, `cancel_requested`, `paid`, `order_uncertain`); proses status `cancel_requested` dan `paid` di loop; tambah backoff dan batas percobaan yang tersimpan.

#### T-04 — Order jadibot bisa berstatus PAID tanpa aktivasi
- File: `src/services/jadibot/payment.js:397-458`.
- Status: Kode.
- Pemicu: `applyPaidOrder` menulis status `PAID` dan `flushDatabase()` sebelum `manager.activate(...)`. Jika proses mati atau `manager.activate` melempar error setelah titik itu, order sudah tercatat `PAID`. Percobaan webhook/polling berikutnya melihat `order.status === 'PAID'` lalu mengembalikan `{ duplicate: true }` tanpa pernah mengaktifkan instance.
- Dampak: pelanggan sudah membayar, order tercatat lunas, tetapi masa aktif bot tidak bertambah. Tidak ada jalur pemulihan otomatis.
- Usulan: pisahkan status (`PAID_PENDING_ACTIVATION`) atau simpan flag `activationPending`; aktivasi harus idempoten memakai `orderId`; retry aktivasi saat startup/polling; jangan mengembalikan `duplicate` selama aktivasi belum selesai.

#### T-05 — Broadcast owner ikut mengirim ke grup
- File: `src/index.js:576`, `src/db.js:221-223`, `src/plugins/admin.js:214-235`.
- Status: Eksekusi (dibuktikan: `touchUser('123456789@g.us')` membuat JID grup masuk `listBroadcastUsers()`).
- Pemicu: bot menerima pesan dari grup; `handleMessage` memanggil `db.touchUser(jid)` dengan JID grup. Owner kemudian menjalankan `!broadcast confirm ...`.
- Dampak: pesan broadcast dikirim ke chat grup, bukan hanya user yang pernah menghubungi bot. Melanggar batasan README, berisiko spam dan pemblokiran nomor.
- Usulan: daftarkan user dengan `userJid` atau hanya JID pribadi; `listBroadcastUsers()` wajib menyaring `@s.whatsapp.net`/`@lid`; bersihkan entri `@g.us` lama dari database.

#### T-06 — Bukti pembayaran manual tidak divalidasi dan approval tidak mewajibkan bukti
- File: `src/plugins/manualPayment.js:29-36`, `src/services/manualOrderService.js:151-187`, `src/services/manualOrderService.js:265-284`.
- Status: Kode.
- Pemicu: user mengirim `documentMessage` tipe apa pun atau file sangat besar sebagai bukti; semua dianggap bukti. `notifyOwnerManualOrder` hanya mengunduh `imageMessage`, sehingga bukti dokumen tidak pernah dikirim/disimpan. Owner juga bisa menekan Approve saat record masih `waiting_payment` (belum ada bukti).
- Dampak: bukti palsu/tidak valid bisa lolos, memori bisa terpakai untuk file besar, dan jejak audit bukti tidak tersimpan. Approve bisa terjadi tanpa bukti.
- Usulan: terima hanya `image/jpeg`, `image/png`, `image/webp`; batasi ukuran (mis. 5–10 MB) sebelum mengunduh; tolak `documentMessage`; simpan bukti ke folder terlindungi dengan izin ketat; wajibkan `status === 'waiting_approval'` dan bukti tersimpan sebelum Approve; cek kedaluwarsa saat bukti diterima.

#### T-07 — Webhook pembayaran utama tidak mencocokkan nominal
- File: `src/services/paymentGateway.js:190-199`, `src/services/paymentService.js:760-775`.
- Status: Kode.
- Pemicu: webhook bertanda tangan valid berstatus lunas datang dengan `price`/`amount` berbeda dari tagihan tersimpan. Untuk jadibot nominal sudah diverifikasi (`src/services/jadibot/payment.js:300-327`), untuk pembelian utama tidak.
- Dampak: `processPaidRecord` hanya mengirim peringatan ke owner saat nominal berbeda, lalu tetap melanjutkan order. Kelebihan bayar tidak direkonsiliasi; nominal tidak cocok tetap dianggap lunas.
- Usulan: tolak atau tahan (`paid_amount_mismatch`) bila nominal bersih tidak sama dengan tagihan; bandingkan `price` (saldo masuk) terhadap `record.need`/harga; jika webhook tidak mengirim nominal, verifikasi lewat `GET /v1/trx/{ref_id}` sebelum memproses order.

#### T-08 — Log memuat nomor lengkap dan isi pesan pribadi
- File: `src/index.js:523`, `src/index.js:559`, `src/index.js:566`, `src/index.js:573`; `src/plugins/store.js:414,492,558,821,1234,1443`; `src/services/manualOrderService.js:211`.
- Status: Kode.
- Pemicu: setiap pesan pribadi masuk dicatat di level info sebagai `{ jid, text: rawText.slice(0, 80) }`; banyak jalur error mencatat `apiResponse: error.data` dan JID lengkap.
- Dampak: log berisi nomor telepon lengkap, data target/ID game, dan potongan isi percakapan. Melanggar aturan log aman.
- Usulan: sensor JID (`62812****789`), jangan log teks mentah, redaksi objek respons API sebelum log (hapus field sensitif), audit seluruh pemanggilan logger.

#### T-09 — Error satu plugin dapat menggagalkan seluruh startup
- File: `src/pluginLoader.js:15-29`, `src/index.js:927-962`.
- Status: Kode.
- Pemicu: satu file plugin melempar error saat `import()` atau `init()` (mis. modul hilang, data rusak).
- Dampak: `loadPlugins` menolak seluruh rangkaian, `catch` di `index.js` memanggil `process.exit(1)`. Bot tidak start karena satu plugin.
- Usulan: bungkus import dan `init` per plugin dengan `try/catch`, catat error plugin, lewati plugin tersebut, lanjutkan plugin lain. Laporkan plugin gagal ke owner.

### Sedang

#### S-01 — Cabang webhook gagal menghapus record tanpa rekonsiliasi lengkap
- File: `src/services/paymentGateway.js:202-206`.
- Status: Kode.
- Pemicu: webhook `failed`/`expired` datang untuk record pending.
- Dampak: record dihapus tanpa reset sesi user, tanpa notifikasi, dan tanpa penjagaan status final. Event `failed` yang terlambat bisa menimpa topup yang sudah `paid` dan menghapus pending yang masih diproses.
- Usulan: pakai jalur finalisasi yang sama dengan poller (`processPendingRecord`); tolak transisi mundur dari status final; kirim notifikasi; reset sesi.

#### S-02 — Graceful shutdown belum lengkap
- File: `src/index.js:914-921`.
- Status: Kode.
- Pemicu: SIGINT/SIGTERM saat bot sedang melayani order atau punya instance jadibot.
- Dampak: handler hanya flush DB, lepas lock, lalu `process.exit(0)`. Socket Baileys tidak ditutup, notifier/poller/webhook server tidak dihentikan, instance jadibot tidak dihentikan dengan rapi, dan order yang sedang diproses bisa terpotong.
- Usulan: hentikan penerimaan pesan, tunggu antrean selesai dengan batas waktu, hentikan timer/poller/notifier/server, putus socket dan instance jadibot, flush DB, lepas lock, lalu keluar.

#### S-03 — Kegagalan tulis database ditelan diam-diam
- File: `src/db.js:67-78`, `src/db.js:112-114`.
- Status: Kode.
- Pemicu: disk penuh, izin file berubah, atau rename gagal saat `flushDatabase`.
- Dampak: error hanya `console.error`; pemanggil tetap menerima status sukses dan membalas user. Status kritis bisa hilang tanpa peringatan. Tidak ada `fsync` sebelum rename.
- Usulan: laporkan kegagalan ke pemanggil/notifikasi owner, hentikan operasi uang bila penyimpanan gagal, tambah `fsync` file dan direktori, dan pertahankan salinan `.bak` terakhir.

#### S-04 — Notifikasi dapat dobel setelah crash/restart
- File: `src/notifier.js:52-64`, `src/notifier.js:98-110`.
- Status: Kode.
- Pemicu: bot mengirim update status ke user lalu crash sebelum `db.updateOrder`/`db.updateTopup` menyimpan `lastStatus` dan `notifiedAt`.
- Dampak: setelah restart, order masih pending dengan status lama dan update yang sama dikirim ulang.
- Usulan: simpan status terkirim sebelum/sesudah dengan idempotency key, atau catat outbox notifikasi dan kirim ulang dengan penanda; dokumentasikan jaminan at-least-once.

#### S-05 — Perhitungan uang memakai `Number` tanpa jaminan integer
- File: `src/order.js:214-228`, `src/services/catalogForm.js:452-455`, `src/services/paymentService.js:343-416`, `src/services/paymentGateway.js:31-40`.
- Status: Kode.
- Pemicu: API mengirim harga desimal atau total hasil perkalian/fee bukan bilangan bulat. Hanya nominal invoice yang dibulatkan naik (`Math.ceil`).
- Dampak: pembandingan `!==`, selisih, dan kredit bisa meleset karena floating point; nominal refund/order bisa tidak bulat.
- Usulan: parse rupiah ke integer (tolak pecahan atau konversi eksplisit), gunakan helper `toRupiah`, bulatkan hanya di satu tempat, dan bandingkan integer.

#### S-06 — Approve dan reject manual bisa balapan
- File: `src/services/manualOrderService.js:230-253`, `src/services/manualOrderService.js:425-460`.
- Status: Kode.
- Pemicu: owner menekan Approve dan Reject hampir bersamaan, atau reject saat approve masih menunggu API.
- Dampak: `approvingManualOrders` hanya mengunci approve; reject tidak memeriksa proses approve yang sedang berjalan. Status akhir dan pesan ke user bisa saling bertentangan.
- Usulan: satu transisi status atomik di database untuk `approve`/`reject`/`cancel`, tolak aksi kedua selama status `approving`, dan pakai kunci yang sama untuk reject.

#### S-07 — Validasi konfigurasi saat startup belum ada
- File: `src/index.js:930-938`, `config.js`.
- Status: Kode.
- Pemicu: nilai env salah (mis. `PAYMENT_TIMEOUT_MS=abc`, `PAYMENT_WEBHOOK_PORT` invalid, `LOGIN_METHOD` typo, channel tidak valid).
- Dampak: bot tetap start dengan nilai fallback/aneh; masalah baru terlihat saat transaksi atau koneksi. Hanya API key dan owner yang diberi peringatan.
- Usulan: fungsi `validateConfig()` yang gagal cepat dengan pesan Bahasa Indonesia jelas untuk nilai wajib/rentang/format; validasi path database dan port webhook.

#### S-08 — Fallback teks tidak konsisten untuk tombol/list
- File: `src/helpers.js:153-297`; `src/plugins/menu.js` (sendMenu), `src/index.js:735-780`.
- Status: Kode.
- Pemicu: perangkat menolak pesan `interactive`/native flow (error dari Baileys) atau pengguna tidak bisa membuka list.
- Dampak: `sendPaymentQr` punya fallback, tetapi `ctx.sendButtons`/`ctx.sendList`/menu tidak. Error hanya masuk log; user tidak mendapat balasan teks berisi pilihan.
- Usulan: fallback terpusat di `sendButtons`/`sendList` (kirim teks berisi nomor pilihan saat pengiriman interaktif gagal), atau wrapper plugin yang selalu mengirim teks cadangan.

#### S-09 — Sesi kedaluwarsa tidak selalu memberi pesan
- File: `src/plugins/manualPayment.js:16-18`, `src/plugins/topup.js:30-33`, `src/state.js:10-25`.
- Status: Kode.
- Pemicu: user mengirim bukti manual atau nominal top up setelah TTL sesi habis.
- Dampak: `getSession` mengembalikan `null`, plugin mengembalikan `false`, dan tidak ada balasan bahwa sesi sudah berakhir. User hanya melihat bot diam.
- Usulan: bedakan "tidak ada sesi" dan "sesi kedaluwarsa" (mis. simpan penanda kedaluwarsa singkat) lalu kirim pesan yang bisa dipahami.

#### S-10 — Kualitas proyek: lint, CI, test script, dokumentasi
- File: `package.json`, `.github/`, `README.md:350`.
- Status: Eksekusi (file/script tidak ada).
- Pemicu: perubahan kode baru tanpa pemeriksaan otomatis.
- Dampak: tidak ada lint, tidak ada CI GitHub Actions, `npm test` tidak tersedia, jumlah tes README salah (175 vs 191), URL clone README salah.
- Usulan: tambah script `test` (minimal smoke atau `node --test` untuk tes unit baru), lint ringan tanpa dependensi baru bila memungkinkan, workflow CI untuk `npm ci`, `npm run check`, `npm run smoke`, perbarui README.

### Rendah

#### R-01 — Batas ukuran body webhook tidak memutus socket
- File: `src/services/paymentGateway.js:100-114`, `src/index.js:836-846`.
- Status: Dugaan.
- Pemicu: klien mengirim body > 1 MB.
- Dampak: bot mengembalikan 413, tetapi koneksi tidak dihancurkan; klien bisa terus mengirim sampai timeout.
- Usulan: `req.destroy()` setelah melewati batas.

#### R-02 — Daftar event webhook dibatasi 1000 entri
- File: `src/db.js:487-505`.
- Status: Dugaan.
- Pemicu: lebih dari 1000 event unik; ID lama terhapus.
- Dampak: replay event lama bisa lolos dari dedupe. Saat ini dampak dibatasi karena record pending sudah dihapus/berstatus final.
- Usulan: simpan ID lebih lama atau pakai waktu kedaluwarsa yang cukup.

#### R-03 — Plugin migrasi pihak ketiga belum diaudit satu per satu
- File: `src/migrasi/**`.
- Status: Dugaan.
- Pemicu: plugin hasil migrasi memanggil jaringan/API eksternal atau menulis file.
- Dampak: belum diketahui; audit ini memprioritaskan alur uang, plugin inti, database, dan loader.
- Usulan: audit terpisah untuk plugin migrasi yang diaktifkan di produksi; jangan aktifkan plugin yang tidak dipakai.

## 4. Skenario wajib yang belum tercakup

Smoke 191 tes sudah mencakup beberapa skenario (webhook ganda, klik approve ganda, saldo kurang, tagihan kedaluwarsa, database rusak, dan lain-lain). Yang belum ada tes khusus atau belum lulus dalam skenario baru:

1. Harga naik setelah invoice dibuat — belum ada tes uang yang memblokir `/v1/trx`.
2. Restart saat order pending berstatus `paid`/`cancel_requested` — belum ada tes restart poller.
3. Bayar setelah invoice kedaluwarsa — perlu tes bahwa webhook lunas terlambat tidak membuat order jika record sudah ditutup.
4. Timeout setelah `POST /v1/trx` pada approve manual — belum ada tes pemulihan `REF_ID_ALREADY_EXIST`.
5. Non-owner mencoba approve — sudah ada di smoke, perlu dijaga saat refactor.
6. File database rusak — sudah ada mekanisme dan smoke; tetap dijaga.
7. Broadcast tidak boleh ke grup — belum ada tes.
8. Bukti manual berupa dokumen/terlalu besar — belum ada tes.
9. Webhook nominal tidak cocok — belum ada tes.
10. Plugin rusak tidak menghentikan startup — belum ada tes.

## 5. Pertanyaan kontrak API (jangan dikarang)

1. Apakah `POST /v1/trx` memakai harga dan stok terkini di server SekaliPay, atau bisa memakai harga yang dikirim bot? Jika bot harus mengirim harga, field apa namanya? Saat ini bot tidak mengirim harga di body `carts[]`.
2. Apakah `GET /v1/item/{id}` adalah sumber resmi `purchase_check`, dan apakah `purchase_check.purchasable` bisa bernilai `null` untuk produk tertentu? (Kode saat ini memperlakukan `null`/error sebagai tidak memblokir order.)
3. Untuk webhook, apakah `price` selalu ada? Apakah `amount` adalah total bayar termasuk fee dan `price` saldo masuk? Apakah gateway mengirim ulang event dengan ID sama saat retry?
4. Apakah ada endpoint refund resmi? Saat ini `SekaliPayBalanceGateway.refund()` melempar `REFUND_NOT_SUPPORTED` dan refund hanya dicatat manual oleh owner.
5. Apakah `POST /v1/balance` boleh dipakai untuk pembayaran pelanggan langsung (bukan top up saldo reseller)? README menyebut keterbatasan ini.

## 6. Rencana Tahap 2 (menunggu persetujuan)

Urutan perbaikan, setiap butir: tulis tes gagal → perbaiki → tes lulus → commit kecil.

1. **Uang inti**: T-01, T-02, T-03, T-04, T-07, S-01, S-05, S-06.
2. **Keamanan**: T-05, T-06, T-08, T-09, S-09.
3. **Keandalan**: S-02, S-03, S-04, S-07.
4. **Pengalaman pengguna**: S-08.
5. **Kualitas**: S-10, perbarui `README.md`, `.env.example`, tambah CI/lint/test, lalu jalankan ulang `npm ci`, `npm run check`, `npm run smoke`, dan tes baru.

Tidak dikerjakan sebelum ada persetujuan: perubahan kode, commit perbaikan, atau push.
