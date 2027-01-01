# Laporan Migrasi Fitur — sumber v2.4.8 ke bot ini

Laporan ini mencatat pemindahan seluruh fitur dari arsip plugin v2.4.8 ke bot WhatsApp ini (`akszyn-Md`, Node.js ESM, Baileys `^7.3.1`).

Prinsip kerja: aditif dan non-destruktif. Perintah bot lama selalu menang saat nama atau alias bentrok. Identitas, menu, nomor, tautan, kredensial, sesi, database, aset, font, dan audio sumber tidak disalin. Atribusi upstream ada di `CREDITS.md`.

## 1. Ringkasan

- Plugin migrasi yang disimpan: **471** file. Mati secara default: **2** NSFW dan **19** yang hanya berupa kartu HTML.
- Alias: **1032**. `game/1v1.js` juga mendaftarkan 10 sub-perintah (`gas`, `gamau`, `room`, `hasilmenang`, `hasilkalah`, `resolusi`, `lb1v1`, `statff`, `cek1v1`, `batal1v1`).
- Data statis JSON: **34** file di `src/migrasi/static/`. Scraper: **37** file di `src/migrasi/scraper/`.
- Plugin yang nonaktif, butuh API key pihak ketiga, butuh paket yang tidak terpasang, atau bergantung pada server yang sudah mati telah dihapus. Kodenya masih ada di riwayat git.
- `!play`, `!tiktok`, dan `!ai` sekarang alias dari `play5`, `aio`, dan `gpt5` yang tidak memakai API key.
- Dependency npm tambahan: `youtubei.js` (pencarian dan unduhan YouTube langsung, tanpa API key; situs konverter jadi cadangan) dan `sharp` (opsional).
- Menu: tiap perintah masuk satu kategori menu sesuai fungsinya (`GROUP_BY_CATEGORY` dan `GROUP_BY_COMMAND` di `src/migrasi/loader.js`). Perintah khusus owner selalu masuk menu owner.
- NSFW: tidak dimuat default, tidak tampil di menu publik, dan hanya untuk owner bila `MIGRASI_NSFW=true`.
- Kartu HTML: bukan fitur resmi WhatsApp dan tampil kosong di banyak HP, jadi game dan widget HTML (catur, tetris, dino, dll.) tidak dimuat. Nyalakan dengan `MIGRASI_HTML=true`.

## 2. Arsitektur

| File | Fungsi |
|---|---|
| `src/migrasi/loader.js` | Memuat manifest, melewati entri `disabled`/NSFW, menormalkan export plugin, mencegah perintah ganda, mencatat kegagalan tanpa menghentikan bot, memetakan kategori ke grup menu lama, dan memaksa plugin ownerOnly/NSFW hanya untuk owner. |
| `src/migrasi/plugin-manifest.json` | Sumber kebenaran daftar perintah aktif/nonaktif, alias final, kategori, flag NSFW, dan alasan nonaktif. |
| `src/migrasi/adapters/message.js` | Objek `m` gaya sumber di atas ctx bot ini: `reply`, `react`, `quoted`, `download`, media, group metadata, admin/owner, `sendPreview` fallback. |
| `src/migrasi/adapters/socket.js` | Pembungkus socket: `sendMedia`, `sendButton`, stiker, dan konversi tombol ke bentuk yang didukung Baileys. |
| `src/migrasi/adapters/config.js` | Config kompatibel dengan fallback aman; membaca config bot ini, bukan config sumber. |
| `src/migrasi/adapters/store.js` | Penyimpanan JSON terisolasi per scope (`data/migrasi-store-<scope>.json`). |
| `src/plugins/migrasi.js` | Jembatan perintah: parsing prefix, cooldown, syarat owner/admin/grup/bot-admin, balasan error yang ramah, dan penerusan jawaban ke `answerHandler`/`replyHandler`. Dimuat di bot utama dan bot instance. |
| `src/migrasi/compat/lib/*` | Lapisan kompatibel netral untuk modul internal sumber (database, error, level, context, builder, games, uploader, canvas, lazy, dll.) di atas API bot ini. |
| `src/migrasi/compat/vendor/*` | Shim paket eksternal (axios, form-data, node-fetch, undici, moment-timezone, ms, file-type, mime-types, baileys, logger, dll.). |
| `src/migrasi/plugins/<kategori>/` | Plugin hasil port (nama file dan isi branding sudah dibersihkan). |
| `src/migrasi/scraper/` | Scraper hasil port; `wikipedia.js` diganti implementasi API Wikipedia karena file sumber terpotong. |
| `src/migrasi/static/` | Data statis JSON yang boleh diport. |
| `scripts/port-migrasi.js` | Alat port ulang dari arsip lokal. Menjalankannya lagi akan mengembalikan plugin yang sudah dihapus. |
| `scripts/overrides/` | Override manual untuk file sumber yang rusak (mis. scraper wikipedia). |

## 3. Jumlah per kategori

| Kategori | Plugin |
|---|---:|
| ai | 30 |
| anime | 3 |
| berita | 2 |
| canvas | 9 |
| cecan | 1 |
| cek | 47 |
| clan | 9 |
| converter | 1 |
| download | 12 |
| downloader | 3 |
| economy | 1 |
| fun | 33 |
| game | 40 |
| games | 9 |
| group | 18 |
| image | 1 |
| info | 11 |
| information | 1 |
| main | 3 |
| maker | 3 |
| media | 1 |
| musik | 1 |
| other | 1 |
| owner | 50 |
| random | 8 |
| religi | 1 |
| rpg | 67 |
| search | 22 |
| stalker | 6 |
| sticker | 5 |
| tools | 55 |
| tts | 5 |
| user | 12 |

## 4. Aturan konflik, duplikat, dan NSFW

1. Daftar perintah bot lama dibaca dari ekstraksi perintah plugin lama (204 nama). Nama yang sama tidak pernah didaftarkan oleh plugin migrasi; entri migrasi ditandai nonaktif dengan alasan bentrok.
2. Nama yang sudah dipakai plugin migrasi lain dianggap duplikat; entri berikutnya nonaktif. Alias yang bentrok dibuang, alias unik tetap didaftarkan.
3. Plugin toko, JPM, pushkontak, dan tampilan menu/identitas sumber dinonaktifkan dengan alasan masing-masing.
4. Plugin NSFW hanya dimuat bila `MIGRASI_NSFW=true`, selalu diperlakukan ownerOnly, dan tidak pernah didaftarkan ke menu publik.
5. Error saat plugin berjalan ditangkap jembatan dan dibalas dengan pesan singkat, bukan stacktrace.

## 5. Perbaikan dan penyesuaian teknis

- Branding sumber dibersihkan dari kode, nama file, domain, nomor kontak, tautan kanal, dan manifest. Sisa nama sumber hanya ada di atribusi `CREDITS.md`.
- Tampilan kotak/dekorasi khas menu sumber diganti pemisah netral; menu bot ini tidak diubah.
- Contoh prefix diubah: string biasa memakai prefix bot, template literal memakai `${m.prefix}`.
- Import relatif diarahkan ke adapter/compat; import paket diarahkan ke vendor shim.
- Modul CJS pendamping (`rstc-core.cjs`, `bot-saudio2.cjs`) disalin dengan pembersihan branding dan shim axios CJS lokal.
- Scraper `wikipedia.js` sumber terpotong; diganti implementasi berbasis API Wikipedia Indonesia.
- Mesin game memakai data JSON lokal dan sesi jawaban lewat `answerHandler`; tidak ada `setInterval` pembersih global.
- Plugin dengan API key tertanam dari sumber sudah dihapus.
- File `bug/fcios.js` dilewati karena alat abuse.

## 6. Dependency dan konfigurasi

`youtubei.js` dipakai di `src/migrasi/scraper/youtubei.js`, dimuat saat perintah YouTube pertama dipakai. Shim vendor memakai `fetch`, `Intl`, dan modul bawaan Node. Konversi media (stiker video, watermark, volume, dll.) butuh `ffmpeg` di server.

- Config yang dipakai: `config.bot`, `config.owner`, `config.channel`, `config.features`.
- `MIGRASI_NSFW=true` membuka plugin NSFW untuk owner. Default mati.
- `MIGRASI_HTML=true` memuat perintah berupa kartu HTML. Default mati.
- Tidak ada plugin migrasi yang butuh API key. Satu-satunya API key di bot ini adalah payment gateway toko (`PAYMENT_API_KEY`, dan `!jadibotkey` untuk instance).

## 7. Daftar perintah aktif + alias

Format: `nama` — alias. Semua perintah memakai prefix bot ini (default `!`).

### ai

- `ai4chat`
- `ainsfw` — `nsfwai`, `aiimage18` (NSFW default mati, owner)
- `bot-ai` — `botai`, `bot`
- `bugalert` — `alertbug`
- `claudehaiku` — `claude`, `haiku`, `chiku`
- `deepseek` — `ds`, `dsv4`, `deepthink`
- `dolphin` — `dolphinai`, `dphn`
- `dpsteai` — `dpste`, `dipasteai`
- `feelbetter` — `fb`, `feelbetterbot`, `healing`
- `gita` — `gitagpt`, `bhagavadgita`
- `gpt5` — `gpt5nano`, `gpt41`, `ai`
- `jokowi-ai` — `jokowiai`, `jokowi`, `pakjokowi`
- `kobo-ai` — `koboai`, `kobo`
- `musicmaker` — `bikinlagu`, `suno`
- `muslimai` — `islamai`, `quranai`
- `prabowo-ai` — `prabowoi`, `prabowo`, `pakprabowo`
- `quilbot` — `quillbot`, `parafrase`
- `qwen3` — `qwen`, `qw3`
- `simi` — `simisimi`
- `sologo` — `ailogo`, `bikinlogo`
- `toalbino` — `albino`, `albinostyle`
- `toemotebatu` — `emotebatu`, `moai`, `tomoai`
- `tofigure` — `figure`, `figurestyle`
- `tofigurev2` — `figurev2`, `figure2`
- `toghibli` — `ghiblistyle`
- `tohijab` — `hijab`, `hijabstyle`, `addhijab`
- `tojapanese` — `japanese`, `japanesestyle`
- `tomekah` — `mekah`, `mecca`, `tomecca`
- `txt2img2` — `imggen2`, `text2img2`, `t2i2`, `genimg`
- `waguri-ai` — `waguriai`, `waguri`

### anime

- `jadwalanime` — `animeschedule`, `animetayang`
- `mywaifu` — `waifuim`, `waifu`, `waifus` (NSFW default mati, owner)
- `topanime` — `top-anime`, `waifutop`

### berita

- `ffnews` — `beritaff`, `freefirenews`
- `mlbbnews` — `beritaml`, `mobilelegendsnews`

### canvas

- `applemusic-canvas` — `applemusic`, `applecanvas`
- `balogo` — `bluearchivelogo`, `ba`
- `fakeff2`
- `fakeovo` — `fake-ovo`
- `gura` — `gawr`
- `igc` — `igchat`, `instagramchat`
- `iqcv2` — `iqchatv2`, `iphonechatv2`
- `profileig` — `igprofile`
- `tiktokchat` — `tiktok-chat`, `ttchat`

### cecan

- `cecan` — `cewek`, `girl`, `nona`

### cek

- `cekbaik` — `baik`, `kind`
- `cekberat` — `berat`, `weight`
- `cekbucin` — `bucin`
- `cekcantik` — `cantik`, `beautiful`
- `cekcreative` — `creative`, `kreatif`
- `cekcupu` — `cupu`, `noob`
- `cekfemboy` — `femboy`
- `cekgabut` — `gabut`, `bored`
- `cekgacha` — `gacha`, `luck`
- `cekgamer` — `gamer`, `pro`
- `cekganteng` — `ganteng`, `handsome`
- `cekgila` — `gila`, `crazy`
- `cekhoki` — `hoki`, `lucky`
- `cekimut` — `imut`, `cute`
- `cekintrovert` — `introvert`
- `cekjahat` — `jahat`, `evil`
- `cekjomblo` — `jomblo`, `single`
- `cekkarma` — `karma`
- `cekkaya` — `kaya`, `rich`
- `cekkece` — `kece`, `cool`
- `cekkepribadian` — `kepribadian`, `personality`
- `cekkpopers` — `kpopers`, `kpop`
- `ceklapar` — `lapar`, `hungry`
- `cekmalas` — `malas`, `lazy`
- `cekmesum` — `mesum`
- `cekngantuk` — `ngantuk`, `sleepy`
- `cekotaku` — `otaku`
- `cekoverpower` — `overpower`, `op`
- `cekowner` — `ownerinfo`
- `cekpartner` — `partnerinfo`
- `cekpelit` — `pelit`, `kikir`
- `cekpintar` — `pintar`, `iq`, `smart`
- `cekprem` — `cekpremium`, `preminfo`, `cekvip`
- `cekprocastinator` — `procrastinator`, `nunda`
- `cekpsikopat` — `psikopat`, `psycho`
- `cekrezeki` — `rezeki`, `fortune`
- `ceksabar` — `sabar`, `patience`
- `ceksetia` — `setia`, `loyal`
- `ceksexy` — `sexy`, `hot`
- `ceksial` — `sial`, `apes`
- `ceksisaumur` — `sisaumur`, `umur`
- `ceksocmed` — `sosmed`, `medsos`
- `cektinggi` — `tinggi`, `tall`
- `cektsundere` — `tsundere`
- `cekumur` — `age`
- `cekwibu` — `wibu`, `weeb`
- `cekyandere` — `yandere`

### clan

- `clancreate` — `createclan`, `guildcreate`
- `claninfo` — `infoclan`, `myclan`, `guildinfo`
- `claninvite` — `inviteclan`
- `clanjoin` — `joinclan`, `guildjoin`
- `clankick` — `kickclan`
- `clanleaderboard` — `clanlb`, `topclan`, `guildrank`
- `clanleave` — `leaveclan`, `guildleave`
- `clanmembers` — `clanmember`, `guildmembers`
- `clanwar` — `war`, `guildwar`

### converter

- `tokvid` — `imagetovideo`, `phototovideo`, `itv`

### download

- `aio` — `allinone`, `download`, `dl`, `tiktok`
- `dailymotiondl` — `dailymotion`, `dmdl`
- `douyindl` — `douyin`, `dydl`
- `facebookdl` — `fbdown`, `facebook`, `fbdl`
- `githubdl` — `gitdl`, `gitclone`, `repodownload`
- `likeedl` — `lkdl`, `likee`, `lk`
- `pindl` — `pinterestdl`, `pindownload`, `pintdl`
- `rednotedl` — `rednote`, `xhsdl`, `xiaohongshu`
- `spotifydl` — `spdl`, `spotify-dl`, `spotdl`
- `terabox` — `tb`, `tera`, `teraboxdl`, `tbdl`
- `unduhmedia` — `udm`
- `ytmp4` — `youtubemp4`, `ytvideo`

### downloader

- `pinterest` — `pindown`, `pinsearch`
- `play2` — `ytplay2`, `music2` (kartu HTML, default mati)
- `tiktokslide` — `tts`, `ttslide`, `slidetok`

### economy

- `fish` — `mancing`, `fishing`, `pancing`

### fun

- `akankah` — `akan`, `will`
- `apakah` — `apa`
- `bagaimana` — `gimana`, `how`
- `berapa` — `howmuch`, `howmany`
- `bisakah` — `bisa`
- `cekpacar` — `pacar`, `pasangan`, `gebetan`
- `coba` — `try`
- `confess` — `confession`, `menfess`, `anonim`
- `couple` — `jodoh`
- `dare` — `dareq`, `tantang`
- `dimana` — `where`, `mana`
- `fakemsg` — `fakereply`, `fq`, `fakequote`
- `fakta` — `randomfakta`, `fact`
- `gay` — `howgay`
- `haruskah` — `harus`, `should`
- `kapan` — `when`
- `mengapa` — `kenapa`, `why`
- `mimpi` — `dream`, `dreamworld`
- `ngising` — `ngeden`, `boker`, `pup`
- `papayang` — `papa`, `papay`
- `putus` — `breakup`, `cerai`
- `rate` — `nilai`, `rating`
- `renungan` — `motivasi`, `mutiara`
- `roast` — `bully`, `hina`, `ejek`
- `sertifikat2` — `sertif2`, `sertifikattolol2`, `sertolol2`
- `soulmatch`
- `stickerly` — `randomsticker`, `stickerrandom`
- `sulap` — `magic`, `magictrick`
- `tembak` — `nembak`, `propose`
- `terima` — `accept`, `yes`
- `tolak` — `reject`, `no`, `gaktau`
- `top` — `top5`, `toplist`
- `truth` — `truthq`

### game

- `1v1` — `tantang1v1`
- `allgame` — `games` (kartu HTML, default mati)
- `asahotak` — `asah`, `quiz`
- `blockblast` — `blockgame`, `blockpuzzle`, `block` (kartu HTML, default mati)
- `caklontong` — `cak`, `lontong`
- `catur` — `chess`, `caturai` (kartu HTML, default mati)
- `dungeon` — `dg`, `explore`, `labirin`
- `family100` — `f100`, `survei`
- `kataacak` — `ka`, `acakkata`
- `kyubigame` — `kyubi`, `naruto`, `shinobi`
- `mafia` — `mafiagame`, `mafgame`
- `mobastrategi` — `moba`, `battlestrategi`, `mobastra`
- `riddle` — `rd`, `tebaktebak`, `riddles`
- `sambungkata` — `sambkata`, `sw`, `wordchain`
- `siapakahaku` — `siapa`, `whoami`
- `suitpvp` — `rps`, `janken`
- `susunkata` — `susun`, `scramble`
- `tebakanime` — `tkanime`, `guessanime`, `ta`
- `tebakbendera` — `tbendera`, `flag`
- `tebakdrakor` — `drakor`, `kdrama`
- `tebakepep` — `tebakff`, `tebakfreefire`
- `tebakfilm` — `tf`, `guessmovie`
- `tebakgambar` — `tg`, `guessimage`
- `tebakgame` — `tgame`, `guesgame`, `tebakvideogame`
- `tebakhewan` — `th`, `guessanimal`
- `tebakjkt48` — `jkt48`, `jkt`
- `tebakkalimat` — `tkl`, `peribahasa`
- `tebakkata` — `tk`, `guessword`
- `tebakkimia` — `kimia`, `chemistry`, `unsur`
- `tebaklagu` — `tl`, `guesssong`
- `tebaklirik`
- `tebaklogo` — `tlogo`, `guesslogo`
- `tebakmakanan` — `makanan`, `food`
- `tebakml` — `tebakmobalegends`, `tebakhero`
- `tebaknegara` — `tn`, `guesscountry`
- `tebakprofesi` — `tp`, `guessjob`
- `tekateki` — `teka`
- `tetris` — `tetrisgame`, `game`, `ttris` (kartu HTML, default mati)
- `tictactoe` — `ntah`, `xo` (kartu HTML, default mati)
- `yumakinator` — `hutao` (kartu HTML, default mati)

### games

- `dino` — `playdino`, `dinorunner` (kartu HTML, default mati)
- `flappybird` — `flappy`, `burung` (kartu HTML, default mati)
- `geometrydash` — `gdmini`, `gd`, `geometrygame` (kartu HTML, default mati)
- `islami` — `islamigame`, `tebakislami`
- `slot` — `playslot`, `fruitbonanza` (kartu HTML, default mati)
- `slot2` (kartu HTML, default mati)
- `tictactoe1` (kartu HTML, default mati)
- `tictactoe2` — `ttt2`, `tictactoehtml` (kartu HTML, default mati)
- `tictactoe3` — `ttt3`, `tictactoehtml3` (kartu HTML, default mati)

### group

- `cekabsen` — `daftarabsen`, `lihathadir`
- `ceklimitgrup` — `limitgrup`, `ceklimitgroup`, `limitgroup`
- `cekonline` — `checkonline`, `online`, `siapayangonline`, `whosonline`
- `delete` — `del`, `hapus`, `d`
- `delppgc` — `delprofilegc`, `delppgroup`, `hapusppgc`
- `getpp` — `pp`, `profilepic`, `avatar`
- `hapusabsen` — `deleteabsen`, `tutupabsen`, `closeabsen`
- `hidetag2` — `h2`, `ht2`
- `intro` — `perkenalan`, `selamatdatang`
- `kudeta` — `coup`, `rebut`, `demoteall`, `rodok`
- `kudetakick` (owner)
- `mulaiabsen` — `startabsen`, `bukaabsen`, `openabsen`
- `pinchat` — `pinmsg`, `pinpesan`
- `resetintro` — `delintro`, `clearintro`
- `setintro` — `setperkenalan`, `introset`
- `spammessage` — `spambot`, `spamtext`
- `tema` — `settema`, `theme`, `settemagc`
- `totag` — `tagall2`, `mentionall`

### image

- `upscale` — `hd`, `enhance`, `upscaler`

### info

- `bluearchive-char` — `bachar`
- `buildml`
- `ceksession` — `session`, `ceksesi`, `botstatus`, `botinfo` (owner)
- `cuaca` — `weather`, `cuacahari`
- `gag` — `growagarden`, `gaginfo`
- `gag2` — `growagarden2`
- `gempa` — `bmkg`, `infogempa`, `earthquake`
- `harilibur` — `libur`, `harinasional`
- `livescore` — `skorbola`, `livebola`, `skor`
- `matilampu` — `pln`, `gangguan`, `listrik`
- `pinglive` — `ping`, `serverlive`, `status`, `pingstatus`, `pings`, `stat`, `cekstatus`, `speed`, `os`, `ping2`

### information

- `infogempa1` — `gempa1`, `bmkg1`

### main

- `cekpingbot` — `info`
- `donasi` — `donate`, `donation`, `support`, `saweria`, `trakteer`
- `toprole` — `topperan`, `rankrole`

### maker

- `iqcsticker` — `iqc`
- `photolive` — `livephoto`, `fotolive`
- `ttp` — `texttopicture`

### media

- `music`

### musik

- `chords` — `chord`, `kunci`, `gitar`

### other

- `cekram` — `ram`, `memory`

### owner

- `addenergi` — `tambahenergi`, `giveenergi`, `addenergy` (owner)
- `addenergiall` — `addenergianall`, `bonusenergiall` (owner)
- `addexp` — `tambahexp`, `giveexp`, `addxp` (owner)
- `addfile` — `addf`, `uploadfile`, `tambahfile` (owner)
- `addkoin` — `tambahkoin`, `givekoin`, `addcoin`, `adddcoin` (owner)
- `addlevel` — `tambahlevel`, `givelevel`, `addlvl` (owner)
- `autorestart` — `setrestart`, `jadwalrestart` (owner)
- `bcpc` — `broadcastpc`, `bcprivate` (owner)
- `bcpcjeda` — `delaybcpc`, `jedabcpc`, `setjedabcpc` (owner)
- `cekapi` — `cekpluginerror`, `apierror`, `pluginerror`, `cekapierror` (owner)
- `cekdb` — `cekgcdb`, `dbgc`, `cekdatabasegc` (owner)
- `ceklimit` — `limitall`, `ceklimitall`, `alllimit` (owner)
- `cleanjunk` — `bersihsampah`, `cleansampah`, `cleantrash` (owner)
- `clearspouse` — `clearmarry`, `resetspouse`, `resetmarry` (owner)
- `cpu2` — `cek cpu`, `cekcpu`, `ramcheck`, `sysinfo` (owner)
- `custompayment` — `setpayment`, `setpaytext` (owner)
- `dbstats` — `dbstat`, `dbfull`, `dbdetail`, `statdb`, `fulldbstats` (owner)
- `debugenergi` — `deenergi`, `debugenergy` (owner)
- `delenergi` — `kurangenergi`, `removeenergi`, `hapusenergi`, `delenergy` (owner)
- `delexp` — `kurangexp`, `removeexp`, `delxp` (owner)
- `delfile` — `hapusfile`, `removefile`, `rmfile` (owner)
- `delkoin` — `kurangkoin`, `removekoin`, `delcoin`, `delmoney` (owner)
- `dellevel` — `kuranglevel`, `removelevel`, `dellvl` (owner)
- `dmsg` — `deletemsg`, `delmsg` (owner)
- `dmsg2` — `delmsg2`, `delother2` (owner)
- `editmsg` — `edit`, `editpesan` (owner)
- `exec` — `js`, `>` (owner)
- `fakemsg1` — `fake1` (owner)
- `fakemsg2` (owner)
- `faketag` — `ftag` (owner)
- `fixstats` — `fixrpg` (owner)
- `gantifile` — `replacefile`, `editfile`, `updatefile` (owner)
- `get` — `fetch`, `http`, `request`, `curl` (owner)
- `getfile` — `cat`, `readfile`, `viewfile` (owner)
- `hapusdata` — `resetdata`, `cleardata`, `wipedata` (owner)
- `join` — `joingrup`, `joingroup`, `gabung` (owner)
- `leave` — `leavegrup`, `leavegroup`, `keluar`, `bye` (owner)
- `mediapoll` — `pollimage`, `polinggambar` (owner)
- `payment` — `pay`
- `ptvch` — `ptvchanel`, `ptvstory` (owner)
- `q` — `quoted`, `inspect` (owner)
- `resetdb` — `cleardb`, `wipedb` (owner)
- `resetlevel` — `resetlvl`, `rstlevel`, `rstlvl` (owner)
- `rstc` — `reactstc`, `unrstc`, `rstcundo`, `hapusrstc`, `delrstc` (owner)
- `sampahv2` — `sampah2`, `cleartempv2`, `deltempv2` (owner)
- `stopbcpc` — `stopbroadcastpc` (owner)
- `swgcv2all` — `statusgrupv2all` (owner)
- `swgcv3all` — `statusgrupv3all` (owner)
- `swmusik` — `statusmusik`, `swmusic` (owner)
- `upch` — `uploadch`, `uploadsaluran`, `uch` (owner)

### random

- `barandom` — `bluearchive`
- `cecanchina` — `cewekchina`, `cewekcina`
- `cecanindo` — `cewekindo`, `cewekindonesia`
- `cecankorea` — `cewekkorea`, `cewekkor`
- `cecanthai` — `cewekthai`, `cewekthailand`
- `cecanvietnam` — `cewekvietnam`, `cewekvn`
- `meme` — `memes`
- `ppcouple` — `cp`, `ppcp`

### religi

- `asmaulhusna` — `asmaul`, `husna`, `99names`

### rpg

- `acceptmarry` — `terima-marry`, `terimanikah`
- `addstamina` — `stamina`, `addstm`, `stm`
- `adventure` — `adv`, `petualangan`
- `alchemy` — `potion`, `brew`, `ramuan`
- `arena` — `pvp`, `battle`, `fight`
- `bank` — `atm`, `nabung`, `deposit`, `tarik`, `withdraw`
- `beg` — `ngemis`, `minta`
- `berburu` — `huntanimal`, `buru`
- `berladang` — `farm`, `tanam`, `berkebun`
- `blacksmith` — `tempa`, `forge`, `pandai`
- `boss` — `raidboss`, `bigboss`
- `breeding` — `breed`, `kawin`, `petbreed`
- `buykoin` — `belikoin`, `belicoin`, `exptokoin`, `exptocoin`
- `casino` — `judi`, `gamble`
- `cekkorupsi` — `korupsistats`, `statkorupsi`, `riwayatkorupsi`
- `challenge` — `daily`, `dailychallenge`, `tantangan`
- `coinflip` — `flip`, `toss`
- `cook` — `masak`
- `cooking` — `chef`
- `craft` — `buat`, `create`
- `crime` — `curi`
- `dice` — `dadu`, `roll`
- `divorce` — `pisah`
- `duel`
- `enchant` — `upgrade`, `tingkatkan`
- `expedition` — `ekspedisi`, `exp`
- `freelance` — `desain`, `koding`
- `garden` — `kebun`
- `gift` — `kasih`, `hadiah`
- `guild` — `clan`, `team`, `kelompok`
- `heal` — `sembuh`, `recover`
- `hourly` — `jam`, `perjam`
- `hunt` — `hunting`
- `inventory` — `inv`, `tas`, `bag`
- `jualan` — `dagang`, `pedagang`
- `korupsi` — `corrupt`, `suap`
- `kurir` — `antar`, `paket`
- `lelang` — `auction`, `ah`, `market`, `balailelang`
- `lottery` — `spin`, `undian`
- `maling` — `copet`, `pickpocket`
- `marry` — `nikah`, `wedding`
- `meditation` — `rest`, `istirahat`, `tidur`, `sleep`
- `merchant` — `npc`, `toko`, `tokoku`
- `mining` — `mine`, `tambang`
- `mulung` — `scavenge`, `kumpulsampah`
- `nambalban` — `tambal`, `bengkel`
- `ngamen` — `nyanyi`, `konser`
- `ngojek` — `ojek`, `gojek`, `ojol`
- `nulis` — `author`, `wattpad`
- `nyapu` — `cleaning`, `bersih`
- `parkir` — `kangparkir`, `markir`
- `pet` — `mypet`, `hewanku`, `peliharaan`
- `petshop` — `tokopet`, `buypet`, `belipet`
- `quest` — `misi`, `mission`, `bounty`
- `rejectmarry` — `tolak-marry`, `tolaknikah`
- `rob` — `rampok`, `mug`
- `sellall` — `jualsemua`, `quicksell`
- `shop` — `beli`, `jual`, `store`, `buy`, `sell`
- `steal` — `mencuri`
- `streamer` — `live`, `vtuber`
- `training` — `train`, `latihan`, `workout`
- `transfer` — `kirim`
- `treasure` — `chest`, `peti`, `openbox`
- `use` — `pake`, `makan`
- `weekly` — `mingguan`
- `woodcut` — `chop`, `nebang`, `kayu`
- `work` — `kerja`, `job`

### search

- `lirik` — `lyric`, `lyrics`, `liriklagu`
- `negara` — `country`, `countryinfo`, `infonegara`
- `npm` — `npmsearch`, `npmjs`, `npmfind`
- `pap` — `papcewe`, `papcowo`, `papfemboy`
- `pddikti` — `dikti`, `carimahasiswa`
- `pins` — `pinterestsearch`
- `pins2` — `pinsearch2`, `pinterestsearch2`
- `pixiv` — `pxiv`, `pixivsearch`, `searchpixiv`
- `play3` — `play3dl`
- `play4` — `playcarousel`, `vplay4`
- `play5` — `ytplay5`, `play`
- `play6` — `p6`, `ytplay6`
- `playtiktok` — `ttplay`, `tiktokplay`
- `playvid` — `playvideo`, `playmp4`
- `ptvsearch` — `ptvs`
- `searchthatsong` — `sts`, `carilagu`
- `splaych` — `spch`, `spotifysaluran`, `spoplaych`
- `spotify` — `spotifysearch`, `spsearch`
- `tikgrub` — `tiktokgrub`, `tikgrup`
- `ttsearch` — `tiktoksearch`, `searchtiktok`
- `wikipedia` — `wiki`, `wk`
- `yts` — `ytsearch`, `youtubesearch`

### stalker

- `genshinstalk` — `genshin`, `stalkgenshin`, `gi`
- `githubstalk` — `ghstalk`, `stalkgh`
- `pintereststalk` — `pinterestid`, `stalkpinterest`, `stalkpin`
- `robloxstalk` — `rblxstalk`, `rbxstalk`, `stalkroblox`, `stalkrbx`
- `stalkml` — `mlstalk`, `ceknickml`, `nickml`
- `ytstalk` — `youtubestalk`, `stalkyt`

### sticker

- `reverse` — `rev`, `terbalik`
- `smeme` — `memesticker`
- `stickerpack`
- `volume` — `vol`, `volumeup`, `volumedown`
- `watermark` — `wm`

### tools

- `a2uidemo` — `uidemo`, `a2ui-demo`
- `afterread`
- `alert2` — `reminder` (kartu HTML, default mati)
- `alultimate` — `purestatus`
- `amprem-login` — `amplogin`, `amlogin`
- `amprem-verif` — `ampverif`, `amverif`
- `antide` — `ad`, `recall`
- `baileys` — `infobaileys`, `whatbaileys`, `aboutbaileys`
- `botcalc` — `ccalc`, `calchtml` (kartu HTML, default mati)
- `cekidch` — `idch`, `channelid`, `infoch`, `channelinfo`
- `cekidch2` — `idch2`, `channelinfo2`, `infoch2`
- `cekidgc2` — `idgc2`, `groupinfo2`, `infogc2`
- `ceknomor` — `cekwa`, `cekno`, `isnomor`
- `cekpolusi` — `airquality`, `polusi`, `aqi`
- `ceksuhu` — `suhu`
- `cjstoesm` — `cjs2esm`, `cjsconvert`
- `colongsw` — `ambilsw`
- `converter` — `cvt`
- `delpp` — `delprofilebot`, `delppbot`, `hapusppbot` (owner)
- `esmtocjs` — `esm2cjs`, `esmconvert`
- `getpaste` — `pastebin`, `getpb`
- `hitungwrmlbb` — `wrml`, `wrmlbb`, `winrate`
- `hostmedia` — `serverhostmedia`, `hostmed`
- `imagepoll` — `pollimg`, `imgpoll`
- `imagepollch` — `pollch`, `imgpollch` (owner)
- `imgtoprompt` — `imagetoprompt`
- `ipwho` — `iplookup`, `ipinfo`
- `kalkulatormbg` — `kkmbg`
- `latex` — `rumus`
- `lookup` — `dnslookup`, `dns`, `whois`
- `lottie`
- `npmsearch-dl` — `npmdl`, `npmtgz`
- `npmsearch-get` — `npmget`, `getnpm`
- `pairedmedia` — `pmedia`, `sendalbum`
- `phisingataubukan` — `cekphising`, `checkphishing`, `webphishing`
- `piano` — `htmlpiano`, `pianowidget`, `virtualpiano` (kartu HTML, default mati)
- `ptv` — `pvideo`, `circlevideo`
- `remix` — `loadfrom`, `rebuild`
- `removebg` — `rmbg`, `nobg`, `hapusbg`
- `setname` — `setbotnama` (owner)
- `setpp` — `setprofilebot`, `setppbot`, `setfotobot` (owner)
- `ssweb` — `screenshot`, `ss`, `webss`
- `stalkig` — `iginfo`, `profilig`
- `stikertele` — `spiderman`
- `swhd` — `tovn`, `unwrapdoc`, `doc2media`
- `tempmail` — `tmpmail`, `tmp`, `trashmail`
- `toaudio` — `tomp3`, `videotoaudio`, `extractaudio`
- `tofile` — `totxt`, `txt2file`, `text2file`
- `translate` — `tr`, `terjemah`
- `txt2qr` — `texttoqr`, `qrcreate`
- `typewriter` — `stream`, `streamtext`, `ngetik`
- `videotranscribe` — `video-transcribe`, `transkripvideo`
- `weather2` — `cuaca2`, `forecast`
- `web2apk` — `website2apk`, `webtoapk`
- `yumnf` — `nf`, `netflix`, `nftoken` (kartu HTML, default mati)

### tts

- `ttselon` — `elontts`, `ttselonmusk`
- `ttseminem` — `eminemtts`
- `ttsgoku` — `gokutts`
- `ttsmickey` — `mickeytts`, `ttsmickeymouse`
- `ttsnahida` — `nahidatts`

### user

- `bataldaftar` — `cancelreg`, `canceldaftar`, `regcancel`
- `birthday` — `bday`, `ultah`, `ulangtahun`
- `birthdaylist` — `bdaylist`, `listultah`, `ultahlist`
- `buyenergi` — `belienergi`, `purchaseenergi`, `buyenergy`
- `daftar` — `register`, `reg`
- `energi` — `myenergi`, `energy`, `limit`
- `koin` — `money`, `cash`, `coins`
- `level` — `lvl`, `ceklevel`
- `listdaftar` — `listuser`, `registeredusers`, `daftarlist` (owner)
- `setbirthday` — `setbday`, `setultah`, `settgl`
- `unreg` — `unregister`, `hapusdaftar`
- `yumprofile` — `yumprofil`, `yumme`, `yumstats`, `yumyp`

## 8. Batasan dan yang belum diverifikasi

- Pairing/QR, pengiriman pesan nyata, dan layanan luar (scraper, AI gratis, downloader) belum diuji langsung. Layanan luar bisa berubah atau mati sewaktu-waktu.
- Fitur yang memakai `ffmpeg` belum diuji fungsional penuh.
- Verifikasi otomatis: `npm run check` dan `npm run smoke`.
