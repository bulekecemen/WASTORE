#!/bin/bash
# Siapkan database MySQL/MariaDB untuk bot di VPS panel Pterodactyl. Jalankan sebagai root di VPS.
# Database panel tidak diubah; bot memakai database dan user sendiri.
siapkan_mysql() {
  local DB=akszynstore USERDB=akszyn PORT=3307 SANDI GATEWAY URL FOLDER PROXY JAWAB ENVF
  [ "$(id -u)" = 0 ] || { echo "GAGAL: jalankan sebagai root"; return 1; }
  command -v docker >/dev/null || { echo "GAGAL: docker tidak ada. Jalankan di VPS tempat server bot berada"; return 1; }
  command -v mysql >/dev/null || { echo "GAGAL: MySQL/MariaDB tidak ada di VPS ini"; return 1; }
  mysql -e "SELECT 1" >/dev/null 2>&1 || { echo "GAGAL: root tidak bisa masuk ke MySQL. Coba: mysql -u root -p"; return 1; }
  PROXY=$(command -v systemd-socket-proxyd || ls /usr/lib/systemd/systemd-socket-proxyd /lib/systemd/systemd-socket-proxyd 2>/dev/null | head -1)
  [ -n "$PROXY" ] || { echo "GAGAL: systemd-socket-proxyd tidak ada"; return 1; }
  GATEWAY=$(docker network inspect pterodactyl_nw -f '{{(index .IPAM.Config 0).Gateway}}' 2>/dev/null)
  [[ $GATEWAY =~ ^[0-9]+(\.[0-9]+){3}$ ]] || GATEWAY=172.18.0.1

  # Folder server bot dikenali dari package.json-nya.
  FOLDER=$(grep -ls '"name": "akszynowner"' "${VOLUMES:-/var/lib/pterodactyl/volumes}"/*/package.json 2>/dev/null)
  [ -n "$FOLDER" ] || { echo "GAGAL: server bot tidak ditemukan di VPS ini"; return 1; }
  if [ "$(echo "$FOLDER" | wc -l)" -gt 1 ]; then
    echo "Ada beberapa server bot:"; echo "$FOLDER" | sed 's#/package.json##' | nl
    read -rp "Pilih nomornya: " JAWAB
    [[ $JAWAB =~ ^[0-9]+$ ]] || { echo "GAGAL: nomor tidak dikenal"; return 1; }
    FOLDER=$(echo "$FOLDER" | sed -n "${JAWAB}p")
    [ -n "$FOLDER" ] || { echo "GAGAL: nomor tidak dikenal"; return 1; }
    DB="akszyn_$(basename "$(dirname "$FOLDER")" | cut -c1-8)"; USERDB=$DB
  fi
  FOLDER=$(dirname "$FOLDER"); ENVF="$FOLDER/.env"

  echo "Server bot : $FOLDER"
  echo "Database   : $DB (baru, terpisah dari database panel)"
  read -rp "Lanjutkan? ketik ya: " JAWAB
  [ "$JAWAB" = ya ] || { echo "Dibatalkan."; return 1; }

  SANDI=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
  mysql <<EOF || { echo "GAGAL: database tidak bisa dibuat"; return 1; }
CREATE DATABASE IF NOT EXISTS \`$DB\` CHARACTER SET utf8mb4;
CREATE USER IF NOT EXISTS '$USERDB'@'127.0.0.1' IDENTIFIED BY '$SANDI';
ALTER USER '$USERDB'@'127.0.0.1' IDENTIFIED BY '$SANDI';
CREATE USER IF NOT EXISTS '$USERDB'@'localhost' IDENTIFIED BY '$SANDI';
ALTER USER '$USERDB'@'localhost' IDENTIFIED BY '$SANDI';
GRANT ALL PRIVILEGES ON \`$DB\`.* TO '$USERDB'@'127.0.0.1';
GRANT ALL PRIVILEGES ON \`$DB\`.* TO '$USERDB'@'localhost';
FLUSH PRIVILEGES;
EOF

  # MySQL tetap hanya membuka 127.0.0.1. Penerus ini hanya mendengar di jaringan Docker, bukan internet.
  cat > "${UNITS:-/etc/systemd/system}/akszyn-mysql.socket" <<EOF
[Unit]
Description=Jalur MySQL untuk bot AkszynStore

[Socket]
ListenStream=$GATEWAY:$PORT
FreeBind=true

[Install]
WantedBy=sockets.target
EOF
  cat > "${UNITS:-/etc/systemd/system}/akszyn-mysql.service" <<EOF
[Unit]
Description=Jalur MySQL untuk bot AkszynStore
Requires=akszyn-mysql.socket
After=akszyn-mysql.socket

[Service]
ExecStart=$PROXY 127.0.0.1:3306
DynamicUser=yes
EOF
  systemctl daemon-reload
  systemctl enable akszyn-mysql.socket >/dev/null 2>&1
  systemctl restart akszyn-mysql.socket || { echo "GAGAL: jalur MySQL tidak bisa dinyalakan"; return 1; }
  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    ufw allow from "${GATEWAY%.*.*}.0.0/16" to "$GATEWAY" port $PORT proto tcp >/dev/null
  fi
  mysql --no-defaults -h "$GATEWAY" -P $PORT -u "$USERDB" -p"$SANDI" "$DB" -e "SELECT 1" >/dev/null 2>&1 || { echo "GAGAL: database sudah dibuat, tetapi jalurnya belum bisa dipakai"; return 1; }

  URL="mysql://$USERDB:$SANDI@$GATEWAY:$PORT/$DB"
  touch "$ENVF"
  sed -i '/^MYSQL_URL=/d' "$ENVF"
  [ -z "$(tail -c1 "$ENVF")" ] || echo >> "$ENVF"
  echo "MYSQL_URL=$URL" >> "$ENVF"
  chown --reference="$FOLDER/package.json" "$ENVF"; chmod 600 "$ENVF"
  echo "BERHASIL: MySQL siap dan sudah ditulis ke .env bot. Sekarang tekan Restart di panel."
}
siapkan_mysql
