# Alur Pembayaran Otomatis & Manual

Dokumen ini merangkum implementasi alur pembayaran di bot sesuai spesifikasi
pembayaran SekaliPay (reseller).

## Mode pembayaran

| Mode | Strategi | Ringkasan |
|---|---|---|
| Otomatis | `customer_topup` (selalu) | Pilih channel QRIS/e-wallet → `POST /v1/balance` → tampilkan gambar QR/link → polling `GET /v1/trx/{ref_id}` → setelah lunas dan `price` cukup, `POST /v1/trx` dibuat otomatis. Order tidak pernah dibuat sebelum pembayaran diterima. |
| Manual | - | Instruksi pembayaran → user kirim bukti → owner Approve/Reject. Approve memproses order jika `MANUAL_DEDUCT_AFTER_APPROVAL=true`. |

Pembayaran otomatis selalu menunggu pembayaran QRIS/e-wallet lebih dulu. Tidak ada lagi order langsung yang memotong saldo reseller sebelum user membayar.

## Form dinamis

- Sumber field: `required_fields`, `provider_meta`, `validation`, `order_process`.
- Pemetaan: `note`/`target`/`customer_id`/`phone`/`number` → tujuan; `zone_id`/`server_id` → server; `provider_qty`/`amount`/`nominal` → nominal open denom; `opt_smm`, `comment_smm` → opsi SMM; field lain → field tambahan.
- Field wajib tidak bisa dilewati. Field opsional bisa diketik `skip` atau tombol ⏭️.
- `note` SMM berupa JSON `{target, opt_smm, comment_smm}`; open denom `{target, provider_qty, zone_id?}`; produk lain string target.
- Postpaid (`order_process` postpaid/bill/tagihan): `POST /v1/trx/inquiry`, tampilkan nama/periode/total/biaya admin/berlaku, lalu order dengan `inquiry_token`.

## Tombol

```text
pay:auto, pay:manual, order:cancel
payment:channel:<service>, payment:check:<topupRefId>, payment:retry, payment:addinvoice, payment:resume
admin:approve:<orderRefId>, admin:reject:<orderRefId>
```

## State

`src/state.js` (`order:<jid>`) menyimpan langkah:
`target/zone/provider_qty/opt_smm/comment_smm/field:*` → `confirm` →
`select_topup_channel` / `customer_topup_channel` → `topup_waiting` →
`manual_waiting_payment` → `manual_waiting_approval` → `submitting` →
`paid_but_insufficient` / `order_uncertain`.

Order manual dan tagihan pending disimpan di `data/db.json`
(`manualOrders`, `pendingPurchases`) agar bisa dilanjutkan setelah restart.

## Polling & status

- Interval awal `PAYMENT_POLL_INTERVAL_MS` (default 5 detik), naik max 10 detik.
- Berhenti saat `paid`/`completed`/`failed`/`canceled`/`refunded`/`expired` atau melewati `expired_at`/`PAYMENT_POLL_TIMEOUT_MS`.
- Selalu memakai `ref_id` yang sama saat retry; bila timeout saat membuat order, bot cek `GET /v1/trx/{ref_id}` dulu.
- Owner bisa cek manual dengan `!checkpayment <ref_id>`; jika lunas, order pending langsung dilanjutkan.

## Konfigurasi (.env)

Lihat `.env.example`: `CUSTOMER_TOPUP_*`,
`MANUAL_DEDUCT_AFTER_APPROVAL`, `MANUAL_PAYMENT_INSTRUCTIONS`,
`PAYMENT_POLL_INTERVAL_MS`, `PAYMENT_POLL_TIMEOUT_MS`, dan lainnya.

## Batasan yang perlu dikonfirmasi ke API

- `POST /v1/balance` adalah top up saldo reseller, bukan checkout produk. Untuk pembayaran pelanggan langsung tanpa top up, perlu payment gateway terpisah.
- Request `amount` ke `POST /v1/balance` = nominal top up (saldo) di luar biaya, yaitu harga order atau kekurangannya. Biaya channel ditambahkan otomatis oleh SekaliPay. Respons: `amount` = total tagihan yang dibayar, `price` = saldo masuk, `fees` = biaya.
- Produk open denom: total order = `provider_qty` + harga produk di katalog (biaya/admin produk). Bila API sudah mengembalikan harga total (>= nominal), harga itu yang dipakai.
- `qr_link` dikirim sebagai gambar header bila berupa URL gambar; bila null dan ada `payment_link`/`payment_url`, bot membuat QR PNG dari link tersebut memakai `qrcode-generator` (JS murni, tanpa canvas/modul native) lewat `src/services/qrImage.js`. QR, detail tagihan, dan tombol (Buka Link / Batal / Bantuan) dikirim dalam satu pesan agar tidak dianggap spam.
