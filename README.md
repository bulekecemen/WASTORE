# AKSZYN MD

Bot toko digital WhatsApp berbasis **Baileys 7.x** dengan menu tombol/list native flow, sistem plugin, penyimpanan lokal, dan integrasi payment gateway.

> ⚠️ **Penting:** Baileys adalah library tidak resmi untuk WhatsApp Web. Gunakan nomor bisnis atau nomor khusus bot. Jangan pakai nomor pribadi utama. Patuhi ketentuan WhatsApp dan hukum yang berlaku. Untuk produksi berskala besar, gunakan **WhatsApp Cloud API** resmi atau provider resmi.

## Fitur

**Katalog dan belanja**
- Menu utama berupa card info dengan list berhalaman (8 baris + navigasi, maks 10 baris per pesan). Isinya: Belanja, Pembayaran, satu baris per kategori fitur, lalu Bantuan. Kategori diatur di `FEATURE_GROUPS` (`src/plugins/menu.js`); satu perintah hanya ada di satu kategori. Nomor owner disamarkan kecuali `MENU_SHOW_OWNER_NUMBER=true`.
- **`!menuv2`**: kartu bergambar (status, total fitur, lama aktif, jam, tips, dan cuaca bila `MENU_KOTA` diisi), lalu satu list berisi semua kategori. Kategori juga bisa dibuka dengan nomornya: `!menu1`, `!menu2`, dst.
- **Struk bergambar** (`features.receipt`): dikirim otomatis sekali saat order selesai, dan bisa diminta lagi lewat `!struk [ref_id]` atau tombol 🧾 Struk di detail transaksi. Data akun, lisensi, SN, dan nomor tujuan tidak pernah tampil di struk. Butuh paket opsional `@napi-rs/canvas`; tanpa paket itu `!struk` mengirim teks.
- Menu per kategori bisa dibuka lewat list atau diketik (`!menuai` atau `!menu ai`): `!menuai`, `!menudownload`, `!menusearch`, `!menustalk`, `!menusticker`, `!menumusik`, `!menutools`, `!menuinfo`, `!menuanime`, `!menugame`, `!menurpg`, `!menufun`, `!menucek`, `!menuuser`, `!menugroup`, `!menudonasi`, `!menujadibot`. Khusus owner: `!menuowner`, `!menuchannel`, `!menujpm`, `!menuadmin` (tidak tampil dan ditolak untuk selain owner). Daftar perintah grup tidak dikirim otomatis; buka lewat **Menu Grup** di menu utama atau `!menugroup`. Menu Grup berupa list berisi 7 bagian (`!menugroup member`, `grup`, `keamanan`, `sanksi`, `sambutan`, `acara`, `lainnya`); `!menugroup teks` menampilkan semuanya.
- Semua perintah menerima prefix `. ! # $ /` (termasuk di chat pribadi) dan prefix bot dari `BOT_PREFIX`.
- Katalog: layar pertama menampilkan **daftar kategori** (Game, Pulsa, Paket Data, E-Wallet, Voucher, SMM, Tagihan/PLN, Lainnya). Kategori Game → daftar game populer dulu (PUBG Mobile, Mobile Legends, Free Fire, dll) lalu game lain alfabetis → **pilih region dulu** (selalu tampil jika game punya data region, hanya region yang punya produk yang ditampilkan, Indonesia di atas) → daftar produk khusus region itu. Region tanpa produk menampilkan pesan belum tersedia. Game tanpa data region langsung ke produk. Kategori lain → daftar layanan/produk → varian. Game populer hanya urutan; game yang tidak ada di API tidak ditampilkan. Alias kategori dan urutan diatur di `config.catalog` (`categoryOrder`, `categoryAliases`, `categoryLabels`, `popularGames`, `popularLimit`, `pageSize`). Ada halaman dan pencarian `!cari <kata>`.
- Halaman detail produk: harga, stok, SKU, proses, dan catatan penjual.
- Favorit per user (`⭐ Favorit`), tersimpan di penyimpanan lokal.
- Cek ID akun game/e-wallet (`POST /v1/item/validate`). Tombol **Check ID** hanya muncul jika `validation.available = true`. Hasil validasi dipakai otomatis saat order.

**Pembayaran otomatis & manual**
- Setelah data order lengkap, user memilih **⚡ Otomatis** atau **🧑‍💼 Manual**.
- Otomatis: bot selalu membuat invoice `POST /v1/balance` lewat abstraksi `PaymentGateway` (`src/services/paymentGateway.js`), menampilkan gambar QR/link, lalu polling status dengan `ref_id` yang sama. Order **tidak dibuat sebelum pembayaran lunas**. Setelah lunas dan `price` cukup, order dibuat otomatis. Jika `price` masuk kurang dari harga order, order tidak dibuat; status `paid_but_insufficient` dan user ditawari tagihan tambahan atau eskalasi ke owner. Webhook opsional (`PAYMENT_WEBHOOK_ENABLED=true`) memakai verifikasi signature HMAC-SHA256 dan idempotency per event ID.
- Batal saat invoice masih pending: record tidak dihapus, status menjadi `cancel_requested` dan tetap dipolling. Jika ternyata sudah dibayar, order diproses atau dieskalasi ke owner.
- Manual: bot mengirim instruksi pembayaran, user mengirim bukti transfer, owner menerima notifikasi dengan tombol **✅ Approve** / **❌ Reject**. Approve memproses order dan memotong saldo jika `MANUAL_DEDUCT_AFTER_APPROVAL=true`; Reject tidak memotong saldo dan melepas lock.
- Order `postpaid` (PLN/BPJS/tagihan) memakai `POST /v1/trx/inquiry` lalu order dikirim dengan `inquiry_token`.

**Alur order**
- Input dinamis mengikuti `required_fields`, `provider_meta`, dan `validation`: target/User ID/link SMM, `zone_id`, `provider_qty` untuk open denom, opsi/komentar SMM, dan field tambahan dari katalog. Field wajib tidak bisa di-skip; field opsional bisa diketik `skip`.
- Format `note` otomatis: SMM memakai JSON `{target, opt_smm, comment_smm}`, open denom memakai JSON `{target, provider_qty, zone_id?}`, produk biasa/H2H memakai string target.
- `purchase_check` (`GET /v1/item/{id}?quantity=`) sebelum konfirmasi. Hasil `purchasable: null` atau error cek tidak memblokir order.
- **Stock lock** otomatis (`POST /v1/item/lock`) untuk produk berstok terbatas. `lock_token` dikirim ke transaksi dan dilepas saat user membatalkan atau menutup flow.
- **`ref_id` idempoten**: timeout atau gangguan jaringan tidak membuat ref baru. Bot memakai ref yang sama saat retry.
- Hasil order diformat per `order_process`: `auto` (lisensi + `seller_note`), `manual` (pending + notifikasi), `h2h` (SN, `dispatch_status`, unit), `smm` (`order_id`, `status`, `remain`, `refund`).
- Error API diterjemahkan ke pesan yang ramah pengguna, tanpa stack trace atau API key.

**Transaksi dan saldo**
- Top up saldo: daftar channel (`on`/`off`), validasi min/max per channel, link pembayaran + QR + masa berlaku, cek status, dan retry dengan `ref_id` yang sama.
- Riwayat order per user (`!riwayat`) dan cek status (`!trx <ref_id>`). User hanya bisa melihat transaksinya sendiri; owner bisa melihat semua.
- Notifier background: polling transaksi pending (order manual/H2H/SMM dan top up), lalu mengirim update otomatis ke user saat status atau lisensi berubah.

**Fitur tambahan**
- RVO (Read View Once): reply pesan view once (foto, video, atau audio) lalu ketik `!rvo` (atau `rvo`). Bot mengunduh media itu dan mengirim ulang sebagai media biasa tanpa flag view once. Bisa dinonaktifkan lewat `features.rvo = false`.
  - Cara kerja: sebelum konek, bot menambal `proto.ClientPayload.encode` agar terlihat sebagai klien Android (tanpa `webInfo`). Dengan begitu WhatsApp mengirim media view once ke bot, lalu bot menyimpannya ke cache dan bisa membukanya lewat `!rvo`.
  - Setelah update kode ini, restart bot. Bila login atau pesan gagal, hapus folder session lalu pair ulang.
  - Bila WhatsApp tetap menahan media (bot hanya menerima penanda kosong `key.isViewOnce`), `!rvo` akan memberi tahu bahwa media hanya ada di HP utama.

### Fitur Grup (akszyn)

Bot sekarang memproses pesan grup. Setelan disimpan per grup di `data/db.json` (bagian `groups`).
Semua fitur penjaga dan welcome/goodbye nonaktif sampai admin grup mengaktifkannya.

- **groupAdmin** (`features.groupAdmin`): `!kick`, `!add`, `!promote`, `!demote`, `!tagall`, `!hidetag`/`!ht`, `!linkgc`, `!resetlinkgc`, `!open [durasi]`, `!close [durasi]`, `!groupinfo`, `!listadmin`, `!setnamegc`, `!setdeskgc`, `!setppgc`, `!getppgc`, `!poll <tanya> | opsi1 | opsi2`. Timer `!open 30m` / `!close 1h` membuka/menutup grup lalu otomatis kembali setelah durasi (maks 7 hari). Timer disimpan di database dan dipulihkan setelah bot restart.
- **groupGuard** (`features.groupGuard`): `!antilink`, `!antitoxic`, `!antisticker`, `!antidocument`, `!antimedia` (on/off), `!addtoxic`, `!deltoxic`, `!listtoxic`, `!warn`, `!listwarn`, `!resetwarn`, `!setmaxwarn`, `!slowmode on 30|onlycommand 30|off`, `!afk <alasan>`. Pelanggaran dihapus, diberi warning, dan di-kick saat mencapai batas warning (bila bot admin).
- **groupWelcome** (`features.groupWelcome`): `!welcome on|off|set <teks>|reset`, `!goodbye on|off|set <teks>|reset`, `!setrulesgrup`, `!rulesgrup`, `!resetrulesgrup`. Placeholder: `{name}`, `{group}`, `{desc}`.
- **Kartu welcome**: `!welcome on` dan `!goodbye on` mengirim kartu bergambar (foto profil, nomor, nama grup, jumlah member) dengan teks sebagai caption. Matikan gambarnya dengan `!welcome gambar off`. Butuh paket opsional `@napi-rs/canvas`; bila tidak terpasang, atau lebih dari 3 member masuk sekaligus, bot mengirim teks saja.
- **groupTools** (`features.groupTools`): `!addcmd <nama> <isi>`, `!delcmd <nama>`, `!listcmd` (perintah buatan grup, maks 30, dipicu dengan prefix + nama), `!addnote <nama> <isi>`, `!note <nama>`, `!delnote <nama>`, `!listnote`, `!mute @user [durasi]`, `!unmute @user`, `!listmute`, `!antidelete on/off`, `!antiedit on/off`, `!tagadmin <pesan>`, `!ephemeral off|1d|7d|90d`, `!pin`/`!unpin` (reply pesan), `!listreq`, `!acc <nomor|all>`, `!tolakreq <nomor|all>`, `!giveaway <hadiah> | <durasi> | [pemenang]`, `!ikut`, `!gapeserta`, `!gaend`, `!gabatal`, `!absen [keterangan]`, `!listabsen`, `!resetabsen`. Durasi: `30s`, `10m`, `2h`, `1d`. Mute member dihapus otomatis pesannya oleh `groupGuard`. Fitur ephemeral, pin, dan permintaan gabung butuh bot admin grup.
- **groupExtra** (`features.groupExtra`), semuanya nonaktif sampai admin menyalakannya: `!antifake on/off/kode 62 60`, `!antikudeta on/off`, `!antispam on/off`, `!antitagsw on/off`, `!antijudol on/off`, `!antiaudiohf on/off/batas -18/riwayat` (butuh FFmpeg; memeriksa nada di atas 6 kHz pada voice note dan stiker bersuara), `!autosticker on/off`, `!notifgrup on/off`, `!autoreply add <kata> | <balasan>`, `!votekick on/off/batal/@user` (5 suara dalam 10 menit), `!undi [jumlah]`, `!cekmember`, `!teswelcome`, `!tesgoodbye`, `!swgc <teks>` (status grup).
- Batas warning default `GROUP_MAX_WARN` (3). Slowmode 5-600 detik. Admin grup dan owner tidak terkena filter/slowmode.
- Prefix perintah grup: `. ! # $ /`. Bot harus admin grup untuk kick/add/promote/demote/link/ubah info grup.

**Admin (owner)**
- `!settings`, `!stats`, `!locks`, `!leaderboard`, dan `!saldo`.
- `!broadcast confirm <pesan>`: kirim ke user yang tidak opt-out, dengan jeda antar pesan.
- `!stop` untuk berhenti menerima broadcast.
- **ownerTools** (`features.ownerTools`): `!mode [public|self]` (mode Pribadi hanya melayani owner, disimpan di database), `!setbio <teks>`, `!plugins` (daftar plugin aktif).
- **jpm** (`features.jpm`): `!jpm <teks>` atau reply media dengan `!jpm <caption>` untuk kirim ke semua grup, `!jpmtag <teks>` untuk menandai semua member, `!jpmlist` untuk melihat grup dan jeda, `!jpmstop` untuk berhenti. Jeda default 4000 ms (`JPM_DELAY_MS`, min 1500 ms), batas grup `JPM_MAX_GROUPS` (200), batas tag `JPM_MAX_TAG_MEMBERS` (1000), media maks 16 MB. Hanya owner.
- JPM tambahan: `!jpmht <teks>` (tag tanpa daftar nama), `!autojpm on <menit> | <teks>` (minimal 60 menit), `!blacklistjpm add/del` di dalam grup, `!setdelayjpm <2-60 detik>`.
- **botAccess** (`features.botAccess`): `!ban`, `!unban`, `!listban`, `!maintenance on [pesan]/off` (seluruh bot), `!maintenance sticker on/off` (satu fitur), `!maintenance menu sticker on/off` (satu menu). Saat selesai, bot mengumumkan perbaikan dan fitur baru ke chat yang tadi menerima pesan maintenance; `!maintenance off semua` ke semua grup, `!maintenance catat <teks>` menambah daftar perbaikan (daftar per rilis ada di `src/pembaruan.js`), `!onlygc on/off`, `!onlypc on/off`, `!anticulik on/off` (bot keluar dari grup yang tidak berisi owner), `!listgrup`, `!autoreadsw on/off`.
- Jadibot tambahan: pemilik bot memakai `!jadibotplan`, `!stopjadibot`, `!startjadibot`, `!bataljadibot`, `!setnamajadibot <nama>`; owner memakai `!listjadibotaktif` dan `!stopdandeletejadibot <nomor>`.
- **channel** (`features.channel`): `!chinfo <link saluran>` (semua user), `!setch <link|off>` untuk menyimpan saluran tujuan, `!chfollow`, `!chunfollow`, `!chmute`, `!chunmute`, `!chcreate <nama>`, `!chname [link] <nama baru>`, `!chdesc [link] <deskripsi>` (khusus owner). Memakai API newsletter Baileys 7.3.1.

**Hiburan dan media tanpa API key**
- **miniGames**: `!2048`, `!c4`, `!ranjau`, `!ular`, `!hangman`, `!tebakkode`, `!wordle`, `!anagram`, `!tebakemoji`. Hadiahnya koin, tanpa taruhan.
- **audioEffects** (butuh ffmpeg): `!efekaudio` menampilkan semua efek; ada juga `!pitch` dan `!potongaudio`.
- **textSticker** (butuh ffmpeg dan `@napi-rs/canvas`): `!brat`, `!brathitam`, `!brathijau`, `!bratvid`, `!bratpink`, `!bratrb`, `!attp`.
- **characterSticker**: teks di papan karakter (`!bratanime`, `!bratpatrick`, `!bratgojo`, dan lainnya; tambah `vid` untuk versi bergerak, mis. `!bratgojovid`), `!qc [warna] <teks>`, `!smemevid`, `!tempelstiker`, `!kuncistiker`. Gambar karakter diunduh sekali lalu disimpan di `data/template-stiker`.
- **stickerPacks**: `!tostickerpack <nama>` dari foto yang baru dikirim, `!stly` (Sticker.ly), `!fstik` (Telegram), dan `!pinpack` mencari pack online.
- **soundSticker** (butuh ffmpeg): `!stikeraudio` membuat stiker bersuara dari foto, stiker, atau video (suara maksimal 29 detik).
- **profile**: `!profil`, `!podium level/koin`, `!topglobal level/koin/chat` (kartu juara dari semua grup bot itu), `!temajuara kota/api/hutan/emas/komik` (admin grup), `!referral [kode]`. **profileLookup**: `!wastalk`, `!mcavatar`, `!stalkgd`. **report**: `!lapor`, `!runtime`, `!cekid`.

**Antiban dan sewa**
- **Antiban**: semua pesan keluar lewat antrean per chat dengan jeda acak (`ANTIBAN_MIN_DELAY_MS`–`ANTIBAN_MAX_DELAY_MS`, default 1200–3200 ms), batas total per menit (`ANTIBAN_PER_MINUTE`, default 20), batas chat pribadi per menit (`ANTIBAN_PER_USER_PER_MINUTE`, default 10), dan batas chat grup per menit (`ANTIBAN_PER_CHAT_PER_MINUTE`, default 10). Saat batas penuh, pesan menunggu slot berikutnya dan tidak dibuang. Pesan alur order dan pembayaran (sesi order/top up/validasi, notifikasi pembayaran, dan update status order) dikirim langsung tanpa antrean agar tidak tertunda atau terblokir. Matikan dengan `ANTIBAN_ENABLED=false`.
- **Jadibot** (`features.jadibot`): `!jadibot` membuka menu jadi bot (Trial Gratis dan paket bot di baris atas, lalu Pairing Code, QR Code, Unlock Fitur Store, Status Bot Saya, Bantuan). Menu bot jadibot memakai format dan daftar fitur yang sama dengan menu bot utama: kartu info + `BOT INSTANCE`, list berhalaman (8 baris + navigasi, maks 10 baris), dan sublist fitur berhalaman dari `FEATURE_GROUPS`. Menu instance berisi baris toko bot itu (Katalog Toko, Stok, Bantuan, dan untuk pemilik: Daftar Produk, Order Toko) lalu semua baris menu bot utama. Setelah list menu instance terkirim, bot mengirim teks daftar kategori menu. Baris bot utama di menu instance ikut menjalankan aksinya di bot instance (mis. Bantuan, Katalog, daftar fitur); fitur khusus bot utama menampilkan panduan perintah. `!jadibot` juga bisa dipakai dari chat bot instance: menu dan alur pairing/QR/trial/order berjalan dengan manager yang sama, sedangkan perintah owner bot utama (`!listjadibot`, `!stopjadibotall`, `!stopjadibotuser`, `!startjadibotuser`, `!jadibotconfirm`, `!jadibotreject`) dan konfirmasi bukti manual tetap hanya untuk owner bot utama (bukti dikirim ke chat bot utama). Setiap nomor bot punya folder sesi `sessions/jadibot/<nomor-bot>`, socket, listener, antrean, dan prefix sendiri; pesan instance hanya diproses instance itu. Nomor bot target selalu diminta lebih dulu (pairing, QR, maupun beli paket/add-on) dan dipakai sebagai kunci instance serta nama folder sesi; satu pemilik boleh punya beberapa nomor bot. Trial gratis 24 jam dipilih manual, tidak otomatis (default sekali per nomor bot; `JADIBOT_TRIAL_SCOPE=owner` untuk sekali per pemilik). Paket bawaan 1 Minggu (7 hari), 2 Minggu (14 hari), 3 Minggu (21 hari), dan 1 Bulan (30 hari) (`JADIBOT_PLANS`). Saat nomor bot dikirim untuk pairing/QR, bot mengirim daftar pilihan Trial dan paket dulu; pairing/QR dimulai setelah user memilih. Setelah nomor tertaut, Trial langsung aktif bila yang dipilih Trial, sedangkan paket berbayar mengirim tombol bayar. Nomor yang tertaut tetapi belum memilih paket selama 15 menit ditutup dan sesinya diarsipkan. Pembayaran otomatis paket dan add-on masuk ke gateway bot utama (`PAYMENT_API_KEY`; tanpa key itu hanya transfer manual yang ditawarkan): invoice dibuat dengan ref = ID order, status dicek lewat webhook (`PAYMENT_WEBHOOK_ENABLED=true`, `PAYMENT_WEBHOOK_SECRET`, `PAYMENT_WEBHOOK_*`; idempoten, nominal dicek ke gateway) dan polling transaksi tiap beberapa detik sebagai cadangan bila webhook tidak masuk dan pembayaran manual dikonfirmasi owner (`!jadibotconfirm <id>` / `!jadibotreject <id>` atau panel admin). Bukti transfer manual (gambar JPG/PNG/WEBP atau PDF, maks 5 MB) disimpan di `data/jadibot-proof/` dengan permission ketat, ditulis sinkron ke database, dan diteruskan ke semua nomor owner. Setelah media bukti, owner juga menerima tombol **✅ Konfirmasi** / **❌ Tolak** (`jb:confirm:<id>` / `jb:reject:<id>`); perintah teks `!jadibotconfirm <id>` dan `!jadibotreject <id>` tetap berlaku. `<id>` boleh huruf kecil/besar, boleh dibalas dari pesan bukti, dan tanpa ID bot memakai order manual PENDING terbaru yang sudah punya bukti; di chat pribadi perintah tanpa prefix `!` juga diterima. Konfirmasi ulang order yang sudah PAID aman (idempoten), dan bila aktivasi nomor gagal order dikembalikan ke PENDING agar bisa dikonfirmasi ulang. Bukti media tanpa sesi (mis. setelah bot restart) dicari lewat order manual PENDING milik pengirim yang belum punya bukti. Konfirmasi manual ditolak bila file bukti belum ada. Setelah order manual dikonfirmasi, nomor bot langsung berstatus aktif. Bila nomor itu belum tertaut, user cukup membuka Pairing Code atau QR Code lalu mengirim nomornya: bot memakai paket yang sudah aktif dan langsung memulai pairing/QR tanpa meminta pilih paket lagi. Nomor yang sudah aktif dan sudah tertaut tetap ditolak bila mencoba pairing ulang. Order PENDING yang lewat 24 jam ditandai EXPIRED. Perubahan status penting (order baru, PAID, konfirmasi/tolak, stop, expired) langsung ditulis sinkron ke `data/db.json`. Add-on Store (`JADIBOT_STORE_PRICE`, default Rp20.000/30 hari) membuka fitur toko di nomor instance: perintah publik `!store`, `!checkout`, `!stok`; perintah pemilik (hanya nomor pemilik atau pesan dari perangkat bot) `!tambahproduk`, `!editproduk`, `!hapusproduk`, `!daftarproduk`, `!setkategori`, `!setgambar <id>` (kirim/balas gambar), `!orderlist`, `!orderdone <id>`, `!orderbatal <id>`; data produk terpisah per instance. Checkout mengunci stok sementara (qty 1–100), mencatat pembeli, dan memberi tahu pemilik instance. Perintah owner: `!stopjadibotall [hapus]` (konfirmasi YA; jumlah target diambil dari manager), `!stopjadibotuser <nomor>`, `!listjadibot`, `!startjadibotuser <nomor>`; setiap penghentian mencatat `stoppedAt`, `stoppedBy`, `stopReason`. Sesi diarsipkan terenkripsi (AES-256-GCM) saat instance nonaktif/expired dan dihapus setelah 3 hari (`JADIBOT_ARCHIVE_GRACE_DAYS`). Log per instance di `logs/jadibot/<nomor>.log`. Panel admin opsional lewat `JADIBOT_ADMIN_PORT` + `JADIBOT_ADMIN_TOKEN` (bind default `127.0.0.1`, ubah `JADIBOT_ADMIN_HOST` hanya bila perlu): login lewat form (cookie HttpOnly) atau header `x-admin-token`, token tidak diterima di query string, form memakai nonce CSRF, percobaan login gagal dibatasi, dan panel menampilkan bukti pembayaran hanya untuk pemegang token. Untuk produksi, akses panel lewat reverse proxy HTTPS dan jangan ekspor port ke internet tanpa token kuat.
- **Sewa bot** (`features.rental`): `!sewabot` (info dan daftar paket), `!donatur`, `!listdonatur`, `!listsewa`, `!addsewa <paket|durasi> [nama]` (paket: `harian`, `mingguan`, `bulanan`, `3bulan`, `permanen`, atau durasi seperti `30d`), `!delsewa`, dan `!sewamode [on|off]` (owner). `SEWAMODE=true` mengaktifkan mode sewa sejak start; saat aktif, bot hanya melayani grup yang punya sewa aktif (owner tetap dilayani). `SEWA_AUTO_LEAVE=true` membuat bot keluar otomatis dari grup saat sewa habis. Paket bisa diganti lewat `SEWA_PLANS` (JSON array).

**Keandalan**
- Login pairing code 8 digit atau QR, reconnect otomatis dengan backoff, dan deteksi sesi logout.
- Semua menu memakai bingkai dan gambar header yang sama gayanya dengan menu utama. `assets/menu.jpg` (`MENU_IMAGE`) untuk menu utama, toko, dan menu umum; `assets/menu-2.jpg` (`MENU_IMAGE_2`) untuk menu game, hiburan, grup, dan owner. Ganti file atau alamatnya di `.env`; kosongkan `MENU_IMAGE` untuk menu tanpa gambar.
- Rate limit per user untuk mencegah spam.
- Penyimpanan JSON lokal (`data/db.json`) dengan atomic write.
- Batas aman Baileys 7: quick reply maks. 3, list maks. 10 baris, teks panjang dipecah otomatis.

## Backup & Restore

**Cadangan ke WhatsApp owner.** `!backup` mengirim isi `data/` (user, pembeli, pesanan, pengaturan) sebagai `.tar.gz` ke chat pribadi owner pertama. `!backup otomatis on` mengirimnya setiap hari, jadi datanya tetap ada walaupun VPS hilang. Untuk memulihkan: matikan server bot, unggah berkasnya di Files panel, **Unarchive**, lalu Start. `.env`, sesi WhatsApp, dan `jadibot.key` tidak ikut; isi ulang `.env` dan tautkan ulang bot, atau pakai arsip lengkap dari bagian Pindah VPS.

Folder `data/` tidak masuk Git. Salin berkas ini ke luar folder proyek secara berkala:

- `data/db.json` — data pelanggan, riwayat order, saldo pending, dan instance jadibot. Salinannya juga ada di `backups/` (10 terakhir).
- `data/jadibot.key` — kunci AES-256-GCM untuk membuka arsip sesi jadibot. Simpan terpisah dari database dan jangan dibagikan. Tanpa kunci ini arsip sesi tidak bisa didekripsi.
- `sessions/` dan `auth_info_baileys/` — sesi bot dan instance jadibot.

Cara restore: hentikan bot, salin berkas backup ke lokasi asalnya, lalu jalankan lagi. `data/bot.lock` boleh dihapus bila bot berhenti mendadak. Bila `data/db.json` rusak, bot menyalin file ke `data/db.json.corrupt-<waktu>` lalu berhenti agar data tidak tertimpa; perbaiki file atau pulihkan dari backup sebelum start.

## Kebutuhan

- Node.js **22.18 atau lebih baru** (dibutuhkan dependency Baileys 7.3.1)
- npm
- Akun payment gateway dengan API key
- Nomor WhatsApp khusus untuk bot

## Instalasi

```bash
git clone https://github.com/bulekecemen/Akszyn-MD.git
cd Akszyn-MD
npm install
cp .env.example .env
```

Isi minimal `.env`:

```env
PAYMENT_API_KEY=xxx
OWNER_NUMBERS=6281234567890
LOGIN_METHOD=pairing
PAIRING_PHONE_NUMBER=6281234567890
```

Jalankan bot:

```bash
npm start
```

Bot menampilkan kode pairing 8 digit. Buka WhatsApp → **Pengaturan** → **Perangkat Tertaut** → **Tautkan Perangkat** → **Tautkan dengan nomor telepon**, lalu masukkan kode.

Untuk login QR, ubah `LOGIN_METHOD=qr`. Jika sesi sudah login, pairing tidak diminta lagi. Hapus folder `auth_info_baileys/` untuk login ulang.

### Menjalankan di VPS (Ubuntu/Debian)

Pasang Node.js 22.18 atau lebih baru, lalu `sudo apt install git ffmpeg`. Ikuti langkah Instalasi di atas. Agar bot tetap hidup dan menyala lagi setelah error atau restart:

```bash
sudo npm install -g pm2
pm2 start src/index.js --name akszyn
pm2 save
pm2 startup
```

Jalankan `npm start` sekali dulu sampai pairing selesai sebelum memakai pm2. Jangan menjalankan nomor bot yang sama di Termux dan VPS bersamaan.

### Patungan, acara, pengingat, dan Wrapped

| Perintah | Kegunaan |
| --- | --- |
| `!patungan 150000 futsal @budi @ani` | Bagi tagihan, lalu `sudah`, `lunas`, `cek`, `tagih`, `batal`. `!patungan qris` memasang QRIS sendiri |
| `!acara Futsal sabtu jam 7 malam di GOR` | Undangan acara WhatsApp, lalu `list` dan `batal` (admin) |
| `!ingatkan besok jam 7 bayar listrik` | Pengingat sekali atau berulang, lalu `list`, `hapus`, `zona` |
| `!wrapped`, `!wrapped bulan`, `!wrapped aku` | Rangkuman grup bergambar. Yang dicatat hanya jumlah, bukan isi pesan |

### Cloudflare Turnstile dan logo web

Kunci Turnstile diisi di Panel Admin, Keamanan, dan baru dipakai setelah lolos uji di halaman itu. Kuncinya disimpan di `data/turnstile.key`. Bila terkunci, hapus berkas itu; tidak perlu menyalakan ulang bot. Logo untuk tab browser, layar utama HP, dan pratinjau link diganti di Panel Admin, Tampilan.

Untuk halaman login **panel Pterodactyl** (bukan web bot), jalankan `pterodactyl/pasang-turnstile.sh` di VPS panel sebagai root. Skrip ini mendukung panel 1.x dan 2.x dengan Nginx dan PHP-FPM, tidak mengubah kode panel, dan bisa dihapus dengan argumen `hapus`.

### QR dan PDF

`!bacaqr` membaca QR dan menampilkan penerima QRIS, `!bacapdf` mengambil teks PDF, `!topdf` mengubah foto yang baru dikirim menjadi PDF, dan `!gabungpdf` menyatukan beberapa PDF. Semuanya diproses di bot sendiri dengan paket `qr`, `unpdf`, dan `@cantoo/pdf-lib`.

### Fitur AI lewat API Diezy

Isi `DIEZY_API_KEY` di `.env`, lalu nyalakan ulang bot. Tanpa kunci, perintahnya tidak tampil. Jangan menaruh kuncinya di kode, karena repo ini publik.

| Perintah | Kegunaan |
| --- | --- |
| `!gemini`, `!atomesus`, `!deepseek` | Tanya AI, juga dengan membalas pesan |
| `!flux [9:16] deskripsi` | Gambar AI |
| `!aivideo [16:9] deskripsi` | Video AI |
| `!veo gerakan`, `!gerakfoto` | Foto yang dibalas menjadi video |
| `!removebg` | Hapus latar foto |
| `!deepl en teks`, `!suara teks` | Terjemahan dan teks jadi suara |
| `!fakewa teks` atau `!fakewa nama \| nomor \| teks` | Stiker chat WhatsApp tiruan |

`!deepseek` dan `!removebg` memakai versi lama bila API ini gagal. Foto untuk AI disajikan dari web bot selama 10 menit (`src/services/mediaSementara.js`); bila web belum memakai HTTPS, fotonya diunggah ke catbox.moe.

### Panel web AkszynStore

Panel web tempat orang masuk, menjadikan nomornya bot, dan mengatur semuanya tanpa mengetik perintah. Isi di `.env` lalu nyalakan ulang bot (di panel Pterodactyl langsung aktif):

```env
JADIBOT_WEB=1
JADIBOT_WEB_PORT=8080
# Opsional
JADIBOT_WEB_URL=https://bot.domain.com
```

Halaman depan ada di `/` (`src/web/depan.html`, `depan.css`, `depan.js`) dan panelnya di `/app`. Warna, kecepatan, dan ukuran maskot diatur lewat variabel di awal `depan.css`; kalimat maskot ada di atribut `data-ucap`. Alamat lama seperti `/#/masuk` diteruskan otomatis.

| Kelompok | Halaman |
| --- | --- |
| Beranda | Karcis bot: status, kuota, dan sisa masa aktif; pemakaian 7 hari |
| Bot | Kendali (nyalakan, hentikan, putuskan, catatan), Perintah, Gambar menu, Pengaturan (layanan, nama dan watermark, gaya menu, jadwal sholat, pesan, cadangan, reset), Larangan, Buat bot |
| Grup | Penjaga grup, Siaran status, Sewa grup, Reaksi saluran |
| Toko | Store Topup, Paket bot, Fitur Store, Tagihan dan voucher |
| Akun | Profil (termasuk sakelar Efek gerak), Semua bot, API |
| Admin | Panel Admin, hanya untuk owner dan admin |

Nomor di `OWNER_NUMBERS` langsung mendapat **bot utama** di Beranda tanpa membuat bot: pemakaian, perintah, gambar menu, mode, larangan, penjaga grup, sewa, siaran, dan jadwal sholat. Setelannya sama dengan perintah owner di chat (`!ban`, `!anticall`, `!onlygc`, `!addsewa`, dan lainnya). Status mengetik, lihat status, anti culik, dan mode sewa ada di Pengaturan; maintenance dan cadangan harian ada di Panel Admin. Nama, tanda perintah, dan watermark bot utama tetap diatur di panel server. Admin yang bukan owner tidak mendapat bot utama.

**Store Topup.** Menjual katalog yang sama dengan toko di chat bot utama, dengan harga yang sama. Harga jual = harga penyedia + keuntungan (bawaan 5%), diatur owner di Panel Admin, Harga & Voucher (`src/services/hargaJual.js`). Selisihnya tetap di saldo penyedia. Halamannya muncul bila `PAYMENT_API_KEY` terisi. Pembeli memilih produk, mengisi tujuan, lalu membayar QRIS; pesanan dibuat otomatis setelah lunas dan hasilnya dikirim ke WhatsApp. Tagihan pascabayar tetap lewat chat. Pesanan lunas yang gagal di penyedia mengabari pembeli beserta alasannya, dan bisa diproses ulang owner tanpa menagih lagi (`src/services/pesananGagal.js`); gangguan sementara dicoba sendiri sampai 6 jam. Owner melihat semua pesanan bermasalah beserta jawaban asli penyedia di Panel Admin, Pembayaran. Kodenya di `src/services/jadibot/webTopup.js`. Logo produk memakai ikon resmi aplikasinya di App Store: server mengambilnya sekali dan menyimpannya di `data/logo` (`src/services/logoProduk.js`). Owner bisa mengganti gambar di halaman produknya. Yang belum punya logo memakai gambar dari `src/web/gambarProduk.js`.

Maskot bot ronda memanjat tali di tepi kiri dan kanan layar, di panel dan halaman depan (`src/web/pemanjat.js`, `pemanjat.css`). Disentuh sekali ia menegur, disentuh lagi ia jatuh. Saat mode gelap di panel, ia menyenteri tautan dan tombol yang ditekan. Ia tidak menghalangi tombol, menyingkir saat mengetik, dan berhenti lewat "Matikan animasi" di bawah halaman. Sapaan tiap menu ada di `SAPAAN` pada `app.js` dan `landing.js`.

**Pembayaran Casaku.** Panel Admin, Pembayaran, Pembayaran Casaku mengganti QRIS penyedia dengan QRIS milik owner lewat [Casaku](https://casaku.id/docs), untuk Store Topup (web dan chat), paket jadibot, dan Fitur Store. Isi License Key, ID QRIS, aplikasi penerima, dan Webhook Secret, lalu tempel `https://domainmu/webhook/bayar` di Casaku. Uangnya masuk ke aplikasi owner, jadi saldo penyedia harus diisi sendiri: bila saldonya kurang, Casaku gagal dihubungi, atau HP pendeteksinya mati, pembeli otomatis memakai QRIS penyedia dan owner dikabari. Pesanan yang terlanjur dibayar diproses otomatis setelah saldo terisi. Kuncinya ada di `data/casaku.key` dan tidak ikut cadangan. Kodenya di `src/services/casaku.js`.

**Webhook status pesanan.** Panel Admin, Pembayaran, Pasang otomatis memasang `https://domainmu/webhook/pesanan` di akun penyedia lewat API, membuat kuncinya, lalu mengirim uji coba. Setelah itu status pesanan (selesai, batal, kode terkirim) langsung diperiksa saat ada kabar; pemeriksaan berkala tetap berjalan sebagai cadangan. Pembayaran QRIS tetap dicek berkala karena tidak ada webhook-nya. Kodenya di `src/services/webhookPesanan.js`.

**Keamanan.** Panel Admin, Keamanan menampilkan skor dari 10 pemeriksaan (acuan OWASP Top 10:2025) yang dibaca dari keadaan server, serta catatan masuk 50 kejadian terakhir. Sepuluh kali gagal masuk dalam 10 menit mengirim peringatan ke WhatsApp owner, dan owner atau admin dikabari bila akunnya masuk dari perangkat baru. Verifikasi dua langkah (kata sandi lalu kode WhatsApp) dinyalakan per akun di Profil. Library yang terpasang dicocokkan dengan daftar celah npm sehari sekali, dan setiap cadangan dibuka ulang sebelum dikirim. Kodenya di `src/services/jadibot/webKeamanan.js`.

**Hak pemilik jadibot.** Penyewa menjadi owner hanya di botnya sendiri: pengaturan di web, grup, profil bot, dan data pemain di bot itu. Perintah owner yang menyentuh server atau bot utama (`!getfile`, `!exec`, `!backup`, `!maintenance`, JPM, dan lainnya) ditolak di jadibot. Daftar yang diizinkan ada di `src/services/jadibot/izinPemilik.js`; perintah owner baru otomatis tertutup sampai ditambahkan di sana.

Lonceng di kanan atas berisi fitur baru (`FITUR_BARU` di `src/pembaruan.js`), maintenance yang sedang aktif (`!maintenance on`), dan pengumuman dari Panel Admin. Perbaikan kecil dan catatan commit tidak ditampilkan.
| Belum tersedia | Music & Canvas, Store Menu (Pterodactyl), AI Agent |

Panel berjalan di proses yang sama dengan bot dan memakai database yang sama (`data/db.json`), jadi `!jadibot` di chat dan panel selalu sinkron dan cukup satu port. Berkas tampilannya ada di `src/web/`, servernya di `src/services/jadibot/web*.js`.

**Cara masuk.** Kode OTP WhatsApp, kata sandi (dengan username, email, atau nomor), atau Google. Pendaftaran meminta nama, username, nomor WhatsApp aktif, email, dan kata sandi; nomornya dibuktikan dengan kode OTP, sedangkan email hanya dicatat dan tidak dibuktikan. Masuk dengan kode WhatsApp hanya untuk nomor yang sudah punya akun; nomor owner selalu bisa. Panel Admin terbuka untuk nomor di `OWNER_NUMBERS`, yang ditampilkan di Console saat bot menyala (`👑 Nomor owner`). Lupa kata sandi juga memakai kode OTP. Akun Google baru diminta menghubungkan nomor WhatsApp sekali, karena pemilik bot dikenali dari nomornya. Sesi berlaku 7 hari dan tetap ada setelah bot dinyalakan ulang.

**Mengaktifkan login Google.**

1. Buka [Google Cloud Console](https://console.cloud.google.com/), buat project, lalu isi **OAuth consent screen** (jenis External, lalu Publish).
2. **Credentials → Create credentials → OAuth client ID → Web application**.
3. Di **Authorized redirect URIs** isi `https://bot.domain.com/auth/google/balik` dengan domain webmu. Google menolak alamat IP dan `http`.
4. Salin **Client ID** ke `GOOGLE_CLIENT_ID` (`GOOGLE_CLIENT_SECRET` boleh dikosongkan), pastikan `JADIBOT_WEB_URL` berisi domain yang sama, lalu nyalakan ulang bot.

**API.** Token dibuat di Profil. `GET /api/v1/bot` untuk daftar bot dan `POST /api/v1/kirim` untuk mengirim teks, paling banyak 20 permintaan per menit.

Pengunjung masuk dengan kode OTP yang dikirim bot utama ke WhatsApp-nya, memberi nama bot, memilih trial atau paket, lalu menautkan nomor dengan kode 8 digit atau QR. Di halaman yang sama ia bisa mengganti nama, menghentikan, menyalakan, dan membeli paket (QRIS otomatis lewat gateway bot utama, atau transfer manual dengan bukti yang diteruskan ke owner). Datanya sama dengan `!jadibot`.

- **Nama dan watermark**: menu jadibot selalu memakai nama pilihan pemiliknya (`!setnamajadibot <nama>` atau lewat web). Saat trial, footer menu dan watermark stiker tetap milik bot utama (`BOT_NAME`, `BOT_FOOTER`); dengan paket berbayar keduanya ikut nama bot itu.
- **Pterodactyl**: web aktif sendiri di port server tanpa `.env`, juga bila webhook pembayaran aktif di port yang sama. Buka `http://ip-panel:port`. Matikan dengan `JADIBOT_WEB=0`.
- **Domain di VPS panel (Nginx)**: arahkan DNS subdomain ke VPS, lalu jalankan `bash <(curl -fsSL https://raw.githubusercontent.com/bulekecemen/Akszyn-MD/main/scripts/pasang-domain.sh)` sebagai root. Setelah owner masuk ke web lewat alamat HTTPS itu, alamatnya muncul di menu `!jadibot`.
- **VPS**: pasang reverse proxy HTTPS (Caddy atau Nginx) ke port web. Tanpa HTTPS, kode masuk bisa disadap di jaringan yang sama.
- **Termux**: dari HP yang sama buka `http://localhost:8080`. Untuk umum perlu tunnel HTTPS, misalnya `pkg install cloudflared` lalu `cloudflared tunnel --url http://localhost:8080`.
- **Batas**: OTP berlaku 5 menit, 5 kali coba, dan dibatasi per nomor, per alamat, serta keseluruhan; satu akun paling banyak 5 nomor bot, dan `JADIBOT_MAX_INSTANCES` tetap berlaku.

### Menyimpan data di MySQL

Bawaannya semua data ada di `data/db.json`. Isi `MYSQL_URL` supaya data juga disimpan di MySQL/MariaDB: akun web, pengguna, bot, paket, pesanan, pengaturan grup, dan data permainan. Data lama dipindahkan otomatis saat pertama kali tersambung.

- **Di VPS panel Pterodactyl**, jalankan ini sebagai root. Skripnya membuat database terpisah, menulis `MYSQL_URL` ke `.env` bot, dan tidak membuka MySQL ke internet: `bash <(curl -fsSL https://raw.githubusercontent.com/bulekecemen/Akszyn-MD/main/scripts/pasang-mysql.sh)`
- **Kalau panel punya tab Databases**, buat database di sana lalu salin **JDBC Connection String** ke `MYSQL_URL`. Alamat `127.0.0.1` tidak bisa dijangkau dari dalam server bot.

Isinya bisa dilihat di phpMyAdmin lewat tampilan `akun_web`, `pengguna_bot`, `bot`, `pembelian_paket`, dan `pesanan_toko`. Mengubah data langsung di sana tidak memengaruhi bot yang sedang berjalan; ubah lewat Panel Admin. Bila MySQL mati, bot tetap berjalan dari berkas lokal dan menyamakan datanya lagi sendiri. Bila berkas lokal hilang, data dipulihkan dari MySQL. Sesi WhatsApp dan kunci enkripsi tidak ikut disimpan di sana.

### Pindah VPS

Yang harus ikut pindah: `.env`, `data/`, `sessions/`, dan `auth_info_baileys/`. Kode bot tidak perlu disalin.

1. Matikan server bot lama (**Stop**) dan biarkan mati. Dua bot dengan sesi yang sama saling mengeluarkan dari WhatsApp.
2. Di tab **Files** server lama, pilih keempatnya, **Archive**, lalu unduh.
3. Buat server baru dari egg yang sama. Setelah pemasangan selesai, jangan dinyalakan dulu: unggah arsipnya, lalu **Unarchive**.
4. Di VPS baru, arahkan DNS subdomain ke IP baru, nyalakan bot, lalu jalankan `scripts/pasang-domain.sh` dan `scripts/pasang-mysql.sh`. Database baru terisi otomatis dari `data/`.

Arsip itu berisi kata sandi, sesi WhatsApp, dan data pembeli. Simpan sendiri dan hapus setelah selesai.

### Menjalankan di panel Pterodactyl

1. Admin panel: **Nests → Import Egg**, pilih `pterodactyl/egg-akszyn-md.json`.
2. Buat server dengan egg **AKSZYN MD**: RAM minimal 1 GB dan disk minimal 2 GB.
3. Di tab **Startup**, isi *Nomor bot* dan *Nomor owner*, lalu tekan **Start**. Kode pairing muncul di Console.

`scripts/panel.js` memperbarui bot dari GitHub saat start dan tiap 6 jam (ubah di tab Startup). Versi yang gagal dipasang dikembalikan ke versi sebelumnya, dan file bot yang Anda ubah sendiri tidak ditimpa. Pengaturan lain bisa ditulis di `.env`; variabel yang terisi di tab Startup lebih diutamakan.

### Menjalankan di Termux

Pasang Termux dari F-Droid (bukan Play Store), lalu:

```bash
pkg update && pkg upgrade
pkg install nodejs git nano ffmpeg
git clone https://github.com/bulekecemen/Akszyn-MD.git
cd Akszyn-MD
npm install
cp .env.example .env
nano .env
```

Node.js harus versi 22.18 atau lebih baru (`node -v`). Paket `sharp` opsional: bila tidak bisa dipasang atau dimuat di Termux, bot memakai `ffmpeg` untuk mengolah gambar. Stiker selalu butuh `ffmpeg`.

Agar bot tetap hidup di latar belakang:

```bash
termux-wake-lock
npm start
```

Tekan `Ctrl+C` untuk berhenti.

## Perintah

| Perintah | Deskripsi |
|---|---|
| `!menu` / `menu` | Menu utama |
| `!katalog` | Katalog: pilih kategori lalu produk |
| `!cari <kata>` | Cari produk |
| `!favorit` | Produk favorit |
| `!topup` | Top up saldo |
| `!riwayat` | Riwayat order |
| `!trx <ref_id>` | Cek status transaksi (user: miliknya sendiri; owner: semua) |
| `!saldo` | Cek saldo reseller (owner-only secara default) |
| `!admin` | Panel admin: saldo, mutasi, statistik, locks, leaderboard, settings (owner) |
| `!mutasi` | Mutasi saldo terakhir (owner) |
| `!checkpayment <ref_id>` | Cek tagihan/pembayaran; jika lunas, lanjutkan order pending (owner) |
| `!ip` | Tampilkan IP publik perangkat untuk whitelist payment gateway (owner) |
| `!rvo` / `rvo` | Buka media view once (reply pesan view once-nya) |
| `!stop` | Berhenti menerima broadcast |
| `!owner` | Kontak admin |
| `!settings` | Konfigurasi aman (owner) |
| `!stats` | Laporan hari ini (owner) |
| `!locks` | Stok lock aktif (owner) |
| `!leaderboard` | Top 10 reseller, data disensor (owner) |
| `!broadcast confirm <pesan>` | Broadcast dengan opt-out (owner) |
| `!mode [public\|self]` | Mode Publik/Pribadi, disimpan di database (owner) |
| `!setbio <teks>` | Ubah bio bot (owner) |
| `!menu<kategori>` | Menu satu kategori, mis. `!menuai`, `!menugroup`, `!menuowner` (owner) |
| `!plugins` | Daftar plugin yang dimuat (owner) |
| `!jpmlist` / `!jpm <teks>` / `!jpmtag <teks>` / `!jpmstop` | Broadcast ke semua grup dengan jeda (owner) |
| `!chinfo <link>` | Info saluran WhatsApp (semua user) |
| `!setch <link\|off>` | Simpan/hapus saluran tujuan (owner) |
| `!chfollow` / `!chunfollow` / `!chmute` / `!chunmute` | Kelola saluran tujuan (owner) |
| `!chcreate <nama>` / `!chname [link] <nama>` / `!chdesc [link] <deskripsi>` | Buat/ubah saluran WhatsApp (owner) |

## Tombol dan ID

Format ID: `<fitur>:<aksi>[:id]`. Contoh:

```text
menu:home, menu:page:<halaman>, menu:features:<grup>:<halaman>, menu:cmd:<perintah>, menu:grouphelp, menu:ownerhelp
inst:menu, inst:menu:<halaman>, inst:fl:<grup>:<halaman>, inst:cmd:<perintah>, inst:store, inst:stok, inst:help, inst:daftarproduk, inst:orderlist, inst:key
jb:go:<pairing|qr>:<paket>:<nomor>, jb:confirm:<id_order>, jb:reject:<id_order>
menu:catalog, menu:topup, menu:favorites, menu:history
admin:open, admin:balance, admin:mutations, admin:stats, admin:locks, admin:leaderboard, admin:ip, admin:settings
catalog:categories:<halaman>, catalog:group:<kategori>:<halaman>, catalog:game:<game>:<halaman>, catalog:regions:<game>:<halaman>, catalog:region:<game>:<region>:<halaman>, catalog:cat:<kategori/layanan>:<halaman>, catalog:search:<kata>:<halaman>
# alias lama tetap didukung: catalog:root:0, catalog:games:<halaman>, catalog:cats:<halaman>
buy:<itemId>, view:<itemId>, fav:toggle:<itemId>
validate:<itemId>, validate:cancel
store:qty, store:back, store:skip, store:recheck, store:cancel
topup:create:<service>, topup:channel:<service>, topup:status:<refId>, topup:retry, topup:cancel, topup:channels, topup:channels:<halaman>
pay:auto, pay:manual, order:cancel
payment:channel:<service>, payment:check:<topupRefId>, payment:retry, payment:addinvoice, payment:resume
admin:approve:<orderRefId>, admin:reject:<orderRefId>
trx:detail:<refId>, trx:refresh:<refId>
```

ID tombol tidak bergantung pada teks tampilan dan stabil untuk routing.

## Alur order & pembayaran

1. User memilih kategori → (Game: game populer/alfabetis → pilih region) atau layanan non-game → produk → detail produk. Pilihan game dan region disimpan di sesi order dan tampil di konfirmasi order, jadi produk dari region lain tidak tercampur.
2. Opsional: tekan **Check ID** → kirim User ID → kirim Zone/Server ID (jika perlu) → nama akun dan region ditampilkan lalu disimpan.
3. Tekan **Beli** → bot meminta field satu per satu sesuai `required_fields`, `provider_meta`, dan `validation` (target, zone, nominal open denom, opsi/komentar SMM, atau field lain dari katalog). Untuk postpaid, bot memanggil inquiry dulu dan menampilkan detail tagihan.
4. Bot menampilkan ringkasan + `purchase_check` dengan tombol **⚡ Otomatis**, **🧑‍💼 Manual**, **❌ Batal**. Qty bisa diubah dengan mengetik `jumlah <n>`.
5. **Otomatis**: pilih channel QRIS/e-wallet → invoice `POST /v1/balance` (nominal + estimasi biaya) → gambar QR/link ditampilkan → polling `GET /v1/trx/{ref_id}`. Saldo tidak dipotong dan `POST /v1/trx` tidak dipanggil sebelum pembayaran lunas.
6. Setelah pembayaran lunas dan `price` cukup: stok lock (jika stok terbatas), `ref_id` idempoten, lalu `POST /v1/trx` dibuat otomatis dengan `ref_id` order baru.
7. **Manual**: bot kirim instruksi + batas waktu → user kirim screenshot bukti → owner menerima ringkasan + bukti + tombol Approve/Reject. Approve memproses order (jika `MANUAL_DEDUCT_AFTER_APPROVAL=true`) dan mengirim hasil ke user; Reject memberi tahu user tanpa memotong saldo.
8. Hasil ditampilkan sesuai `order_process`. Untuk order pending/manual, notifier mengirim update otomatis saat selesai.
9. Jika user membatalkan atau mengetik menu di tengah flow, stok lock dilepas, tagihan pending dihentikan, dan session dihapus. Tagihan yang kedaluwarsa tidak membuat order.

## Struktur

```text
.
├── config.js
├── package.json
├── .env.example
├── README.md
├── docs/
│   ├── PROMPT.md
│   ├── FEATURE_DEVELOPMENT_PROMPT.md
│   ├── PAYMENT_FLOW.md
│   └── RESEARCH.md
├── scripts/
│   ├── check.js
│   ├── smoke-test.js
│   └── catalog-preview.js
└── src/
    ├── index.js
    ├── helpers.js
    ├── errors.js
    ├── state.js
    ├── db.js
    ├── order.js
    ├── notifier.js
    ├── transactions-service.js
    ├── pluginLoader.js
    ├── services/
    │   ├── catalogGroups.js
    │   ├── catalogForm.js
    │   ├── orderService.js
    │   ├── paymentGateway.js
    │   ├── paymentService.js
    │   ├── manualOrderService.js
    │   ├── groupStore.js
    │   ├── groupTimer.js
    │   └── botSettings.js
    └── plugins/
        ├── menu.js
        ├── store.js
        ├── validation.js
        ├── topup.js
        ├── payment.js
        ├── manualPayment.js
        ├── transactions.js
        ├── balance.js
        ├── admin.js
        ├── ownerTools.js
        ├── jpm.js
        ├── channel.js
        ├── groupAdmin.js
        ├── groupGuard.js
        ├── groupTools.js
        ├── groupWelcome.js
        ├── rvo.js
        └── example.js
```

### Tanggung jawab file

- `src/index.js`: koneksi Baileys, pairing/QR, reconnect, rate limit, routing pesan dan interaksi ke plugin.
- `src/services/catalogGroups.js`: kategori baku + alias, prioritas game populer, pengelompokan game/layanan dan region dari katalog API.
- `src/services/paymentGateway.js`: abstraksi `PaymentGateway` (`createInvoice`, `getInvoice`, `verifyWebhook`, `refund`) dengan implementasi gateway saldo dan handler webhook idempoten.
- `src/services/catalogForm.js`: form dinamis dari `required_fields`/`provider_meta`/`validation`, validasi input per field, `buildNote`/`buildCart`, estimasi nominal invoice.
- `src/services/orderService.js`: stock lock, `ref_id` idempoten, `POST /v1/trx`, snapshot order.
- `src/services/paymentService.js`: channel QRIS/e-wallet, invoice `POST /v1/balance`, QR/link, polling status, verifikasi `price`/saldo, lanjut order setelah bayar, tagihan tambahan.
- `src/services/manualOrderService.js`: bukti pembayaran manual, notifikasi owner, approve/reject, pemrosesan order setelah approve.
- `src/order.js`: helper `purchase_check`, formatter transaksi dan top up.
- `src/state.js`: session percakapan dengan TTL (order, validasi, top up, cache validasi).
- `src/db.js`: penyimpanan user, favorit, order, top up, dan statistik.
- `src/notifier.js`: polling status pending dan notifikasi otomatis.
- `src/errors.js`: pemetaan error API ke pesan pengguna.
- `src/helpers.js`: format Rupiah/tanggal, tombol/list, ekstraksi interaksi, pemecah pesan panjang.
- `src/plugins/*.js`: fitur bot. Plugin dapat dinonaktifkan lewat flag di `config.js → features`.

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
- konfigurasi payment gateway (baseUrl, apiKey, timeoutMs, orderPayloadStyle, cache, pageSize)
- `catalog.*` (categoryOrder, categoryAliases, categoryLabels, popularGames, popularLimit, pageSize)
- `menu.*` (title, image, sections, showOwnerNumber), `store.*` (lock, qty, purchase check, input manual/zone/open denom)
- `payment.*` (mode auto/manual, channel top up pelanggan, buffer biaya, polling, instruksi manual, `MANUAL_DEDUCT_AFTER_APPROVAL`)
- `notifications.*`, `rateLimit.*`, `antiban.*`, `rental.*` (paket, mode sewa, keluar otomatis), `jadibot.*` (paket, trial, add-on, batas, panel admin), `database.file`, `logging.level`

Jangan menulis API key langsung di `config.js` jika repository dibagikan. Gunakan `.env`.

## Pengujian

```bash
npm run check   # cek sintaks semua file JS
npm run smoke   # 175 test alur dengan server payment gateway tiruan (tanpa WhatsApp/jaringan)
node scripts/catalog-preview.js   # cek pengelompokan katalog asli tanpa WhatsApp
```

`catalog-preview.js` membaca katalog dari `.env` Anda lalu menampilkan kategori, kategori yang masuk Lainnya (alias belum cocok), urutan game populer, region, dan layanan non-game. Tidak menampilkan API key.

Smoke test mencakup: normalisasi katalog, batas tombol/list, kategori lebih dulu → game populer/alfabetis → region (termasuk game dengan satu region) → produk sesuai region, pesan region kosong, pilihan game/region tersimpan di sesi order, alias kategori, pagination aman (Kembali tidak terpotong), menu section premium, normalisasi channel, gateway webhook, rekonsiliasi cancel invoice, pencarian, favorit, detail produk, order auto, validasi ID + prefill, open denom (lock + JSON note + price refresh), SMM JSON note, form dinamis (field opsional/wajib), retry validasi, ubah qty, recovery timeout dengan `ref_id` sama, cancel melepas lock, order manual + notifier, channel top up on/off, validasi nominal, top up recovery, riwayat dan hak akses, saldo owner-only, broadcast opt-out, perintah admin, pembayaran otomatis QRIS + polling + order setelah lunas (tanpa order sebelum bayar), `paid_but_insufficient` + tagihan tambahan, tagihan kedaluwarsa, `!checkpayment`, pembayaran manual approve/reject/`deductAfterApproval=false`, postpaid inquiry + `inquiry_token`, `!menu` di tengah flow, fitur grup (guard, admin, welcome, catatan, mute, antidelete/antiedit, giveaway, absen, perintah buatan, timer buka/tutup grup), saluran WhatsApp, mode/setbio/plugins owner, JPM ke grup, menu grup dari `featureMenuText`, dan `!jadibotconfirm` tanpa ID/tanpa prefix.

## Keamanan dan Batasan Produksi

1. Jangan commit `.env`, `auth_info_baileys/`, atau `data/` (berisi data pelanggan).
2. Saldo reseller, settings, broadcast, statistik, lock, dan leaderboard dibatasi untuk owner. Nomor owner dicocokkan juga lewat ID telepon alternatif (`senderPn`/`remoteJidAlt`) agar tetap bekerja pada chat ber-LID.
3. API key tidak pernah ditampilkan; error pengguna memakai pesan yang sudah dipetakan.
4. `!broadcast` hanya dikirim ke user yang pernah menghubungi bot dan belum memilih `!stop`.
5. `!jpm`/`!jpmtag` hanya untuk owner, memakai jeda aman, batas grup, dan bisa dihentikan dengan `!jpmstop`. Jangan kirim broadcast tanpa persetujuan pemilik grup.
6. Untuk volume tinggi, broadcast massal, atau kepatuhan bisnis, pindahkan pengiriman ke WhatsApp Cloud API resmi.

## Referensi

- Hasil riset dan pemilihan fitur: `docs/RESEARCH.md`
- Baileys interactive messages: <https://baileys.wiki/messaging/interactive-messages>
- Baileys pairing code: <https://baileys.wiki/authentication/pairing-code>
