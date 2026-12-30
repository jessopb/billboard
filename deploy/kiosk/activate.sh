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

# A unit we own, with the content it must have. Absent is fine; anything else is not.
owned() {
  [ -L "$1" ] && return 1
  [ -e "$1" ] || return 0
  grep -Eq "$2" "$1"
}

kiosk=/etc/systemd/system/billboard-kiosk.service
watchdog=/etc/systemd/system/billboard-kiosk-watchdog
# Check what may be done to the watchdog units before anything changes.
if [ -e $kiosk ]; then
  owned $watchdog.service '^ExecStart=/opt/billboard/current/watchdog\.sh$' ||
    { echo "Unrecognized unit at $watchdog.service. Nothing was changed." >&2; exit 1; }
  owned $watchdog.timer '^Unit=billboard-kiosk-watchdog\.service$' ||
    { echo "Unrecognized unit at $watchdog.timer. Nothing was changed." >&2; exit 1; }
fi

# How the watchdog was before this, so that going back can restore exactly that.
switched_off=no was_running=no
if [ -e $watchdog.timer ]; then
  systemctl is-enabled --quiet billboard-kiosk-watchdog.timer || switched_off=yes
  if systemctl is-active --quiet billboard-kiosk-watchdog.timer; then was_running=yes; fi
fi

use() {
  ln -sfn "$1" $root/current.new
  mv -T $root/current.new $root/current
  install -m 644 "$1/billboard.service" /etc/systemd/system/billboard.service
  if [ -e $kiosk ]; then
    install -m 644 "$1/billboard-kiosk.service" $kiosk
    # Releases before the watchdog carry neither of its units, such as the one a rollback goes
    # back to. Take ours out rather than leave a timer pointing at a script that isn't there.
    if [ -e "$1/billboard-kiosk-watchdog.service" ]; then
      # An older kiosk gets the watchdog with this update. One that has it keeps its state:
      # an operator who switched the timer off keeps it off.
      local add=no
      [ -e $watchdog.timer ] || [ $switched_off = yes ] || add=yes
      install -m 644 "$1/billboard-kiosk-watchdog.service" $watchdog.service
      install -m 644 "$1/billboard-kiosk-watchdog.timer" $watchdog.timer
      [ $add = no ] || systemctl enable billboard-kiosk-watchdog.timer
    else
      systemctl stop billboard-kiosk-watchdog.timer billboard-kiosk-watchdog.service 2>/dev/null || true
      systemctl disable billboard-kiosk-watchdog.timer 2>/dev/null || true
      rm -f $watchdog.service $watchdog.timer
    fi
  fi
  systemctl daemon-reload
  systemctl enable --quiet billboard
  systemctl restart billboard
}

# Start the timer without waiting for a reboot, unless it is switched off. It can be enabled but
# not running: just added, taken out and put back, or skipped at startup under an older release.
resume_watchdog() {
  [ -e $watchdog.timer ] || return 0
  if [ $was_running = yes ] || systemctl is-enabled --quiet billboard-kiosk-watchdog.timer; then
    systemctl start billboard-kiosk-watchdog.timer || echo "The watchdog did not start. It will be tried again at the next startup." >&2
  fi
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
  if [ -n "$previous" ] && [ "$previous" != "$target" ] && [ "$previous" != "$root/current" ] && [ -d "$previous" ]; then
    use "$previous"
    resume_watchdog
    echo "Went back to $(basename "$previous")." >&2
  fi
  exit 1
}

version=$1
trap 'rollback "$version"' EXIT
use "$target"
healthy || exit 1
trap - EXIT
resume_watchdog
systemctl try-restart billboard-kiosk 2>/dev/null || true
echo "Billboard $1 is running."
