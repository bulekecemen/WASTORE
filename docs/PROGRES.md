# Progres Audit & Perbaikan WASTORE

Branch: `audit/produksi-2026-12`
Tanggal: 2026-12-31

## Tahap 1 — Baseline

| Pemeriksaan | Hasil |
| --- | --- |
| `npm ci --ignore-scripts` | exit 0 |
| `npm run check` | 1470/1470 file lulus sintaks (sebelum perbaikan); setelah perbaikan tetap lulus |
| `npm run smoke` | 191 lulus, 0 gagal |
| `npm audit` | 0 kerentanan |
| Loader plugin utama | 944 plugin termuat, 0 gagal, 169 dilewati (166 disabled + 3 NSFW default) |
| Manifest migrasi | 1113 entri: 944 aktif (943 perintah + 1 registry), 166 disabled, 3 NSFW |

Temuan dokumentasi yang belum dikonfirmasi: `MIGRASI.md` menyebut 1140 entri dan 193 nonaktif, sedangkan `plugin-manifest.json` berisi 1113 entri dan 166 nonaktif. Angka di manifest tidak diubah tanpa konfirmasi pemilik.

## Tahap 2 — Matriks & Harness

- `scripts/feature-harness.js`: socket WhatsApp tiruan, `fetch` dimock, menguji perintah utama dan entri aktif manifest (tanpa argumen, argumen contoh/salah, non-owner). Shim kosong/stub dan URL placeholder `.invalid` tidak dianggap lulus.
- Output: `docs/MATRIKS_FITUR.csv` dan `docs/HARNESS_SUMMARY.json`.
- `scripts/regression-test.js` (`npm test`): 27 tes regresi untuk bug yang diperbaiki.
- Catatan kejujuran: status **LULUS** berarti perintah merespons tanpa error dan tanpa stub/placeholder pada skenario harness; bukan bukti uji end-to-end di WhatsApp asli atau dengan API produksi.

### Ringkasan status matriks terakhir

| Status | Jumlah |
| --- | --- |
| LULUS | 980 |
| GAGAL | 49 |
| BUTUH API KEY | 37 |
| BUTUH LAYANAN EKSTERNAL | 43 |
| BELUM DIUJI | 172 |
| **Total** | **1281** |

Rincian: 168 perintah utama (167 LULUS, 1 BUTUH LAYANAN EKSTERNAL untuk `!ip` karena api.ipify.org di-mock 503) dan 944 entri migrasi aktif (813 LULUS, 49 GAGAL, 37 BUTUH API KEY, 42 BUTUH LAYANAN EKSTERNAL, 3 BELUM DIUJI) + 169 entri nonaktif (BELUM DIUJI).

GAGAL pada migrasi umumnya karena sumber masih memakai endpoint placeholder `.invalid` (tidak boleh dikarang penggantinya); 3 entri BELUM DIUJI adalah handler berbasis event/media (mis. `groupreact`, `image-tools`).

## Tahap 3 — Perbaikan per kategori

### Uang / Pembayaran / Order

- T-01: order otomatis tidak dibuat sebelum pembayaran diterima; status lunas tidak ditimpa webhook gagal terlambat; `paid_review_required` untuk nominal tidak cocok; verifikasi nominal via GET transaksi bila webhook tanpa price.
- T-02: `verifyOrderBeforeSubmit` memblokir harga naik/berubah, stok habis, produk tidak bisa dibeli sebelum `POST /v1/trx`.
- T-03/T-06: poller melanjutkan status `pending`, `cancel_requested`, `paid`, `order_uncertain`; init plugin ikut memulihkan order tertunda.
- T-07: jadibot memakai `status: PAID` + `activationPending` saat aktivasi gagal, retry aktivasi idempoten lewat polling/webhook/confirm.
- Payload order memakai harga + stok terbaru sebelum submit.
- S-06: approval manual idempoten (`approving`), cek transaksi lama sebelum POST, pulihkan `REF_ID_ALREADY_EXIST`, tolak reject saat approving.
- Bukti pembayaran manual: tolak dokumen, validasi JPG/PNG/WebP, batas 10 MB.

### Keamanan

- S-01: JID disamarkan di log, teks mentah dihapus dari log, `apiResponse` dihapus dari log error.
- `maskJid`, validasi konfigurasi startup (`src/services/configValidation.js`).
- Sesi kedaluwarsa ditangani di `manualPayment.js` dan `topup.js`.

### Stabilitas

- T-04: shutdown async (stop poller, notifier, webhook server, jadibot, socket, flush DB, release lock, timeout 8 detik).
- S-03: `flushDatabase` mengembalikan status, fsync file + direktori, salinan `.bak`, dan `getLastFlushError()`. Status uang kritis (termasuk `updateJbOrder`) memanggil `applyRecordPatch`: flush gagal → record dikembalikan ke keadaan semula dan melempar `DATABASE_FLUSH_FAILED`. Flush gagal pada approval manual membatalkan order yang baru ditambahkan dan mengembalikan status ke `waiting_approval`. `notifyOrderSuccess`, order/PAID jadibot, `deletePendingPurchase`, dan `addCreditMutation` juga rollback bila flush gagal; order sukses tidak dikirim sebelum tersimpan.
- S-02: `pluginLoader` menangani error per plugin dan melaporkan `plugins.failed`.
- S-04: notifier memakai outbox persisten `notificationOutbox` dengan idempotency key `order:<ref>:<status>:<terminal>:<hash>` / `topup:<ref>:<status>:<terminal>`. Status terkirim disimpan sebelum record order/topup diperbarui, sehingga crash setelah kirim tidak mengirim ulang update yang sama. `markNotificationSent` rollback dan melempar `DATABASE_FLUSH_FAILED` bila flush gagal; `markNotificationFailed` tidak mengubah entri yang sudah terkirim. Jaminan: **at-least-once** (crash di antara kirim dan `markNotificationSent` masih bisa mengirim ulang; didokumentasikan).
- S-05: helper `toRupiah()` dan `roundUpRupiah()` di `src/helpers.js`. Semua nominal order, invoice gateway, tagihan, kredit, dan perbandingan nominal webhook dikonversi ke integer rupiah; harga gateway pecahan ditolak (`fetchFinalOrderPrice`) dan pembulatan hanya terjadi di helper.
- R-01: `readBodyLimited` memanggil `req.destroy()` saat body melewati batas; server webhook mengirim 413 dengan `Connection: close` lalu menghancurkan request setelah respons selesai.
- R-02: `webhookEvents` tidak lagi dipotong di 1000 entri; ID disimpan dengan masa berlaku 7 hari dan dibersihkan berdasarkan waktu.
- Runtime: `touchUser` menjaga data pengguna; migrasi `giveaway` manifest diperbaiki; loader migrasi mendukung nama array dan perintah bertitik (`ganti-bot-*.jpg`).

### Fungsi & Pengalaman Pengguna

- Fallback teks untuk `sendButtons`/`sendList` saat pesan interaktif gagal.
- Pesan error harga/stok dalam Bahasa Indonesia.
- Placeholder `.invalid` di compat axios kini gagal cepat dengan pesan jelas (bukan koneksi nyata).
- `!menu`, tombol/list, migrasi giveaway, dan perintah bertitik diverifikasi di harness.

## Tes & Verifikasi Terakhir

- `npm run check`: 1473/1473 file lulus.
- `npm test`: 29 lulus, 0 gagal.
- `npm run smoke`: 191 lulus, 0 gagal.
- `npm run harness`: selesai, 1281 baris matriks ditulis ulang.

## Sisa Temuan / Belum Selesai

- S-04, S-05, S-03, R-01, R-02 sudah ditutup dengan tes regresi (lihat bagian Tahap 3).
- Kontrak API SekaliPay yang belum jelas (harga di `POST /v1/trx`, `purchase_check`, arti `price`/`amount` webhook, endpoint refund, `POST /v1/balance` pelanggan) — tidak dikarang.
- Selisih angka `MIGRASI.md` vs manifest — menunggu konfirmasi.
- Fitur migrasi dengan endpoint placeholder `.invalid`, API key pihak ketiga, atau media WhatsApp asli tidak bisa disebut berfungsi sampai endpoint/key/perangkat tersedia.

## Rollback

Semua perubahan ada di branch `audit/produksi-2026-12` dan belum di-push. Rollback: `git checkout main` (atau commit sebelum `ed8e6c6`) atau `git revert` commit perbaikan satu per satu. Tidak ada perubahan pada file `.env`, sesi WhatsApp, atau data pelanggan.
