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

args=(google-chrome-stable \
  --kiosk --ozone-platform=wayland --user-data-dir="$profile" \
  --no-first-run --no-default-browser-check --noerrdialogs --hide-crash-restore-bubble \
  --disable-features=Translate --password-store=basic --disable-pinch --overscroll-history-navigation=0)
# BILLBOARD_CHROME_FLAGS is split into words on purpose.
# shellcheck disable=SC2206
args+=(${BILLBOARD_CHROME_FLAGS:-})
args+=("$url/player/?screen")

# Hold an idle and sleep inhibitor for exactly as long as Chrome runs: it dies with the kiosk
# session, so stopping the kiosk or uninstalling releases it. Some sessions are not allowed to
# block sleep; playback must go on without the inhibitor rather than not at all.
inhibit=(systemd-inhibit --what=idle:sleep --mode=block --who=Billboard --why=Billboard-kiosk-playback)
if "${inhibit[@]}" true 2>/dev/null; then
  exec "${inhibit[@]}" "${args[@]}"
else
  echo "This session could not block system sleep, so the computer's own settings decide." >&2
  exec "${args[@]}"
fi
