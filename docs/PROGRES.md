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
- `scripts/regression-test.js` (`npm test`): 17 tes regresi untuk bug yang diperbaiki.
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
- S-03: `flushDatabase` mengembalikan status, fsync file + direktori, salinan `.bak`, dan `getLastFlushError()`.
- S-02: `pluginLoader` menangani error per plugin dan melaporkan `plugins.failed`.
- Runtime: `touchUser` menjaga data pengguna; migrasi `giveaway` manifest diperbaiki; loader migrasi mendukung nama array dan perintah bertitik (`ganti-bot-*.jpg`).

### Fungsi & Pengalaman Pengguna

- Fallback teks untuk `sendButtons`/`sendList` saat pesan interaktif gagal.
- Pesan error harga/stok dalam Bahasa Indonesia.
- Placeholder `.invalid` di compat axios kini gagal cepat dengan pesan jelas (bukan koneksi nyata).
- `!menu`, tombol/list, migrasi giveaway, dan perintah bertitik diverifikasi di harness.

## Tes & Verifikasi Terakhir

- `npm run check`: lulus.
- `npm test`: 17 lulus, 0 gagal.
- `npm run smoke`: 191 lulus, 0 gagal.
- `npm run harness`: selesai, 1281 baris matriks ditulis ulang.

## Sisa Temuan / Belum Selesai

- S-04: notifikasi dobel setelah crash (dedup belum persisten) — belum diperbaiki.
- S-05: perhitungan uang sebagian masih memakai float — belum diperbaiki menyeluruh.
- S-03 lanjutan: pemanggil kritikal belum semuanya mewajibkan gagal saat flush gagal.
- R-01: body limit webhook belum memanggil `req.destroy()`.
- R-02: batas event webhook belum diubah.
- Kontrak API SekaliPay yang belum jelas (harga di `POST /v1/trx`, `purchase_check`, arti `price`/`amount` webhook, endpoint refund, `POST /v1/balance` pelanggan) — tidak dikarang.
- Selisih angka `MIGRASI.md` vs manifest — menunggu konfirmasi.
- Fitur migrasi dengan endpoint placeholder `.invalid`, API key pihak ketiga, atau media WhatsApp asli tidak bisa disebut berfungsi sampai endpoint/key/perangkat tersedia.

## Rollback

Semua perubahan ada di branch `audit/produksi-2026-12` dan belum di-push. Rollback: `git checkout main` (atau commit sebelum `ed8e6c6`) atau `git revert` commit perbaikan satu per satu. Tidak ada perubahan pada file `.env`, sesi WhatsApp, atau data pelanggan.
