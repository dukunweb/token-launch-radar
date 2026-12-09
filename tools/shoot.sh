#!/bin/sh
# Capture the three screenshots from a built out/ (run main.ts first), with headless Chrome.
#   sh tools/shoot.sh [out-dir] [chrome]
set -e
OUT=${1:-out}
CHROME=${2:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
PAGE="file://$(cd "$OUT" && pwd)/dashboard/index.html"
mkdir -p screenshots
shot() {
  set -- "$1" "$2" "${3:-1440}"
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --window-size=1440,${3:-1440} --virtual-time-budget=1500 --screenshot="screenshots/$1.png" "$PAGE$2" 2>/dev/null
}
shot 1-board '#/board' 1300
shot 2-detail '#/p/gauntlet' 1220
shot 3-filtered '#/board?tab=early&rising=1&min=10000000&sort=drop&dir=desc' 1240
ls -l screenshots
