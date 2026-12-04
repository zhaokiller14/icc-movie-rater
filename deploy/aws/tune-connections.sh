#!/usr/bin/env bash
# Raises connection limits so ~1000 phones can stay connected at once.
# Safe to run more than once. Called by setup-server.sh; run it by hand on a
# server set up before it existed:  bash ~/icc-movie-rater/deploy/aws/tune-connections.sh
#
# Why: every phone keeps a Socket.io connection open, and nginx needs two
# connections per phone (phone -> nginx, nginx -> backend). Ubuntu's default of
# 768 worker_connections x 2 workers = 1536 capped a load test at ~756 phones;
# past that nginx answered 500 and refused new connections.
set -euo pipefail

CONF=/etc/nginx/nginx.conf

echo "==> nginx: worker_connections 8192, worker_rlimit_nofile 32768"
sudo sed -i -E 's/^(\s*)worker_connections\s+[0-9]+;/\1worker_connections 8192;/' "$CONF"
if ! grep -qE '^\s*worker_rlimit_nofile' "$CONF"; then
  sudo sed -i -E 's/^(worker_processes\s+[^;]+;)/\1\nworker_rlimit_nofile 32768;/' "$CONF"
fi
sudo nginx -t
sudo systemctl reload nginx
grep -E 'worker_(connections|rlimit_nofile|processes)' "$CONF"

echo "==> backend (pm2) open-file limit"
PID=$(pm2 pid icc-backend 2>/dev/null || true)
if [ -n "${PID:-}" ] && [ "$PID" != "0" ]; then
  LIMIT=$(awk '/Max open files/ {print $4}' "/proc/$PID/limits")
  echo "icc-backend may open $LIMIT files"
  if [ "$LIMIT" != "unlimited" ] && [ "$LIMIT" -lt 8192 ]; then
    # The pm2 daemon was started from a shell (limit 1024), not by systemd.
    # Restart it under systemd, whose pm2 unit has no such limit.
    echo "Too low: restarting pm2 under systemd"
    pm2 save
    pm2 kill
    sudo systemctl restart "pm2-$USER"
    sleep 3
    PID=$(pm2 pid icc-backend)
    echo "icc-backend may now open $(awk '/Max open files/ {print $4}' "/proc/$PID/limits") files"
  fi
else
  echo "icc-backend is not running under pm2; skipped"
fi
