#!/bin/bash
# Switches to an installed version, and back again if it doesn't start.
# Usage: sudo /opt/billboard/current/activate.sh [VERSION]   (no version: list them)
set -euo pipefail
root=/opt/billboard
if [ $# = 0 ]; then
  echo "In use: $(basename "$(readlink -f $root/current)")"
  echo "Installed:"
  ls -1 $root/releases
  exit 0
fi
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
[[ $1 =~ ^[0-9][0-9A-Za-z.-]*$ ]] || { echo "Invalid release version." >&2; exit 1; }
target=$root/releases/$1
[ -x "$target/node" ] || { echo "Version $1 is not installed." >&2; exit 1; }
previous=$(readlink -f $root/current 2>/dev/null || true)

use() {
  ln -sfn "$1" $root/current.new
  mv -T $root/current.new $root/current
  install -m 644 "$1/billboard.service" /etc/systemd/system/billboard.service
  if [ -e /etc/systemd/system/billboard-kiosk.service ]; then
    install -m 644 "$1/billboard-kiosk.service" /etc/systemd/system/billboard-kiosk.service
  fi
  systemctl daemon-reload
  systemctl enable --quiet billboard
  systemctl restart billboard
}

healthy() {
  local port
  port=$(. /etc/billboard/billboard.env; echo "${BILLBOARD_PORT:-3000}")
  for _ in $(seq 20); do
    sleep 1
    if "$target/node" -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' "http://localhost:$port/api/health"; then
      return 0
    fi
  done
  return 1
}

# Keep errexit active inside use, including when systemd rejects a restart.
rollback() {
  trap - EXIT
  echo "Billboard $1 did not start. Its last messages:" >&2
  journalctl -u billboard -n 20 --no-pager >&2 || true
  if [ -n "$previous" ] && [ "$previous" != "$target" ] && [ -d "$previous" ]; then
    use "$previous"
    echo "Went back to $(basename "$previous")." >&2
  fi
  exit 1
}

version=$1
trap 'rollback "$version"' EXIT
use "$target"
healthy || exit 1
trap - EXIT
systemctl try-restart billboard-kiosk 2>/dev/null || true
echo "Billboard $1 is running."
