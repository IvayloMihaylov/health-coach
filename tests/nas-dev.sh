#!/bin/bash
# Developer helper: puts a test copy next to the real one on the NAS, wired to the stand-in services in tests/nas-mock.
#   ./tests/nas-dev.sh up     -> <share>/coach-dev, with mock keys
#   ./tests/nas-dev.sh down   -> removes it
# NAS_SHARE = the mounted Web share, NAS_URL = how the NAS is reached on the network.
cd "$(dirname "$0")/.."
SHARE=${NAS_SHARE:-/Volumes/Web}; URL=${NAS_URL:-http://nas.local}; D="$SHARE/coach-dev"
if [ "$1" = "down" ]; then rm -rf "$D"; echo "Removed $D"; exit 0; fi
COACH_URL="$URL/coach-dev" ./nas/deploy.sh "$D" | tail -1
mkdir -p "$D/mock" && cp tests/nas-mock/* tests/nas-mock/.htaccess "$D/mock/"
M="http://127.0.0.1/coach-dev/mock/mock.php"; G='<?php exit; ?>'
printf '%s\n{"garmin":"%s","gemini":"%s","openai":"%s","intervals":"%s"}' "$G" $M $M $M $M > "$D/data/dev.php"
printf '%s\n{"garmin":"good-garmin-key-1234567890","gemini":"good-gemini-key-1234567890","openai":"good-openai-key-1234567890","intervals":"good-intervals-key-1234567890"}' "$G" > "$D/data/keys.php"
curl -s "$URL/coach-dev/mock/mock.php/__reset" >/dev/null && echo "Test copy ready: $URL/coach-dev/"
