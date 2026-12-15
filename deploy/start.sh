#!/bin/sh
# Starts the label service and the web server in one container.
# /data is the volume (web/data is a link to it): scans, links and caches survive a deploy.
set -e
mkdir -p /data

# product data is read-only and comes with the image, so a deploy updates it
ln -sfn /app/seed/app.db /data/app.db
# the caches start from the copies in the image, then belong to the volume
for f in learned.db names.db; do
  [ -f "/data/$f" ] || { [ -f "/app/seed/$f" ] && cp "/app/seed/$f" "/data/$f"; } || true
done

(cd /app/pipeline && exec python -m src.serve) &

cd /app/web
exec node node_modules/next/dist/bin/next start -H 0.0.0.0 -p "${PORT:-3000}"
