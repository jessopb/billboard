#!/bin/bash
# Installs or updates the Billboard service. Run from the unpacked release: sudo ./install.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
[ "$(uname -m)" = x86_64 ] || { echo "This release is for 64-bit Intel or AMD computers." >&2; exit 1; }

here=$(dirname "$(readlink -f "$0")")
version=$(cat "$here/VERSION")
[[ $version =~ ^[0-9][0-9A-Za-z.-]*$ ]] || { echo "Invalid release version." >&2; exit 1; }
target=/opt/billboard/releases/$version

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

# Never replace a directory belonging to something else.
if [ -L "$target" ] || { [ -e "$target" ] && [ "$(cat "$target/VERSION" 2>/dev/null)" != "$version" ]; }; then
  echo "Unrecognized release at $target. Nothing was changed." >&2
  exit 1
fi

id billboard >/dev/null 2>&1 || useradd --system --home-dir /var/lib/billboard --shell /usr/sbin/nologin billboard
mkdir -p /opt/billboard/releases /etc/billboard
# Only root may read the settings, as they can hold a setup key. systemd passes them on.
settings=/etc/billboard/billboard.env
if [ ! -e $settings ]; then
  install -m 600 "$here/billboard.env" $settings
else
  # Earlier versions left this open to every user of this computer.
  if [ -n "$(find $settings -perm /044)" ] && grep -Eq '^[[:space:]]*BILLBOARD_SETUP_KEY=.' $settings; then
    echo "Note: other users of this computer could read the setup key in $settings until now." >&2
    echo "If this screen isn't linked yet, remove it in Studio and prepare it again with a new key." >&2
  fi
  chown root:root $settings
  chmod 600 $settings
fi

if [ "$here" != "$target" ]; then
  if [ "$(readlink -f /opt/billboard/current 2>/dev/null)" = "$target" ]; then
    echo "Version $version is already installed and in use." >&2
    exit 1
  fi
  # Copy beside the target first, so an interrupted copy is never mistaken for a release.
  stage=$(mktemp -d "$target.partial.XXXXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  cp -R "$here/." "$stage"
  chown -R root:root "$stage"
  chmod -R u=rwX,go=rX "$stage"
  rm -rf -- "$target"
  mv -T "$stage" "$target"
  trap - EXIT
fi

exec "$target/activate.sh" "$version"
