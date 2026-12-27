# WhatsApp Store Bot MD — Baileys 7 + SekaliPay

Bot toko digital WhatsApp berbasis **Baileys 7.x**, dengan menu tombol/list native flow, sistem plugin, konfigurasi terpusat di `config.js`, penyimpanan lokal, dan integrasi penuh **SekaliPay API**.

> ⚠️ **Penting:** Baileys adalah library tidak resmi untuk WhatsApp Web. Gunakan nomor bisnis/khusus, jangan nomor pribadi utama, dan patuhi ketentuan WhatsApp serta hukum yang berlaku. Untuk produksi berskala besar, gunakan **WhatsApp Cloud API** resmi atau provider resmi.

## Fitur

**Katalog & belanja**
- Menu utama dengan tombol native flow (maks. 3 quick reply) dan list (maks. 10 baris).
- Katalog per kategori dengan pagination dan pencarian `!cari <kata>`.
- Halaman detail produk: harga, stok, SKU, proses, catatan penjual.
- Favorit per user (`⭐ Favorit`), tersimpan di penyimpanan lokal.
- Cek ID akun game/e-wallet (`POST /v1/item/validate`) dengan tombol **Check ID** hanya muncul jika `validation.available = true`. Hasil validasi otomatis dipakai saat order (prefill target & zone).

**Alur order lengkap sesuai kontrak SekaliPay**
- Input dinamis mengikuti `required_fields`, `provider_meta`, dan `validation`:
  - target / User ID / link SMM,
  - `zone_id` untuk game ber-server,
  - `provider_qty` untuk open denom (validasi min/max/step),
  - nominal qty order bisa diubah (`✏️ Ubah Qty`).
- Format `note` otomatis: SMM memakai JSON `{target, opt_smm, comment_smm}`, open denom memakai JSON `{target, provider_qty, zone_id?}`, produk biasa/H2H memakai string target.
- `purchase_check` (`GET /v1/item/{id}?quantity=`) sebelum konfirmasi; hasil `purchasable: null` / error cek tidak memblokir order.
- **Stock lock** otomatis (`POST /v1/item/lock`) untuk produk berstok terbatas, `lock_token` dikirim ke transaksi, dan lock dilepas saat user membatalkan/menutup flow.
- **`ref_id` idempoten**: timeout/jaringan tidak membuat ref baru. Bot mengecek `GET /v1/trx/{ref_id}` atau memakai ref yang sama saat retry.
- Hasil order diformat per `order_process`: `auto` (lisensi + `seller_note`), `manual` (pending + notifikasi), `h2h` (SN, `dispatch_status`, unit), `smm` (`order_id`, `status`, `remain`, `refund`).
- Error API selalu diterjemahkan ke pesan ramah pengguna (tanpa stack trace / API key).

**Transaksi & saldo**
- Top up saldo: daftar channel (`on`/`off`, channel nonaktif tetap ditampilkan), validasi min/max per channel, link pembayaran + QR + masa berlaku, cek status, dan retry dengan `ref_id` yang sama.
- Riwayat order per user (`!riwayat`) dan cek status (`!trx <ref_id>`), dengan pembatasan akses: user hanya bisa melihat transaksinya sendiri, owner bisa semua.
- Notifier background: polling transaksi pending (order manual/H2H/SMM dan top up) lalu mengirim update otomatis ke user saat status/lisensi berubah.

**Admin (owner)**
- `!settings` (tanpa API key), `!stats` (laporan hari ini), `!locks` (stok lock aktif), `!leaderboard` (data disensor), `!saldo`.
- `!broadcast confirm <pesan>`: mengirim ke user yang tidak opt-out, dengan jeda antar pesan dan instruksi `!stop`.
- `!stop` untuk berhenti menerima broadcast.

**Keandalan**
- Login pairing code 8 digit atau QR, reconnect otomatis dengan backoff, sesi logout terdeteksi.
- Rate limit per user untuk mencegah spam.
- Penyimpanan JSON lokal (`data/db.json`) dengan atomic write.
- Batas aman Baileys 7: quick reply maks. 3, list maks. 10 baris, teks panjang dipecah otomatis.

## Struktur

```text
whatsapp-store-bot/
├── config.js
├── package.json
├── .env.example
├── README.md
├── docs/
│   ├── PROMPT.md
│   ├── FEATURE_DEVELOPMENT_PROMPT.md
│   └── RESEARCH.md
├── scripts/
│   ├── check.js
│   └── smoke-test.js
└── src/
    ├── index.js
    ├── helpers.js
    ├── errors.js
    ├── state.js
    ├── db.js
    ├── sekalipay.js
    ├── order.js
    ├── notifier.js
    ├── transactions-service.js
    ├── pluginLoader.js
    └── plugins/
        ├── menu.js
        ├── store.js
        ├── validation.js
        ├── topup.js
        ├── transactions.js
        ├── balance.js
        ├── admin.js
        └── example.js
```

### Tanggung jawab file

- `src/index.js`: koneksi Baileys, pairing/QR, reconnect, rate limit, routing pesan & interaksi ke plugin.
- `src/sekalipay.js`: client SekaliPay (semua endpoint + timeout + error code) dan normalisasi katalog (categories → products → variants, direct variants, flat rows).
- `src/order.js`: aturan input per produk (`getRequirements`), `buildNote`, validasi nominal/zone/target, `purchase_check`, formatter transaksi/top up.
- `src/state.js`: session percakapan dengan TTL (order, validasi, top up, cache validasi).
- `src/db.js`: penyimpanan user, favorit, order, top up, statistik.
- `src/notifier.js`: polling status pending dan notifikasi otomatis.
- `src/errors.js`: pemetaan error API ke pesan pengguna.
- `src/helpers.js`: format Rupiah/tanggal, tombol/list, ekstraksi interaksi, pemecah pesan panjang.
- `src/plugins/*.js`: fitur bot. Plugin dapat dinonaktifkan lewat flag di `config.js → features`.

## Instalasi

```bash
cd whatsapp-store-bot
npm install
cp .env.example .env
```

Isi minimal `.env`:

```env
SEKALIPAY_API_KEY=sk_live_xxx
OWNER_NUMBERS=6281234567890
LOGIN_METHOD=pairing
PAIRING_PHONE_NUMBER=6281234567890
```

Jalankan:

```bash
npm start
```

Bot menampilkan kode pairing 8 digit. Buka WhatsApp → Pengaturan → Perangkat Tertaut → Tautkan Perangkat → **Tautkan dengan nomor telepon**, lalu masukkan kode.

Untuk login QR, ubah `LOGIN_METHOD=qr`. Jika session sudah login, pairing tidak diminta lagi; hapus folder `auth_info_baileys/` untuk login ulang.

## Perintah

| Perintah | Deskripsi |
|---|---|
| `!menu` / `menu` | Menu utama |
| `!katalog` | Katalog per kategori |
| `!cari <kata>` | Cari produk |
| `!favorit` | Produk favorit |
| `!topup` | Top up saldo |
| `!riwayat` | Riwayat order |
| `!trx <ref_id>` | Cek status transaksi (user: miliknya sendiri; owner: semua) |
| `!saldo` | Cek saldo reseller (owner-only secara default) |
| `!stop` | Berhenti menerima broadcast |
| `!owner` | Kontak admin |
| `!settings` | Konfigurasi aman (owner) |
| `!stats` | Laporan hari ini (owner) |
| `!locks` | Stok lock aktif (owner) |
| `!leaderboard` | Top 10 reseller, data disensor (owner) |
| `!broadcast confirm <pesan>` | Broadcast dengan opt-out (owner) |

## Tombol dan ID

Format ID: `<fitur>:<aksi>[:id]`, contoh:

```text
menu:catalog, menu:topup, menu:favorites, menu:history, menu:home
catalog:cat:<kategori>:<halaman>, catalog:cats:<halaman>, catalog:search:<kata>:<halaman>
buy:<itemId>, view:<itemId>, fav:toggle:<itemId>
validate:<itemId>, validate:cancel
store:confirm, store:qty, store:cancel, store:back, store:skip, store:recheck
topup:create:<service>, topup:status:<refId>, topup:retry, topup:cancel, topup:channels
trx:detail:<refId>, trx:refresh:<refId>
```

ID tombol tidak bergantung pada teks tampilan dan stabil untuk routing.

## Alur order

1. User memilih kategori → produk → detail produk.
2. Opsional: tekan **Check ID** → kirim User ID → kirim Zone/Server ID (jika perlu) → nama akun & region ditampilkan dan disimpan.
3. Tekan **Beli** → bot meminta input sesuai kontrak produk (target, zone, nominal open denom, atau catatan manual).
4. Bot menampilkan ringkasan + `purchase_check`. User bisa ubah qty, konfirmasi, atau batal.
5. Saat konfirmasi: bot membuat stok lock (jika stok terbatas), membuat `ref_id`, lalu `POST /v1/trx`.
6. Hasil ditampilkan sesuai `order_process`. Untuk order pending/manual, notifier mengirim update otomatis saat selesai.
7. Jika user membatalkan atau mengetik menu di tengah flow, stok lock dilepas dan session dihapus.

## Menambah Plugin

Buat file baru di `src/plugins/nama-fitur.js`:

```js
export default {
  name: 'namaFitur',
  description: 'Deskripsi fitur',

  async onMessage(ctx, { text }) {
    if (text.trim().toLowerCase() === '!contoh') {
      await ctx.sendText('Halo dari plugin baru!');
      return true;
    }
    return false;
  },

  async onButton(ctx, interaction) {
    if (interaction.id !== 'contoh:tombol') return false;
    await ctx.sendText('Tombol ditekan.');
    return true;
  },

  async onList(ctx, interaction) {
    return false;
  }
};
```

Tambahkan flag di `config.js`:

```js
features: {
  namaFitur: true
}
```

Plugin dimuat otomatis oleh `pluginLoader` (urut nama file).

## Konfigurasi Utama

Semua pengaturan ada di `config.js` dan bisa dioverride lewat `.env` (lihat `.env.example`):

- `bot.*`, `owner.numbers`
- `features.*` (flag plugin)
- `balance.ownerOnly`
- `sekalipay.*` (baseUrl, apiKey, timeoutMs, orderPayloadStyle, cache, pageSize)
- `menu.*`, `store.*` (lock, qty, purchase check, input manual/zone/open denom)
- `notifications.*`, `rateLimit.*`, `database.file`, `logging.level`

API key tidak boleh ditulis langsung di `config.js` jika repository dibagikan. Gunakan `.env`.

## Catatan Kontrak SekaliPay

Acuan utama: dokumentasi resmi SekaliPay (lihat daftar referensi). Poin penting yang diterapkan di kode:

- `item_id` pada order, validasi, dan stock lock adalah **ID variant** dari `GET /v1/item?per_page=all`.
- `carts.*.item_id` = ID variant; `zone_id` dan `provider_qty` dikirim sebagai field cart; `lock_token` di level atas body transaksi.
- `note` open denom dan SMM berupa **JSON string**; produk biasa/H2H berupa string (maks. 50 karakter).
- `GET /v1/item/{id}?quantity=N&provider_qty=M` mengembalikan `purchase_check`; `purchasable: true` bukan reservasi stok.
- Stock lock maksimal 600 detik dan tidak diperlukan untuk produk stok tak terbatas (manual/H2H). Bot mengabaikan error `LOCK_NOT_REQUIRED`.
- Top up: `amount` pada request adalah nominal top up (di luar biaya, batas mengikuti channel). Yang dibayar user adalah field `amount` pada **respons** (total tagihan), sedangkan `price` = nominal saldo dan `fees` = biaya. Bot menampilkan ketiganya. Jika `payment_link`/`qr_link` null, bot tidak membuat ref baru; user bisa cek status dengan ref yang sama.
- Polling transaksi memakai `GET /v1/trx/{ref_id}`. Jika webhook `order.item.sent` tersedia, polling ini tetap kompatibel karena membaca status & lisensi dari detail transaksi yang sama.

Payload order memakai `carts[]` (default). Jika akun memakai payload lama, set `ORDER_PAYLOAD_STYLE=legacy`.

## Pengujian

```bash
npm run check   # cek sintaks semua file JS
npm run smoke   # 34 test alur dengan server SekaliPay tiruan (tanpa WhatsApp/jaringan)
```

Smoke test mencakup: normalisasi katalog, batas tombol/list, menu → kategori → produk, pencarian, favorit, detail produk, order auto, validasi ID + prefill, open denom (lock + JSON note + price refresh), SMM JSON note, retry validasi, ubah qty, recovery timeout dengan `ref_id` sama, cancel melepas lock, order manual + notifier, channel top up on/off, validasi nominal, top up recovery, riwayat & hak akses, saldo owner-only, broadcast opt-out, perintah admin, dan `!menu` di tengah flow.

## Keamanan & Batasan Produksi

1. Jangan commit `.env`, `auth_info_baileys/`, atau `data/` (berisi data pelanggan).
2. Saldo reseller, settings, broadcast, statistik, lock, dan leaderboard dibatasi untuk owner. Nomor owner dicocokkan juga lewat ID telepon alternatif (`senderPn`/`remoteJidAlt`) agar tetap bekerja pada chat ber-LID.
3. API key tidak pernah ditampilkan; error pengguna memakai pesan yang sudah dipetakan.
4. `!broadcast` hanya ke user yang pernah menghubungi bot dan belum memilih `!stop`.
5. Untuk volume tinggi, broadcast massal, atau kepatuhan bisnis, pindahkan pengiriman ke WhatsApp Cloud API resmi.

## Referensi

- Hasil riset & pemilihan fitur: `docs/RESEARCH.md`
- Baileys interactive messages: <https://baileys.wiki/messaging/interactive-messages>
- Baileys pairing code: <https://baileys.wiki/authentication/pairing-code>
- SekaliPay API docs: <https://sekalipay.com/api-docs>
- SekaliPay create transaction: <https://sekalipay.com/api-docs/transactions/create>
- SekaliPay stock lock: <https://sekalipay.com/api-docs/items/stock-lock>
- SekaliPay top up: <https://sekalipay.com/api-docs/balance/topup>
