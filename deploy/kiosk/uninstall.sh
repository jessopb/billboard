#!/bin/bash
# Remove the program and services, keeping data, settings and the trusted release key.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }

# A unit we own, with the ExecStart it must have. Absent is fine; anything else is not.
owned() {
  [ -L "$1" ] && return 1
  [ -e "$1" ] || return 0
  grep -Eq "$2" "$1"
}
for file in /etc/systemd/system/billboard{,-kiosk}.service; do
  owned "$file" '^ExecStart=(/usr/bin/cage (-s )?-- )?/opt/billboard/current/' || { echo "Unrecognized unit at $file. Nothing was changed." >&2; exit 1; }
done
# Installed with the kiosk, so a service-only installation has neither of these.
owned /etc/systemd/system/billboard-kiosk-watchdog.service '^ExecStart=/opt/billboard/current/watchdog\.sh$' || { echo "Unrecognized unit at /etc/systemd/system/billboard-kiosk-watchdog.service. Nothing was changed." >&2; exit 1; }
owned /etc/systemd/system/billboard-kiosk-watchdog.timer '^Unit=billboard-kiosk-watchdog\.service$' || { echo "Unrecognized unit at /etc/systemd/system/billboard-kiosk-watchdog.timer. Nothing was changed." >&2; exit 1; }

# A service-only installation has no kiosk or watchdog units. Leave the program in place
# if systemd cannot stop a service, so the operator can retry.
for unit in billboard-kiosk-watchdog.timer billboard-kiosk-watchdog.service billboard-kiosk.service billboard.service; do
  file=/etc/systemd/system/$unit
  [ -e "$file" ] || continue
  systemctl stop "$unit"
  systemctl disable "$unit"
  rm -f "$file"
done
systemctl daemon-reload

marker=/etc/billboard/restore-desktop
if [ -f "$marker" ]; then
  current=$(systemctl get-default)
  if [ "$current" = multi-user.target ]; then
    systemctl set-default graphical.target
    echo "Restored desktop startup."
  fi
  rm -f "$marker"
fi

root=/opt/billboard
# The watchdog's state dies with the reboot the operator is told to do anyway.
rm -rf /run/billboard
for link in "$root/current" "$root/current.new"; do
  if [ -L "$link" ]; then rm -f "$link"; fi
done
for release in "$root"/releases/*; do
  [ -d "$release" ] && [ ! -L "$release" ] && [ -f "$release/VERSION" ] || continue
  version=$(cat "$release/VERSION")
  [[ $version =~ ^[0-9][0-9A-Za-z.-]*$ && $release = "$root/releases/$version" ]] || continue
  rm -rf -- "$release"
done
rmdir "$root/releases" "$root" 2>/dev/null || true
echo "Removed Billboard. Kept /var/lib/billboard and /etc/billboard. Reboot to return to normal startup."
