#!/bin/sh
# Container start: copy tracked seed data into the (possibly empty, PVC-mounted) /app/data without
# overwriting existing files, then start the app. Busybox `cp -rn` was unreliable, hence the loop.
set -e
SEED=/app/data-seed
DEST=/app/data
if [ -d "$SEED" ]; then
  (cd "$SEED" && find . -type f) | while IFS= read -r f; do
    if [ ! -e "$DEST/$f" ]; then
      mkdir -p "$(dirname "$DEST/$f")"
      cp "$SEED/$f" "$DEST/$f"
    fi
  done
fi
exec node server.js
