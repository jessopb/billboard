#!/bin/bash
# Makes this computer show the Player on its screen from startup. Run after install.sh.
# Usage: sudo ./install-kiosk.sh [--replace-desktop]
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
[ -e /opt/billboard/current/kiosk.sh ] || { echo "Run install.sh first." >&2; exit 1; }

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
apt-get install -qy cage curl gpg ca-certificates unattended-upgrades wpasupplicant
# Plays video with the graphics hardware where it can. Without it, video only takes more processor time.
apt-get install -qy va-driver-all || echo "No video drivers were installed. Videos still play." >&2
if ! command -v google-chrome-stable >/dev/null; then
  # Ubuntu's own Chromium is a snap, which doesn't run reliably for a system user.
  curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor --yes -o /usr/share/keyrings/google-chrome.gpg
  echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list
  apt-get update -q
  apt-get install -qy google-chrome-stable
fi

# Ubuntu only updates its own packages by itself, so Chrome has to be added.
# The watchdog restarts the kiosk at night to start using a new version.
cat > /etc/apt/apt.conf.d/52billboard-chrome <<'APT'
// Made by Billboard's install-kiosk.sh. Keeps Google Chrome up to date.
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern { "origin=Google LLC,label=Google"; };
APT

id billboard-kiosk >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/billboard-kiosk --shell /usr/sbin/nologin billboard-kiosk
# Graphics hardware. The login session provides the screen, keyboard and mouse.
for group in video render; do
  if getent group "$group" >/dev/null; then usermod -aG "$group" billboard-kiosk; fi
done

install -m 644 /opt/billboard/current/billboard-kiosk.service /etc/systemd/system/billboard-kiosk.service
# Restarts the kiosk if its browser freezes. The Player keeps the local service posted
# every few seconds, so a quiet service means a stuck browser, not a quiet slide.
install -m 644 /opt/billboard/current/billboard-kiosk-watchdog.service /etc/systemd/system/billboard-kiosk-watchdog.service
install -m 644 /opt/billboard/current/billboard-kiosk-watchdog.timer /etc/systemd/system/billboard-kiosk-watchdog.timer
systemctl daemon-reload
systemctl enable billboard-kiosk billboard-kiosk-watchdog.timer
if [ "$replaced_desktop" = yes ]; then
  # Record the change across upgrades. Leave the desktop alone until setup succeeds.
  touch /etc/billboard/restore-desktop
  systemctl set-default multi-user.target
  echo "The desktop will no longer start by itself. Restart now with: sudo reboot"
else
  systemctl start billboard-kiosk-watchdog.timer
  systemctl restart billboard-kiosk
  echo "Done. The Player should appear on the screen within a few seconds."
fi
