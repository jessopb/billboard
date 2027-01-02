#!/bin/bash
# EXPERIMENTAL: a whole installation with this has not been tested yet.
# Makes an Ubuntu Server installer that sets up a kiosk without asking anything. It erases the kiosk's disk.
# Runs on your own Linux computer, not on the kiosk. See docs/NUC.md.
set -euo pipefail
umask 077

usage() {
  cat >&2 <<TEXT
EXPERIMENTAL: a whole installation with this has not been tested yet.
Usage: make-installer.sh --server https://billboard.example.com --out autoinstall.yaml [options]
         makes only the file, for a stick that already has Ubuntu Server 26.04
       make-installer.sh --server https://billboard.example.com --iso UBUNTU.iso --out KIOSK.iso [options]
         makes a whole new installer
  --ssh-key FILE     public key that may sign in through SSH. Without it, SSH accepts the password
  --user NAME        account for maintenance (billboard-admin)
  --hostname NAME    the kiosk's name on the network (billboard-kiosk)
  --timezone ZONE    such as America/New_York (this computer's)
  --keyboard LAYOUT  such as us, gb or de (us)
  --wifi NAME        connect to this Wi-Fi network, also during the installation
It asks for the passwords, or takes them from BILLBOARD_KIOSK_PASSWORD and BILLBOARD_WIFI_PASSWORD.
Put a setup key from Studio in BILLBOARD_SETUP_KEY to link one kiosk without a code.
TEXT
  exit 1
}
stop() { echo "$*" >&2; exit 1; }

server='' iso='' out='' ssh_key='' user=billboard-admin hostname=billboard-kiosk keyboard=us wifi=''
timezone=$(readlink /etc/localtime | sed -n 's|.*/zoneinfo/||p' || true)
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || usage
  case $1 in
    --server) server=${2%/} ;;
    --iso) iso=$2 ;;
    --out) out=$2 ;;
    --ssh-key) ssh_key=$2 ;;
    --user) user=$2 ;;
    --hostname) hostname=$2 ;;
    --timezone) timezone=$2 ;;
    --keyboard) keyboard=$2 ;;
    --wifi) wifi=$2 ;;
    *) usage ;;
  esac
  shift 2
done
[ -n "$server" ] && [ -n "$out" ] || usage

# Checked strictly, as all of these end up in YAML and in a script that runs as root.
[[ $server =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ || $server =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ ]] || stop "The server's address must look like https://billboard.example.com"
[[ $user =~ ^[a-z][a-z0-9-]{0,30}$ && $user != root && $user != billboard && $user != billboard-kiosk ]] || stop "Choose another --user: lowercase letters, digits and dashes, and not root, billboard or billboard-kiosk."
[[ $hostname =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || stop "The --hostname can have lowercase letters, digits and dashes."
[[ ${timezone:=Etc/UTC} =~ ^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+)*$ ]] || stop "The --timezone must look like America/New_York."
[[ $keyboard =~ ^[a-z]{2,10}$ ]] || stop "The --keyboard must look like us."
setup_key=${BILLBOARD_SETUP_KEY:-}
[[ $setup_key =~ ^[A-Za-z0-9_-]*$ ]] || stop "BILLBOARD_SETUP_KEY is not a setup key."
[ "$(printf %s "$wifi" | wc -c)" -le 32 ] && [[ $wifi != *[[:cntrl:]]* ]] || stop "The --wifi name is not valid."
key='' ssh_password=true
if [ -n "$ssh_key" ]; then
  # Without the comment at the end, which can hold anything.
  key=$(awk 'NF >= 2 && !/^#/ {print $1 " " $2; exit}' "$ssh_key")
  [[ $key =~ ^(ssh|ecdsa|sk)-[a-z0-9@.-]+\ [A-Za-z0-9+/=]+$ ]] || stop "$ssh_key is not a public SSH key. It usually ends in .pub."
  key="'$key'" ssh_password=false
fi
[ ! -e "$out" ] || stop "$out already exists. Remove it or choose another name."
if [ -n "$iso" ]; then
  [ -f "$iso" ] || stop "$iso not found."
  command -v xorriso >/dev/null || stop "This needs xorriso. Install it with: sudo apt install xorriso"
fi
command -v openssl >/dev/null || stop "This needs openssl."

password=${BILLBOARD_KIOSK_PASSWORD:-}
if [ -z "$password" ]; then
  [ -t 0 ] || stop "Set BILLBOARD_KIOSK_PASSWORD, or run this in a terminal."
  read -rsp "Password for $user on the kiosk: " password; echo >&2
  read -rsp "Again: " again; echo >&2
  [ "$password" = "$again" ] || stop "Those are not the same."
fi
[ ${#password} -ge 8 ] || stop "Use a password of at least 8 characters."
wifi_password=${BILLBOARD_WIFI_PASSWORD:-}
if [ -n "$wifi" ] && [ -z "$wifi_password" ] && [ -t 0 ]; then
  read -rsp "Password of the Wi-Fi network $wifi (empty for an open network): " wifi_password; echo >&2
fi
[ -z "$wifi_password" ] || { [ ${#wifi_password} -ge 8 ] && [ ${#wifi_password} -le 63 ] && [[ $wifi_password != *[[:cntrl:]]* ]]; } || stop "A Wi-Fi password has 8 to 63 characters."
hash=$(openssl passwd -6 -stdin <<< "$password")

# Without Wi-Fi these lines are left out, and Ubuntu uses any network cable with DHCP.
quoted() { printf "'%s'" "${1//\'/\'\'}"; }
network='' wifi_check=''
if [ -n "$wifi" ]; then
  point="$(quoted "$wifi"): {}"
  [ -z "$wifi_password" ] || point="$(quoted "$wifi"): {password: $(quoted "$wifi_password")}"
  # Ubuntu needs the exact name of the Wi-Fi device, which is only known on the kiosk.
  wifi_check=$(cat <<'YAML'
    - |
      for attempt in $(seq 30); do
        device=$(ls -d /sys/class/net/*/wireless 2>/dev/null | head -n 1 | cut -d/ -f5)
        [ -z "$device" ] || break
        sleep 1
      done
      if [ -z "$device" ]; then
        echo "Billboard found no Wi-Fi in this computer. Nothing was changed." | tee /dev/console >&2
        exit 1
      fi
      command -v wpa_supplicant >/dev/null || dpkg -i /cdrom/pool/main/p/pcsc-lite/libpcsclite1_*.deb /cdrom/pool/main/w/wpa/wpasupplicant_*.deb
      sed -i "s|BILLBOARD-WIFI|$device|" /autoinstall.yaml
YAML
  )
  # Optional, so starting up never waits for a network that isn't there.
  network="  network:
    version: 2
    ethernets:
      cable:
        match: {name: 'e*'}
        dhcp4: true
        optional: true
    wifis:
      BILLBOARD-WIFI:
        dhcp4: true
        optional: true
        access-points:
          $point"
fi

config=$(cat "$(dirname "$(readlink -f "$0")")/autoinstall.yaml")
fill() { config=${config//"@$1@"/"$2"}; }
fill SERVER "$server"
fill SETUP_KEY "$setup_key"
fill USER "$user"
fill HOSTNAME "$hostname"
fill TIMEZONE "$timezone"
fill KEYBOARD "$keyboard"
fill SSH_KEY "$key"
fill SSH_PASSWORD "$ssh_password"
fill PASSWORD_HASH "$hash"
fill WIFI_CHECK "$wifi_check"
# Last, as a network's name and password can look like anything.
fill NETWORK "$network"

if [ -z "$iso" ]; then
  printf '%s\n' "$config" > "$out"
  echo "Made $out."
else
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  printf '%s\n' "$config" > "$work/autoinstall.yaml"
  xorriso -osirrox on -indev "$iso" -extract /boot/grub/grub.cfg "$work/original.cfg" >/dev/null 2>&1 || stop "$iso is not an Ubuntu Server installer."
  grep -q '/casper/vmlinuz' "$work/original.cfg" || stop "$iso is not an Ubuntu Server installer."
  # Ubuntu's own menu stays below it, for installing by hand.
  {
    cat <<'GRUB'
set default=0
set timeout=15
menuentry "Install a Billboard kiosk - ERASES THIS COMPUTER" {
	set gfxpayload=keep
	linux	/casper/vmlinuz autoinstall ---
	initrd	/casper/initrd
}
GRUB
    sed -E '/^set (default|timeout)=/d' "$work/original.cfg"
  } > "$work/grub.cfg"
  chmod 644 "$work/grub.cfg"
  xorriso -indev "$iso" -outdev "$work/out.iso" -boot_image any replay \
    -map "$work/autoinstall.yaml" /autoinstall.yaml -map "$work/grub.cfg" /boot/grub/grub.cfg > "$work/log" 2>&1 || { tail -n 15 "$work/log" >&2; stop "The installer could not be made."; }
  mv "$work/out.iso" "$out"
  echo "Made $out. Whoever starts a computer from it erases that computer."
fi
[ -z "$setup_key" ] || echo "It has a setup key, so use it for one kiosk only."
echo "EXPERIMENTAL: a whole installation with this has not been tested yet. Try it on a spare computer first."
echo "It holds the account password's hash${setup_key:+, the setup key}${wifi_password:+, the Wi-Fi password in plain text}. Keep it private, and don't commit it."
