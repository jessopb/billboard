#!/bin/bash
# A read-only report of everything that matters for unattended playback.
# Usage: sudo /opt/billboard/current/diagnose.sh
# It changes nothing, and prints no passwords or keys: settings are read but never shown.
set -u

settings=/etc/billboard/billboard.env
port=$(. "$settings" 2>/dev/null; echo "${BILLBOARD_PORT:-3000}")
server=$(. "$settings" 2>/dev/null; echo "${BILLBOARD_SERVER:-}")
[ "$(id -u)" = 0 ] || echo "Some checks need root; run this with sudo to see everything." >&2

echo "== Services =="
for unit in billboard.service billboard-kiosk.service billboard-kiosk-watchdog.timer; do
  active=$(systemctl is-active "$unit" 2>/dev/null) || true
  boot=$(systemctl is-enabled "$unit" 2>/dev/null) || true
  echo "$unit: ${active:-unknown} now, ${boot:-unknown} at startup"
done

restarts=/run/billboard/watchdog/restarts
if [ -s "$restarts" ]; then
  echo "The watchdog last restarted the browser at $(date -d "@$(( $(tail -n 1 "$restarts") / 1000 ))")."
else
  echo "The watchdog has not restarted the browser since startup."
fi

echo
echo "== Sleep inhibitors =="
# Root sees everyone's; without root only this session's.
if inhibitors=$(systemd-inhibit --list 2>/dev/null); then tail -n +2 <<<"$inhibitors"; else echo "Could not list inhibitors."; fi

echo
echo "== Display =="
for card in /sys/class/drm/*; do
  [ -r "$card/status" ] || continue
  echo "$(basename "$card"): $(cat "$card/status")"
done
blank=$(cat /sys/module/kernel/parameters/consoleblank 2>/dev/null || echo '?')
echo "Console blanking after $blank seconds (0 = never; the kiosk session also holds an inhibitor)"

echo
echo "== Disk =="
df -h / /var/lib/billboard /opt/billboard 2>/dev/null

echo
echo "== Local service (port $port) =="
health=$(curl -fsS --max-time 5 "http://localhost:$port/api/health" 2>/dev/null) || health=''
if [ -z "$health" ]; then
  echo "Not answering. The screen keeps playing what it loaded; see journalctl -u billboard -e."
else
  seen=$(grep -o '"playerLastSeenMs":[0-9]\+' <<<"$health" | cut -d: -f2)
  if [ -n "$seen" ]; then
    echo "Healthy; the Player answered $(( $(date +%s) * 1000 - seen )) ms ago."
  else
    echo "Healthy, but the Player has not answered since the service started."
  fi
fi

echo
echo "== Central server =="
if [ -n "$server" ]; then
  if curl -fsS --max-time 8 "$server/api/health" >/dev/null 2>&1; then
    reach="reachable"
  else
    reach="not reachable (offline, or the address is wrong); the screen keeps playing its own copy"
  fi
  session=$(curl -fsS --max-time 5 "http://localhost:$port/api/session" 2>/dev/null) || session=''
  if [ -z "$session" ]; then
    echo "$server: $reach. Whether this screen is linked is unknown, as the local service is not answering."
  elif grep -q '"managedBy":"[^"]' <<<"$session"; then
    echo "$server: $reach. This screen is linked to it."
  else
    echo "$server: $reach. This screen is not linked yet; the TV shows how to add it."
  fi
else
  echo "None configured; this kiosk works entirely on its own."
fi

echo
echo "For messages: journalctl -u billboard -u billboard-kiosk -u billboard-kiosk-watchdog -e"
