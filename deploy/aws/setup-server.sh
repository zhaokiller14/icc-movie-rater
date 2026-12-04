#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 EC2 server for the ICC backend.
#
# Usage (as the default "ubuntu" user):
#   bash setup-server.sh <api-domain> <frontend-url> <email> [branch]
# Example:
#   bash setup-server.sh api.cineradio.tn https://icc-8th-edition.d1abc.amplifyapp.com you@example.com icc-8th-edition
#
# Before running: the api-domain DNS A record must already point at this server's
# Elastic IP, and ports 80/443 must be open in the security group (certbot needs them).
set -euo pipefail

API_DOMAIN="${1:?api domain required}"
FRONTEND_URL="${2:?frontend url required}"
EMAIL="${3:?email required for Lets Encrypt expiry notices}"
BRANCH="${4:-main}"
REPO="https://github.com/zhaokiller14/icc-movie-rater.git"
APP_DIR="$HOME/icc-movie-rater"

echo "==> System packages"
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl git nginx certbot python3-certbot-nginx

echo "==> Node.js 20"
if ! command -v node >/dev/null || ! node -v | grep -q '^v20'; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
sudo npm install -g pm2

echo "==> 1 GB swap (headroom for npm ci / nest build)"
if [ ! -f /swapfile ]; then
  sudo fallocate -l 1G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> Code ($BRANCH)"
[ -d "$APP_DIR" ] || git clone "$REPO" "$APP_DIR"
cd "$APP_DIR"
git fetch origin
git checkout "$BRANCH"
git pull --ff-only origin "$BRANCH"

echo "==> backend/.env"
if [ ! -f backend/.env ]; then
  read -rsp "Paste the Supabase DATABASE_URL (input hidden): " DB_URL; echo
  umask 077
  cat > backend/.env <<EOF
DATABASE_URL=$DB_URL
FRONTEND_URL=$FRONTEND_URL
PORT=3000
EOF
else
  echo "backend/.env already exists, leaving it as is"
fi

echo "==> Build and start backend"
cd "$APP_DIR/backend"
npm ci
npm run build
pm2 startOrReload ecosystem.config.js
pm2 save
sudo env PATH="$PATH" pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null

echo "==> nginx"
sudo sed "s/__API_DOMAIN__/$API_DOMAIN/g" "$APP_DIR/deploy/aws/nginx-api.conf" \
  | sudo tee /etc/nginx/sites-available/icc-api >/dev/null
sudo ln -sf /etc/nginx/sites-available/icc-api /etc/nginx/sites-enabled/icc-api
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
bash "$APP_DIR/deploy/aws/tune-connections.sh"

echo "==> HTTPS certificate (Let's Encrypt)"
sudo certbot --nginx -d "$API_DOMAIN" -m "$EMAIL" --agree-tos --no-eff-email --redirect -n

echo "==> Health check"
sleep 2
curl -fsS "https://$API_DOMAIN/health" && echo && echo "Backend is live at https://$API_DOMAIN"
