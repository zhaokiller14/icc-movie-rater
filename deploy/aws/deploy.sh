#!/usr/bin/env bash
# Redeploy the backend after pushing changes to GitHub. Run on the EC2 server:
#   bash ~/icc-movie-rater/deploy/aws/deploy.sh
# Restarting drops sockets for a few seconds; phones reconnect and resync on
# their own, but avoid deploying while a rating session is open.
set -euo pipefail

cd "$HOME/icc-movie-rater"
git pull --ff-only

cd backend
npm ci
npm run build
pm2 reload icc-backend
sleep 3
curl -fsS http://127.0.0.1:3000/health && echo && echo "Deployed $(git rev-parse --short HEAD)"
