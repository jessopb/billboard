#!/bin/bash
# Exercise the shipped scripts in a temporary tree with fake system services.
set -euo pipefail
cd "$(dirname "$0")/.."
machine=$(mktemp -d)
export machine
trap 'rm -rf "$machine"' EXIT
mkdir -p "$machine"/{bin,etc/systemd/system,var/lib/billboard,release}
for file in deploy/kiosk/*; do
  sed "s|/opt/billboard|$machine/opt/billboard|g; s|/etc/|$machine/etc/|g; s|/var/lib/|$machine/var/lib/|g" "$file" > "$machine/release/${file##*/}"
done
cd "$machine"
export PATH="$machine/bin:$PATH"
for command in chown useradd usermod getent google-chrome-stable journalctl sleep; do
  ln -s /bin/true "bin/$command"
done
printf '#!/bin/bash\necho 0\n' > bin/id
printf '#!/bin/bash\necho x86_64\n' > bin/uname
printf '#!/bin/bash\n[[ ! -e "$machine/fail-apt" ]]\n' > bin/apt-get
cat > bin/systemctl <<'STUB'
#!/bin/bash
echo "$*" >> "$machine/log"
case "$1" in
  get-default) cat "$machine/default" ;;
  set-default) echo "$2" > "$machine/default" ;;
  restart) [[ ! -f "$machine/opt/billboard/current/fail-start" ]] ;;
  stop) [[ ! -f "$machine/fail-stop" ]] ;;
esac
STUB
cp /bin/true release/node
chmod +x bin/{id,uname,apt-get,systemctl} release/*.sh
root=opt/billboard
echo graphical.target > default
echo 1 > release/VERSION
release/install.sh
echo saved > var/lib/billboard/slides
echo '# saved' >> etc/billboard/billboard.env
echo trusted > etc/billboard/release-key.pem
touch fail-apt
if release/install-kiosk.sh --replace-desktop; then exit 1; fi
[[ $(cat default) = graphical.target ]]
rm fail-apt
release/install-kiosk.sh --replace-desktop
[[ $(cat default) = multi-user.target ]]

echo 2 > release/VERSION
touch release/fail-start
if release/install.sh; then exit 1; fi
[[ $(cat "$root/current/VERSION") = 1 ]]
rm release/fail-start
release/install.sh
[[ $(cat "$root/current/VERSION") = 2 ]]
touch fail-stop
if "$root/current/uninstall.sh"; then exit 1; fi
[[ -x $root/current/node ]]
rm fail-stop
touch "$root/other"
"$root/current/uninstall.sh"
[[ $(cat default) = graphical.target ]]
[[ ! -L $root/current && ! -d $root/releases && -f $root/other ]]
[[ ! -e etc/systemd/system/billboard.service && ! -e etc/systemd/system/billboard-kiosk.service ]]
[[ $(cat var/lib/billboard/slides) = saved && $(cat etc/billboard/release-key.pem) = trusted ]]
grep -qx '# saved' etc/billboard/billboard.env
echo multi-user.target > default
release/install.sh
release/uninstall.sh
release/uninstall.sh
[[ $(cat default) = multi-user.target ]]
grep -qx 'disable billboard.service' log
echo 'Kiosk lifecycle passed.'
