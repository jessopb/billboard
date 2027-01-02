#!/bin/bash
# Restarts the kiosk when its browser stops answering, at most three times in ten minutes.
# It keeps trying at that pace, as nobody may be there to help.
# Run as root every 30 seconds by billboard-kiosk-watchdog.timer. Reads nothing but its own
# state under /run/billboard, which is empty again after a reboot.
#
# The Player tells the local service it is playing every few seconds, so:
# - the local service down is not a frozen browser (the screen keeps playing), and
# - an unreachable central server or a long static slide changes nothing either.
# Only a healthy service that has stopped hearing from the Player means the browser is stuck.
set -u

port=$(. /etc/billboard/billboard.env 2>/dev/null; echo "${BILLBOARD_PORT:-3000}")
state=/run/billboard/watchdog
restarts=$state/restarts
stale_after_ms=60000
settling_s=120
calm_down_ms=600000
max_restarts=3

# Without these two there is nothing to judge, and restarting would not be our call.
systemctl is-active --quiet billboard-kiosk.service || exit 0
systemctl is-active --quiet billboard.service || exit 0
health=$(curl -fsS --max-time 5 "http://localhost:$port/api/health" 2>/dev/null) || exit 0

# Someone pressed Ctrl+Alt+F2 to work on this computer. The browser may pause while it isn't
# shown, and a restart would take the screen away from them.
[ "$(cat /sys/class/tty/tty0/active 2>/dev/null || echo tty1)" = tty1 ] || exit 0

now=$(( $(date +%s) * 1000 ))
seen=$(grep -o '"playerLastSeenMs":[0-9]\+' <<<"$health" | cut -d: -f2)
if [ -n "$seen" ] && [ $(( now - seen )) -lt $stale_after_ms ]; then
  # All is well. Between 3 and 5 at night, start using a Chrome that was updated since the kiosk started.
  case $(date +%H) in 03 | 04) ;; *) exit 0 ;; esac
  updated=$(stat -c %Y /var/lib/dpkg/info/google-chrome-stable.list 2>/dev/null) || exit 0
  mono=$(systemctl show billboard-kiosk.service -p ActiveEnterTimestampMonotonic --value)
  [ -n "$mono" ] || exit 0
  started=$(( now / 1000 - $(cut -d. -f1 /proc/uptime) + mono / 1000000 ))
  if [ "$updated" -gt "$started" ]; then
    echo "Restarting the kiosk to use the updated Chrome." >&2
    systemctl restart billboard-kiosk.service
  fi
  exit 0
fi

# Give a freshly started kiosk time to load its page, and a freshly started service time to
# hear from a browser that is fine: the service forgets the last report when it restarts, and
# its memory starting empty must not look like a browser that has gone quiet. Bounded, so a
# genuinely frozen browser still recovers.
for unit in billboard-kiosk.service billboard.service; do
  mono=$(systemctl show "$unit" -p ActiveEnterTimestampMonotonic --value)
  [ -n "$mono" ] || exit 0
  age=$(( $(cut -d. -f1 /proc/uptime) - mono / 1000000 ))
  [ "$age" -ge $settling_s ] || exit 0
done

mkdir -p "$state"
# Keep only the restarts of the last ten minutes, in milliseconds.
awk -v cutoff=$(( now - calm_down_ms )) '$1 >= cutoff' "$restarts" 2>/dev/null > "$restarts.new" || true
mv -f "$restarts.new" "$restarts"
count=$(wc -l < "$restarts")

if [ "$count" -ge $max_restarts ]; then
  # Say it once for each pause, not every 30 seconds.
  if [ ! -e "$state/paused" ]; then
    echo "The Player stopped answering, and $max_restarts restarts in ten minutes did not help." >&2
    echo "Pausing before the next try. Run /opt/billboard/current/diagnose.sh." >&2
    touch "$state/paused"
  fi
  exit 0
fi

rm -f "$state/paused"
echo "$now" >> "$restarts"
if [ -n "$seen" ]; then
  echo "Restarting the kiosk: the Player stopped answering $(( (now - seen) / 1000 )) seconds ago." >&2
else
  echo "Restarting the kiosk: the Player has never answered since the kiosk started." >&2
fi
systemctl restart billboard-kiosk.service
