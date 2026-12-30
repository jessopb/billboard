#!/bin/bash
# Remove the program and services, keeping data, settings and the trusted release key.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }

for file in /etc/systemd/system/billboard{,-kiosk}.service; do
  if [ -L "$file" ] || { [ -e "$file" ] && ! grep -Eq '^ExecStart=(/usr/bin/cage -- )?/opt/billboard/current/' "$file"; }; then
    echo "Unrecognized unit at $file. Nothing was changed." >&2
    exit 1
  fi
done

# A service-only installation has no kiosk unit. Leave the program in place
# if systemd cannot stop either service so the operator can retry.
for unit in billboard-kiosk.service billboard.service; do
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
