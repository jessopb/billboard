#!/bin/bash
# Connects this kiosk to a Wi-Fi network, next to any it already knows. A network cable keeps working too.
# Usage: sudo /opt/billboard/current/wifi.sh "NETWORK NAME"   (it asks for the password)
set -euo pipefail
umask 077
stop() { echo "$*" >&2; exit 1; }

file=/etc/netplan/90-billboard-wifi.yaml
[ "$(id -u)" = 0 ] || stop "Run this with sudo."
[ $# = 1 ] || stop 'Usage: sudo /opt/billboard/current/wifi.sh "NETWORK NAME"'
name=$1
[ -n "$name" ] && [ "$(printf %s "$name" | wc -c)" -le 32 ] && [[ $name != *[[:cntrl:]]* ]] || stop "That is not a valid network name."

device=''
for folder in /sys/class/net/*/wireless; do
  [ -d "$folder" ] || continue
  device=$(basename "$(dirname "$folder")")
  break
done
[ -n "$device" ] || stop "This computer has no Wi-Fi that Ubuntu recognises."
command -v wpa_supplicant >/dev/null || stop "Wi-Fi needs one more package. With a network cable connected, run: sudo apt-get install wpasupplicant"

password=${BILLBOARD_WIFI_PASSWORD:-}
if [ -z "$password" ] && [ -t 0 ]; then
  read -rsp "Password for $name (empty for an open network): " password; echo >&2
fi
[ -z "$password" ] || { [ ${#password} -ge 8 ] && [ ${#password} -le 63 ] && [[ $password != *[[:cntrl:]]* ]]; } || stop "A Wi-Fi password has 8 to 63 characters."

quoted() { printf "'%s'" "${1//\'/\'\'}"; }
backup=''
if [ -e $file ]; then backup=$(mktemp); cp -p $file "$backup"; fi
restore() {
  if [ -n "$backup" ]; then cp -p "$backup" $file; rm -f "$backup"; else rm -f $file; fi
  netplan generate || true
}
{
  echo "# Made by Billboard's wifi.sh, which replaces this file."
  printf 'network:\n  version: 2\n  wifis:\n    %s:\n      dhcp4: true\n      optional: true\n      access-points:\n' "$device"
  if [ -n "$password" ]; then
    printf '        %s:\n          password: %s\n' "$(quoted "$name")" "$(quoted "$password")"
  else
    printf '        %s: {}\n' "$(quoted "$name")"
  fi
} > $file
chmod 600 $file
netplan generate || { restore; stop "Ubuntu did not accept these settings. Nothing was changed."; }
[ -z "$backup" ] || rm -f "$backup"
netplan apply

echo "Connecting..."
for _ in {1..30}; do
  if [ "$(cat "/sys/class/net/$device/operstate" 2>/dev/null)" = up ] && ip -4 -o addr show dev "$device" | grep -q inet; then
    echo "Connected to Wi-Fi on $device. It reconnects by itself after a restart."
    exit 0
  fi
  sleep 1
done
stop "Not connected yet. Check the name, the password and the distance, and run this again. Ubuntu keeps trying."
