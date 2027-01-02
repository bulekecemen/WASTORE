#!/usr/bin/env bash
# Pasang Cloudflare Turnstile di halaman login panel Pterodactyl (1.x dan 2.x) pada VPS dengan Nginx dan PHP-FPM.
#   Pasang : sudo bash pasang-turnstile.sh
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
echo "Buat widget di dash.cloudflare.com, menu Turnstile, dengan Hostname: $HOST"
read -rp "Site Key   : " SITE
read -rsp "Secret Key : (tidak terlihat saat ditempel) " RAHASIA; echo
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
// Gerbang Turnstile untuk halaman /auth panel Pterodactyl. Dipasang oleh pasang-turnstile.sh.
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
    $agent = (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
    $sign = static fn (string $until): string => hash_hmac('sha256', $until . '|' . $agent, $conf['garam']);
    [$until, $mac] = explode('.', (string) ($_COOKIE['ptero_ts'] ?? ''), 2) + ['', ''];
    if (ctype_digit($until) && (int) $until > time() && hash_equals($sign($until), $mac)) {
        return;
    }

    header('Cache-Control: no-store');
    header('X-Robots-Tag: noindex');
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $error = '';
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
        if ($ok) {
            $until = (string) (time() + 3600);
            setcookie('ptero_ts', $until . '.' . $sign($until), ['expires' => (int) $until, 'path' => '/', 'secure' => str_starts_with($conf['alamat'], 'https://'), 'httponly' => true, 'samesite' => 'Lax']);
            header('Location: /' . ltrim(str_replace('\\', '/', $uri), '/'), true, 303);
            exit;
        }
        $error = 'Verifikasi gagal atau kedaluwarsa. Coba lagi.';
    } elseif (! in_array($method, ['GET', 'HEAD'], true)) {
        http_response_code(403);
        header('Content-Type: application/json');
        echo json_encode(['errors' => [['code' => 'TurnstileRequired', 'status' => '403', 'detail' => 'Verifikasi keamanan kedaluwarsa. Muat ulang halaman ini, lalu coba lagi.']]]);
        exit;
    }
    $site = htmlspecialchars($conf['situs'], ENT_QUOTES);
    header('Content-Type: text/html; charset=utf-8');
    header("Content-Security-Policy: default-src 'none'; script-src https://challenges.cloudflare.com 'sha256-" . base64_encode(hash('sha256', $script = 'function lolos(){document.getElementById("f").submit()}', true)) . "'; frame-src https://challenges.cloudflare.com; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    echo <<<HTML
<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verifikasi keamanan</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b2733;color:#e5e8eb;font:16px/1.5 system-ui,sans-serif}main{padding:24px;max-width:340px}h1{font-size:24px;margin:0 0 8px}p{margin:0 0 20px;color:#b3bcc5}.salah{color:#ffb4a8}form{min-height:65px}</style>
<script>{$script}</script><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script></head>
<body><main><h1>Verifikasi keamanan</h1><p>Selesaikan pemeriksaan ini untuk membuka halaman login.</p><p class="salah">{$error}</p>
<form id="f" method="post"><input type="hidden" name="gerbang_turnstile" value="1"><div class="cf-turnstile" data-sitekey="{$site}" data-callback="lolos" data-language="id" data-theme="dark"></div></form>
<noscript>Halaman ini membutuhkan JavaScript.</noscript></main></body></html>
HTML;
    exit;
})();
PHP
GARAM=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
(umask 077; cat > "$DIR/kunci.php" <<PHP
<?php return ['situs' => '$SITE', 'rahasia' => '$RAHASIA', 'garam' => '$GARAM', 'alamat' => '${ALAMAT//[^A-Za-z0-9:\/._-]/}'];
PHP
)
chown -R "root:$GRUP" "$DIR"
chmod 750 "$DIR"; chmod 640 "$DIR"/*.php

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
echo "Buka di mode penyamaran untuk mencobanya. Kalau bermasalah, hapus dengan:"
echo "  sudo bash $0 hapus"
