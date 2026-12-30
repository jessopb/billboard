#!/bin/bash
# Makes this computer show the Player on its screen from startup. Run after install.sh.
# Usage: sudo ./install-kiosk.sh [--replace-desktop]
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
[ -e /opt/billboard/current/kiosk.sh ] || { echo "Run install.sh first." >&2; exit 1; }

for file in /etc/systemd/system/billboard{,-kiosk}.service; do
  if [ -L "$file" ] || { [ -e "$file" ] && ! grep -Eq '^ExecStart=(/usr/bin/cage -- )?/opt/billboard/current/' "$file"; }; then
    echo "Unrecognized unit at $file. Nothing was changed." >&2
    exit 1
  fi
done

replaced_desktop=no
default=$(systemctl get-default)
if [ "$default" = graphical.target ] && systemctl cat display-manager >/dev/null 2>&1; then
  if [ "${1:-}" != --replace-desktop ]; then
    cat >&2 <<TEXT
This computer starts a desktop, which would compete with the Player for the screen.
To start the Player instead of the desktop, run:
  sudo $(readlink -f "$0") --replace-desktop
Nothing is uninstalled. To get the desktop back later:
  sudo systemctl disable --now billboard-kiosk
  sudo systemctl set-default graphical.target && sudo reboot
TEXT
    exit 1
  fi
  replaced_desktop=yes
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -qy cage curl gpg ca-certificates
if ! command -v google-chrome-stable >/dev/null; then
  # Ubuntu's own Chromium is a snap, which doesn't run reliably for a system user.
  curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor --yes -o /usr/share/keyrings/google-chrome.gpg
  echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list
  apt-get update -q
  apt-get install -qy google-chrome-stable
fi

id billboard-kiosk >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/billboard-kiosk --shell /usr/sbin/nologin billboard-kiosk
# Graphics hardware. The login session provides the screen, keyboard and mouse.
for group in video render; do
  if getent group "$group" >/dev/null; then usermod -aG "$group" billboard-kiosk; fi
done

install -m 644 /opt/billboard/current/billboard-kiosk.service /etc/systemd/system/billboard-kiosk.service
systemctl daemon-reload
systemctl enable billboard-kiosk
if [ "$replaced_desktop" = yes ]; then
  # Record the change across upgrades. Leave the desktop alone until setup succeeds.
  touch /etc/billboard/restore-desktop
  systemctl set-default multi-user.target
  echo "The desktop will no longer start by itself. Restart now with: sudo reboot"
else
  systemctl restart billboard-kiosk
  echo "Done. The Player should appear on the screen within a few seconds."
fi
