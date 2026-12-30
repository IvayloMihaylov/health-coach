#!/bin/bash
# Copies Health Coach to the NAS web share. Nothing in the "data" folder there (settings, keys, history) is touched.
#   ./nas/deploy.sh                 -> /Volumes/Web/coach   (the Web share must be mounted in Finder first)
#   ./nas/deploy.sh /some/folder    -> another place, e.g. a second copy for testing
set -euo pipefail
cd "$(dirname "$0")/.."
DEST="${1:-/Volumes/Web/coach}"
[ -d "$(dirname "$DEST")" ] || { echo "Cannot see $(dirname "$DEST"). In Finder: Go, Connect to Server, then open the NAS's Web share."; exit 1; }
mkdir -p "$DEST/lib" "$DEST/data"

# The home-screen icons are drawn by make-icon.swift the first time (needs Apple's Command Line Tools).
if [ ! -f web/icon-512.png ]; then
  T=$(mktemp -d)
  swiftc -O -o "$T/make-icon" make-icon.swift && "$T/make-icon" --square "$T/icon-1024.png" >/dev/null
  for S in 180 192 512; do sips -z $S $S "$T/icon-1024.png" --out "web/icon-$S.png" >/dev/null; done
  rm -rf "$T"
fi

# The screen: the same files the Mac app uses.
for F in index.html style.css app.js view.js settings.js icons.js radar.js bridge.js manifest.webmanifest icon-180.png icon-192.png icon-512.png; do cp "web/$F" "$DEST/$F"; done
cp web/lib/*.js "$DEST/lib/"

# The NAS side.
for F in api.php calendar.php lib.php ical.php; do cp "nas/$F" "$DEST/$F"; done
[ -f "$DEST/config.php" ] || cp nas/config.php "$DEST/config.php"      # your own edits to config.php are kept
if [ ! -f "$DEST/cacert.pem" ]; then
  for C in nas/cacert.pem /etc/ssl/cert.pem; do [ -f "$C" ] && { cp "$C" "$DEST/cacert.pem"; break; }; done
fi

# Browsers must always ask the NAS whether a file has changed, so an update shows at once.
cat > "$DEST/.htaccess" <<'H'
DirectoryIndex index.html
AddType application/manifest+json .webmanifest
<IfModule mod_headers.c>
  <FilesMatch "\.(html|js|css|webmanifest)$">
    Header set Cache-Control "no-cache"
  </FilesMatch>
</IfModule>
H
# The data folder is never served.
printf 'Require all denied\n' > "$DEST/data/.htaccess"
find "$DEST" -name .DS_Store -delete 2>/dev/null || true
find "$DEST" -name '._*' -delete 2>/dev/null || true

# PHP on the NAS keeps a compiled copy of each file for up to a minute. Ask it to drop those, so the update is live now.
URL="${COACH_URL:-http://nas.local/$(basename "$DEST")}"
printf '<?php if (function_exists("opcache_reset")) { opcache_reset(); } echo "fresh";' > "$DEST/_fresh.php"
curl -s -m 8 "$URL/_fresh.php" >/dev/null 2>&1 || true
rm -f "$DEST/_fresh.php"
echo "Copied to $DEST  ($URL/)"
