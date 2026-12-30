#!/bin/bash
# Builds "Health Coach.app" from the files in this folder.
# Needs only Apple's Command Line Tools (xcode-select --install). No other downloads or dependencies.
#   ./build.sh            build into build/
#   ./build.sh --install  build, then copy into /Applications
set -euo pipefail
cd "$(dirname "$0")"

NAME="Health Coach"
APP="build/$NAME.app"
rm -rf build
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

echo "Compiling…"
BINARIES=()
for ARCH in arm64 x86_64; do
  if swiftc -O -swift-version 5 -target "$ARCH-apple-macos12.0" -o "build/coach-$ARCH" Sources/*.swift 2>build/compile-$ARCH.log; then
    BINARIES+=("build/coach-$ARCH")
  else
    echo "Could not compile for $ARCH:"; cat "build/compile-$ARCH.log"
  fi
done
[ ${#BINARIES[@]} -gt 0 ] || { echo "Build failed"; exit 1; }
lipo -create "${BINARIES[@]}" -output "$APP/Contents/MacOS/HealthCoach"
rm -f build/coach-* build/compile-*.log

echo "Assembling the app…"
cp Info.plist "$APP/Contents/Info.plist"
cp -R web "$APP/Contents/Resources/web"
find "$APP" -name .DS_Store -delete

swiftc -O -o build/make-icon make-icon.swift
build/make-icon build/icon-1024.png
ICONSET=build/AppIcon.iconset
mkdir -p "$ICONSET"
for SIZE in 16 32 128 256 512; do
  sips -z $SIZE $SIZE build/icon-1024.png --out "$ICONSET/icon_${SIZE}x${SIZE}.png" >/dev/null
  sips -z $((SIZE * 2)) $((SIZE * 2)) build/icon-1024.png --out "$ICONSET/icon_${SIZE}x${SIZE}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET" build/make-icon

xattr -cr "$APP"

# Sign with a fixed local identity, kept in its own small keychain inside this folder (signing/).
# A fixed identity means macOS treats every rebuilt version as the same app, so the saved API keys and the
# calendar permission carry over. If anything here fails, the app is still signed, just without that benefit.
SIGN_DIR="$PWD/signing"; KC="$SIGN_DIR/health-coach-signing.keychain-db"; KC_PW="health-coach-local-signing"
sign_local() {
  if [ ! -f "$KC" ]; then
    mkdir -p "$SIGN_DIR"; T=$(mktemp -d)
    printf '[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=Health Coach Local Signing\n[ext]\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n' > "$T/c.cnf"
    /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/k.pem" -out "$T/c.pem" -days 9000 -config "$T/c.cnf" 2>/dev/null || return 1
    /usr/bin/openssl pkcs12 -export -inkey "$T/k.pem" -in "$T/c.pem" -out "$T/id.p12" -passout pass:coach -name "Health Coach Local Signing" 2>/dev/null || return 1
    security create-keychain -p "$KC_PW" "$KC" || return 1
    security set-keychain-settings "$KC"
    security unlock-keychain -p "$KC_PW" "$KC" || return 1
    security import "$T/id.p12" -k "$KC" -P coach -T /usr/bin/codesign >/dev/null || return 1
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KC_PW" "$KC" >/dev/null 2>&1 || return 1
    rm -rf "$T"
  fi
  security unlock-keychain -p "$KC_PW" "$KC" || return 1
  local ID; ID=$(security find-identity -p codesigning "$KC" | awk '/Health Coach Local Signing/{print $2; exit}')
  [ -n "$ID" ] || return 1
  codesign --force --sign "$ID" --keychain "$KC" "$APP" 2>/dev/null || return 1
}
if sign_local; then echo "Signed with the fixed local identity."; else echo "Fixed identity unavailable; signing ad hoc."; codesign --force --sign - "$APP"; fi
codesign --verify --strict "$APP"
echo "Built: $APP ($(lipo -archs "$APP/Contents/MacOS/HealthCoach"))"

if [ "${1:-}" = "--install" ]; then
  osascript -e "tell application \"$NAME\" to quit" >/dev/null 2>&1 || true
  sleep 1
  rm -rf "/Applications/$NAME.app"
  cp -R "$APP" "/Applications/$NAME.app"
  echo "Installed: /Applications/$NAME.app"
fi
