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
[ -e /etc/billboard/billboard.env ] || install -m 644 "$here/billboard.env" /etc/billboard/billboard.env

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
