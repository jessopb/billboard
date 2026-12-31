#!/bin/bash
# Installs Billboard on a kiosk from its central server, or updates it.
# The server offers this same file as /downloads/install.sh, with its release key filled in.
#   First time:  curl -fsSL SERVER/downloads/install.sh | sudo bash -s -- SERVER [--replace-desktop]
#   Afterwards:  sudo /opt/billboard/current/update.sh
set -euo pipefail

# Filled in by scripts/downloads.mjs. Unchanged in a release, which relies on the key stored below.
release_key='@RELEASE_KEY@'
root=/opt/billboard
settings=/etc/billboard/billboard.env
# From the first installation. Later updates must be signed with the same key, whatever the server says.
trusted=/etc/billboard/release-key.pem

stop() { echo "$*" >&2; exit 1; }

configured_server() {
  [ ! -e $settings ] || sed -nE 's/^[[:space:]]*BILLBOARD_SERVER=//p' $settings | tail -n 1 | tr -d "\"'[:space:]"
}

# An older release's installer knows nothing of the watchdog, so take its units out here.
remove_stale_watchdog() {
  local units=/etc/systemd/system/billboard-kiosk-watchdog
  [ ! -e $root/current/watchdog.sh ] && [ -e $units.timer ] && [ ! -L $units.timer ] && [ ! -L $units.service ] || return 0
  grep -q '^Unit=billboard-kiosk-watchdog\.service$' $units.timer || return 0
  [ ! -e $units.service ] || grep -q '^ExecStart=/opt/billboard/current/watchdog\.sh$' $units.service || return 0
  systemctl stop billboard-kiosk-watchdog.timer billboard-kiosk-watchdog.service || true
  systemctl disable billboard-kiosk-watchdog.timer || true
  rm -f $units.timer $units.service
  systemctl daemon-reload
}

# Everything is in a function, so that nothing runs if this file arrives incomplete.
main() {
  local server='' desktop=() argument
  for argument in "$@"; do
    case $argument in
      --replace-desktop) desktop=("$argument") ;;
      -*) stop "Unknown option: $argument" ;;
      *) server=${argument%/} ;;
    esac
  done

  [ "$(id -u)" = 0 ] || stop "Run this with sudo."
  [ "$(uname -m)" = x86_64 ] || stop "Billboard kiosks need a 64-bit Intel or AMD computer."
  [ "$(. /etc/os-release 2>/dev/null; echo "${ID:-}")" = ubuntu ] && [ -d /run/systemd/system ] || stop "Billboard kiosks need Ubuntu, preferably Ubuntu Server."
  for argument in curl openssl tar sha256sum; do
    command -v "$argument" >/dev/null || stop "This needs $argument. Install it with: sudo apt-get install $argument"
  done

  [ -n "$server" ] || server=$(configured_server)
  server=${server%/}
  [ -n "$server" ] || stop "Add the address of your Billboard server, such as https://billboard.example.com"
  # Only a try-out on one computer works without HTTPS.
  local protocol='=https'
  if [[ $server =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ ]]; then protocol='=http'
  elif [[ ! $server =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then stop "The server's address must look like https://billboard.example.com"
  fi

  # Not local, so it is still known when the script ends.
  work=$(mktemp -d /var/tmp/billboard.XXXXXXXX)
  trap 'rm -rf "$work"' EXIT
  fetch() { curl -fsS --proto "$protocol" --retry 3 --connect-timeout 20 -o "$work/$1" "$server/downloads/$1" || stop "Could not download $1 from $server. Nothing was changed."; }

  [[ $release_key != @* ]] || release_key=''
  if [ -n "$release_key" ]; then
    printf -- '-----BEGIN PUBLIC KEY-----\n%s\n-----END PUBLIC KEY-----\n' "$release_key" > "$work/key.pem"
    if [ -e $trusted ] && ! cmp -s "$work/key.pem" $trusted; then
      stop "This server signs its releases with another key than the one this kiosk trusts. Nothing was changed.
If you changed the key or moved to another server yourself, remove $trusted and run this again."
    fi
  elif [ -e $trusted ]; then
    cp $trusted "$work/key.pem"
  else
    stop "This kiosk doesn't know its server's release key yet. Use the command under Screens > Add a screen > Set up a new kiosk computer in Studio once."
  fi

  local sums=billboard-linux-x64.sha256 archive version
  fetch $sums
  fetch $sums.sig
  openssl pkeyutl -verify -pubin -inkey "$work/key.pem" -rawin -in "$work/$sums" -sigfile "$work/$sums.sig" >/dev/null 2>&1 ||
    stop "The release's signature is not valid. Nothing was changed."
  [[ $(cat "$work/$sums") =~ ^[0-9a-f]{64}\ \ (billboard-([0-9][0-9A-Za-z.-]*)\.tar\.gz)$ ]] || stop "The release's description can't be read. Nothing was changed."
  archive=${BASH_REMATCH[1]} version=${BASH_REMATCH[2]}

  if [ "$(readlink -f $root/current 2>/dev/null)" = "$root/releases/$version" ] && systemctl is-active --quiet billboard; then
    echo "Billboard $version is already installed."
    install -m 644 "$work/key.pem" $trusted
  else
    echo "Downloading Billboard $version..."
    fetch "$archive"
    (cd "$work" && sha256sum --status -c $sums) || stop "The download is damaged or was changed. Nothing was changed on this kiosk."
    tar -xzf "$work/$archive" -C "$work" --no-same-owner
    install -d /etc/billboard
    install -m 644 "$work/key.pem" $trusted
    if [ "$(readlink -f $root/current 2>/dev/null)" = "$root/releases/$version" ]; then
      # Installed before, but it isn't running.
      "$root/releases/$version/activate.sh" "$version"
    else
      "$work/billboard-$version/install.sh"
    fi
    remove_stale_watchdog
  fi

  local following
  following=$(configured_server)
  if [ -z "$following" ]; then
    # On a line of its own, even if the file doesn't end with one.
    printf '\nBILLBOARD_SERVER=%s\n' "$server" >> $settings
    systemctl restart billboard
  elif [ "${following%/}" != "$server" ]; then
    echo "Note: this kiosk still follows $following. To change that, edit $settings."
  fi

  if [ ! -e /etc/systemd/system/billboard-kiosk.service ]; then
    $root/current/install-kiosk.sh "${desktop[@]}"
    echo "Restart this computer with: sudo reboot"
    echo "The TV then shows a code. Enter it in Studio at $server, under Screens."
  fi
}

# Without input, so nothing in here can swallow the rest of a piped script.
main "$@" </dev/null
