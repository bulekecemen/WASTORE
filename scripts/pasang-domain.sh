#!/bin/bash
# Hubungkan subdomain ke web jadibot lewat Nginx dan HTTPS. Jalankan sebagai root di VPS panel.
pasang_web() {
  local D A F=/etc/nginx/sites-available/jadibot.conf L=/etc/nginx/sites-enabled/jadibot.conf
  read -rp "Alamat bot (contoh bot.domainanda.com): " D
  read -rp "IP dan port server bot (contoh 123.45.67.89:25570): " A
  [[ $D =~ ^[a-z0-9-]+(\.[a-z0-9-]+){2,}$ ]] || { echo "GAGAL: alamat bot salah tulis"; return; }
  [[ $A =~ ^[a-zA-Z0-9.-]+:[0-9]+$ ]] || { echo "GAGAL: IP dan port salah tulis"; return; }
  command -v nginx >/dev/null || { echo "GAGAL: nginx tidak ada di VPS ini"; return; }
  grep -rlswF -- "$D" /etc/nginx/sites-enabled /etc/nginx/conf.d | grep -v jadibot.conf && { echo "GAGAL: alamat itu sudah dipakai file di atas"; return; }
  curl -fsm 10 "http://$A/api/pembaruan" | grep '"kode"' >/dev/null || { echo "GAGAL: web bot belum menyala di $A"; return; }
  cat > "$F" <<EOF
server {
    listen 80;
    server_name $D;
    client_max_body_size 6m;
    location / {
        proxy_pass http://$A;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
  ln -sf "$F" "$L"
  nginx -t || { unlink "$L"; echo "GAGAL: pengaturan dibatalkan, panel tidak berubah"; return; }
  systemctl reload nginx
  apt-get install -y certbot python3-certbot-nginx
  certbot --nginx --redirect -d "$D" && echo "BERHASIL: buka https://$D" || echo "GAGAL: HTTPS belum terpasang"
}
pasang_web
