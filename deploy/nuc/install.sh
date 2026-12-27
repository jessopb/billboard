#!/bin/bash
# Installs or updates the Billboard service. Run from the unpacked release: sudo ./install.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
[ "$(uname -m)" = x86_64 ] || { echo "This release is for 64-bit Intel or AMD computers." >&2; exit 1; }

here=$(dirname "$(readlink -f "$0")")
version=$(cat "$here/VERSION")
target=/opt/billboard/releases/$version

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
  rm -rf "$target.partial" "$target"
  cp -R "$here" "$target.partial"
  chown -R root:root "$target.partial"
  chmod -R u=rwX,go=rX "$target.partial"
  mv "$target.partial" "$target"
fi

exec "$target/activate.sh" "$version"
