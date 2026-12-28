#!/bin/bash
# Runs inside cage as billboard-kiosk: waits for the service, then shows the Player.
set -u
here=$(dirname "$(readlink -f "$0")")
url="http://localhost:${BILLBOARD_PORT:-3000}"
profile="$HOME/chrome"

# Chrome never retries a page that failed to open, so wait until there is something to show.
until "$here/node" -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' "$url/api/health"; do
  sleep 1
done

# After a power cut Chrome believes its profile is still in use.
rm -f "$profile"/Singleton*

# BILLBOARD_CHROME_FLAGS is split into words on purpose.
# shellcheck disable=SC2086
exec google-chrome-stable \
  --kiosk --ozone-platform=wayland --user-data-dir="$profile" \
  --no-first-run --no-default-browser-check --noerrdialogs --hide-crash-restore-bubble \
  --disable-features=Translate --password-store=basic --disable-pinch --overscroll-history-navigation=0 \
  ${BILLBOARD_CHROME_FLAGS:-} "$url/player/?screen"
