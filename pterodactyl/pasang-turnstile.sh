#!/usr/bin/env bash
# Pasang Cloudflare Turnstile di halaman login panel Pterodactyl (1.x dan 2.x) pada VPS dengan Nginx dan PHP-FPM.
#   Pasang : sudo bash pasang-turnstile.sh
#   Ganti  : sudo bash pasang-turnstile.sh ganti   (memakai kunci lain)
#   Hapus  : sudo bash pasang-turnstile.sh hapus
# Kode panel tidak diubah. Gerbangnya ada di /etc/pterodactyl-turnstile dan dipanggil lewat public/.user.ini.
set -euo pipefail

DIR=/etc/pterodactyl-turnstile
TANDA="auto_prepend_file=$DIR/gerbang.php"
info() { printf '\033[1;36m%s\033[0m\n' "$*"; }
gagal() { printf '\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || gagal "Jalankan dengan sudo atau sebagai root."
command -v curl >/dev/null || gagal "curl belum terpasang. Jalankan: apt install -y curl"

PANEL=${PANEL_DIR:-/var/www/pterodactyl}
if [ ! -f "$PANEL/artisan" ]; then
  read -rp "Folder panel tidak ada di $PANEL. Tulis lokasinya: " PANEL
fi
[ -f "$PANEL/artisan" ] && [ -f "$PANEL/public/index.php" ] || gagal "Panel Pterodactyl tidak ditemukan di $PANEL."
INI="$PANEL/public/.user.ini"

muat_ulang_php() {
  local unit ada=0
  for unit in $(systemctl list-units --type=service --state=running --no-legend --plain 'php*fpm*' | awk '{print $1}'); do
    systemctl restart "$unit"
    ada=1
  done
  [ "$ada" = 1 ] || return 1
  sleep 2
}
lepas() {
  if [ -f "$INI" ]; then
    grep -vxF "$TANDA" "$INI" > "$INI.baru" || true
    if [ -s "$INI.baru" ]; then cat "$INI.baru" > "$INI"; else rm -f "$INI"; fi
    rm -f "$INI.baru"
  fi
  muat_ulang_php || true
  rm -rf "$DIR"
}

if [ "${1:-}" = hapus ]; then
  lepas
  info "Turnstile sudah dihapus. Halaman login panel kembali seperti semula."
  exit 0
fi

systemctl list-units --type=service --state=running --no-legend --plain 'php*fpm*' | grep -q . || gagal "PHP-FPM tidak ditemukan. Skrip ini untuk panel yang dipasang langsung di VPS, bukan Docker."
if [ -f "$INI" ] && grep -v "^$TANDA\$" "$INI" | grep -q '^[[:space:]]*auto_prepend_file'; then
  gagal "$INI sudah memakai auto_prepend_file lain. Skrip dihentikan supaya tidak merusaknya."
fi

ALAMAT=$(grep -m1 '^APP_URL=' "$PANEL/.env" | cut -d= -f2- | tr -d "\"' \r")
HOST=$(printf '%s' "$ALAMAT" | sed -E 's#^https?://##; s#[:/].*$##')
[ -n "$HOST" ] || gagal "APP_URL di $PANEL/.env kosong."

info "Panel: $ALAMAT"
LAMA="$DIR/kunci.php"
if [ -f "$LAMA" ] && [ "${1:-}" != ganti ]; then
  SITE=$(sed -nE "s/.*'situs' => '([^']*)'.*/\1/p" "$LAMA"); RAHASIA=$(sed -nE "s/.*'rahasia' => '([^']*)'.*/\1/p" "$LAMA")
  echo "Memakai kunci yang sudah tersimpan."
else
  echo "Buat widget di dash.cloudflare.com, menu Turnstile, dengan Hostname: $HOST"
  read -rp "Site Key   : " SITE
  read -rsp "Secret Key : (tidak terlihat saat ditempel) " RAHASIA; echo
fi
SITE=$(printf '%s' "$SITE" | tr -d '[:space:]'); RAHASIA=$(printf '%s' "$RAHASIA" | tr -d '[:space:]')
[[ $SITE =~ ^[A-Za-z0-9_-]{10,100}$ ]] || gagal "Site Key tidak valid. Salin ulang dari Cloudflare."
[[ $RAHASIA =~ ^[A-Za-z0-9_-]{10,100}$ ]] || gagal "Secret Key tidak valid. Salin ulang dari Cloudflare."
[ "$SITE" != "$RAHASIA" ] || gagal "Site Key dan Secret Key tidak boleh sama."

# Secret Key dikirim lewat stdin supaya tidak terlihat di daftar proses.
JAWAB=$(printf 'secret=%s&response=uji' "$RAHASIA" | curl -sS -m 15 --data @- https://challenges.cloudflare.com/turnstile/v0/siteverify) || gagal "VPS tidak bisa menghubungi Cloudflare."
case $JAWAB in
  *input-secret*) gagal "Secret Key ditolak Cloudflare. Salin ulang Secret Key.";;
  *'"success"'*) ;;
  *) gagal "Jawaban Cloudflare tidak dikenali. Coba lagi sebentar.";;
esac

GRUP=$(stat -c %G "$PANEL/storage")
mkdir -p "$DIR"
cat > "$DIR/gerbang.php" <<'PHP'
<?php
// Turnstile untuk halaman /auth panel Pterodactyl. Dipasang oleh pasang-turnstile.sh.
(static function (): void {
    $uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    $path = preg_replace('#/+#', '/', '/' . rawurldecode(explode('?', $uri, 2)[0]));
    // Semua bentuk alamat /auth dijaga. /api dikecualikan karena Wings memakai /api/remote/sftp/auth.
    if (preg_match('#^/api/#', $path) || ! preg_match('#/auth(/|$)#i', $path) || preg_match('#^/auth/logout/?$#', $path)) {
        return;
    }
    $conf = @include __DIR__ . '/kunci.php';
    if (! is_array($conf)) {
        return;
    }
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

    // Halaman login tetap dari panel; kotaknya ditambahkan ke formulirnya.
    if ($method === 'GET' || $method === 'HEAD') {
        ob_start(static function (string $html) use ($conf): string {
            $end = strripos($html, '</body>');
            if ($end === false) {
                return $html;
            }
            header_remove('Content-Length');
            $script = str_replace('__SITUS__', $conf['situs'], (string) file_get_contents(__DIR__ . '/kotak.js'));
            return substr($html, 0, $end) . "<script>{$script}</script>" . substr($html, $end);
        });
        return;
    }

    $agent = (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
    $sign = static fn (string $until): string => hash_hmac('sha256', $until . '|' . $agent, $conf['garam']);
    $fail = static function (string $detail): void {
        http_response_code(403);
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        echo json_encode(['errors' => [['code' => 'TurnstileRequired', 'status' => '403', 'detail' => $detail]]]);
        exit;
    };

    if ($method === 'POST' && isset($_POST['gerbang_turnstile'])) {
        $token = $_POST['cf-turnstile-response'] ?? '';
        $ok = false;
        if (is_string($token) && $token !== '' && strlen($token) <= 2048) {
            $curl = curl_init('https://challenges.cloudflare.com/turnstile/v0/siteverify');
            curl_setopt_array($curl, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 8, CURLOPT_POSTFIELDS => http_build_query(['secret' => $conf['rahasia'], 'response' => $token])]);
            $result = json_decode((string) curl_exec($curl), true);
            // Bila Cloudflare mati, login tetap dibuka supaya pemilik panel tidak terkunci.
            $ok = ! is_array($result) || ($result['success'] ?? false) === true;
        }
        if (! $ok) {
            $fail('Verifikasi gagal atau kedaluwarsa. Coba lagi.');
        }
        $until = (string) (time() + 600);
        setcookie('ptero_ts', $until . '.' . $sign($until), ['expires' => (int) $until, 'path' => '/', 'secure' => str_starts_with($conf['alamat'], 'https://'), 'httponly' => true, 'samesite' => 'Strict']);
        header('Cache-Control: no-store');
        http_response_code(204);
        exit;
    }

    [$until, $mac] = explode('.', (string) ($_COOKIE['ptero_ts'] ?? ''), 2) + ['', ''];
    if (! ctype_digit($until) || (int) $until <= time() || ! hash_equals($sign($until), $mac)) {
        $fail('Selesaikan dulu verifikasi Cloudflare, lalu coba lagi.');
    }
})();
PHP
cat > "$DIR/kotak.js" <<'JS'
/* gerbang_turnstile */
(function () {
  var siap = false, kotak = null, pesan = null, id, batas;
  function tulis(teks) { if (pesan) pesan.textContent = teks; }
  function gelap(node) {
    for (; node && node !== document; node = node.parentElement) {
      var warna = (getComputedStyle(node).backgroundColor.match(/[\d.]+/g) || []).map(Number);
      if (warna.length === 3 || warna[3] > 0.5) return getComputedStyle(node).backgroundColor.indexOf('rgb') === 0 ? warna[0] * 0.3 + warna[1] * 0.6 + warna[2] * 0.1 < 128 : matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  }
  function ulang() { siap = false; if (window.turnstile && id !== undefined) window.turnstile.reset(id); }
  function kirim(token) {
    fetch('/auth/login', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' }, body: new URLSearchParams({ gerbang_turnstile: '1', 'cf-turnstile-response': token }) }).then(function (jawab) {
      if (!jawab.ok) throw new Error();
      siap = true;
      tulis('');
      clearTimeout(batas);
      batas = setTimeout(ulang, 540000);
    }).catch(function () { tulis('Verifikasi gagal. Mencoba lagi.'); setTimeout(ulang, 1500); });
  }
  function pasang() {
    if (!window.turnstile || (kotak && kotak.isConnected)) return;
    var tombol = document.querySelector('form button[type=submit]');
    if (!tombol) return;
    var form = tombol.closest('form'), acuan = tombol;
    while (acuan.parentElement !== form && acuan.parentElement.children.length === 1) acuan = acuan.parentElement;
    siap = false;
    kotak = document.createElement('div');
    kotak.style.cssText = 'margin-top:24px;min-height:65px';
    var tempat = document.createElement('div');
    pesan = document.createElement('p');
    pesan.setAttribute('role', 'status');
    pesan.style.cssText = 'margin:4px 0 0;font-size:13px;color:#dc2626';
    kotak.append(tempat, pesan);
    acuan.parentElement.insertBefore(kotak, acuan);
    id = window.turnstile.render(tempat, { sitekey: '__SITUS__', size: 'flexible', language: 'id', theme: gelap(kotak) ? 'dark' : 'light', callback: kirim, 'error-callback': function (kode) {
      tulis(/^1102/.test(kode) ? 'Domain panel ini belum didaftarkan di Turnstile.' : 'Verifikasi Cloudflare gagal dimuat (' + kode + ').');
      return true;
    } });
  }
  // Sebelum lolos, tombol login tidak mengirim apa pun. Server juga menolaknya.
  window.addEventListener('submit', function (event) {
    if (siap) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pesan && !pesan.textContent) tulis('Tunggu sampai verifikasi Cloudflare selesai.');
  }, true);
  window.pteroTurnstile = function () {
    new MutationObserver(pasang).observe(document.documentElement, { childList: true, subtree: true });
    pasang();
  };
  var skrip = document.createElement('script');
  skrip.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=pteroTurnstile';
  skrip.async = true;
  skrip.onerror = function () { alert('Verifikasi Cloudflare tidak bisa dimuat. Matikan pemblokir iklan atau VPN, lalu muat ulang halaman.'); };
  document.head.append(skrip);
})();
JS
GARAM=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
(umask 077; cat > "$DIR/kunci.php" <<PHP
<?php return ['situs' => '$SITE', 'rahasia' => '$RAHASIA', 'garam' => '$GARAM', 'alamat' => '${ALAMAT//[^A-Za-z0-9:\/._-]/}'];
PHP
)
chown -R "root:$GRUP" "$DIR"
chmod 750 "$DIR"; chmod 640 "$DIR"/*

touch "$INI"
grep -qxF "$TANDA" "$INI" || { [ ! -s "$INI" ] || [ -z "$(tail -c1 "$INI")" ] || echo >> "$INI"; echo "$TANDA" >> "$INI"; }
chmod 644 "$INI"
muat_ulang_php

# Dicek langsung di VPS ini. Bila gerbangnya tidak tampil, semuanya dikembalikan.
SKEMA=${ALAMAT%%://*}; PORT=$(printf '%s' "$ALAMAT" | sed -nE 's#^https?://[^/:]+:([0-9]+).*#\1#p'); PORT=${PORT:-$([ "$SKEMA" = https ] && echo 443 || echo 80)}
ambil() { curl -sk -m 15 "$@" "$SKEMA://$HOST:$PORT/auth/login" || true; }
HASIL=$(ambil --resolve "$HOST:$PORT:127.0.0.1")
case $HASIL in *gerbang_turnstile*) ;; *) HASIL=$(ambil);; esac
case $HASIL in
  *gerbang_turnstile*) ;;
  *) lepas; gagal "Gerbang tidak tampil di $ALAMAT/auth/login, jadi pemasangan dibatalkan dan panel kembali seperti semula.";;
esac

info "Selesai. Turnstile aktif di $ALAMAT/auth/login"
echo "Muat ulang halaman login panel. Kotak Cloudflare ada di atas tombol LOGIN. Kalau bermasalah, hapus dengan:"
echo "  sudo bash $0 hapus"
