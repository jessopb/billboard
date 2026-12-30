#!/bin/bash
# Exercise the shipped scripts in a temporary tree with fake system services.
set -euo pipefail
cd "$(dirname "$0")/.."
machine=$(mktemp -d)
export machine
trap 'rm -rf "$machine"' EXIT
mkdir -p "$machine"/{bin,etc/systemd/system,var/lib/billboard,release}
mkdir "$machine"/{legacy,enabled,running,served}
adapt() { sed "s|/opt/billboard|$machine/opt/billboard|g; s|/etc/|$machine/etc/|g; s|/var/lib/|$machine/var/lib/|g; s|/run/billboard|$machine/run/billboard|g" "$1"; }
for file in deploy/kiosk/*; do adapt "$file" > "$machine/release/${file##*/}"; done
# The real scripts of the last release before the watchdog (229740d).
for file in tests/fixtures/kiosk-before-watchdog/*; do adapt "$file" > "$machine/legacy/${file##*/}"; done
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
esac || exit 1
# Remember what is enabled and running.
verb=$1; shift
for unit; do
  [[ $unit != -* ]] || continue
  unit=${unit%.service}
  case $verb in
    enable) touch "$machine/enabled/$unit" ;;
    disable) rm -f "$machine/enabled/$unit" ;;
    start | restart) touch "$machine/running/$unit" ;;
    stop) rm -f "$machine/running/$unit" ;;
    is-enabled) [[ -e $machine/enabled/$unit ]] || exit 1 ;;
    is-active) [[ -e $machine/running/$unit ]] || exit 1 ;;
  esac
done
STUB
cp /bin/true release/node
cp /bin/true legacy/node
chmod +x bin/{id,uname,apt-get,systemctl} {release,legacy}/*.sh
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
[[ -f etc/systemd/system/billboard-kiosk-watchdog.service && -f etc/systemd/system/billboard-kiosk-watchdog.timer ]]
grep -qx 'enable billboard-kiosk billboard-kiosk-watchdog.timer' log

# A unit the installers don't recognize stops everything, so someone else's is never replaced.
for unit in billboard-kiosk-watchdog.service billboard-kiosk-watchdog.timer; do
  mv "etc/systemd/system/$unit" "etc/systemd/system/$unit.ours"
  echo 'ExecStart=/bin/something-else' > "etc/systemd/system/$unit"
  for script in release/install.sh release/install-kiosk.sh "$root/current/uninstall.sh"; do
    msg=$("$script" 2>&1) || true
    [[ $msg = *"Unrecognized unit at"* ]] || { echo "$script accepted a unit it does not own."; exit 1; }
  done
  rm "etc/systemd/system/$unit"
  mv "etc/systemd/system/$unit.ours" "etc/systemd/system/$unit"
done

# An older kiosk has no watchdog units; a failed update changes nothing, and the update that
# succeeds installs and enables them.
rm etc/systemd/system/billboard-kiosk-watchdog.service etc/systemd/system/billboard-kiosk-watchdog.timer
echo 2 > release/VERSION
touch release/fail-start
if release/install.sh; then exit 1; fi
[[ $(cat "$root/current/VERSION") = 1 ]]
rm release/fail-start
release/install.sh
[[ $(cat "$root/current/VERSION") = 2 ]]
[[ -f etc/systemd/system/billboard-kiosk-watchdog.service && -f etc/systemd/system/billboard-kiosk-watchdog.timer ]]
grep -qx 'enable billboard-kiosk-watchdog.timer' log

# An update that brings the watchdog starts it right away, without waiting for a reboot.
rm etc/systemd/system/billboard-kiosk-watchdog.service etc/systemd/system/billboard-kiosk-watchdog.timer
echo 3 > release/VERSION
release/install.sh
[[ $(cat "$root/current/VERSION") = 3 ]]
[[ -f etc/systemd/system/billboard-kiosk-watchdog.service && -f etc/systemd/system/billboard-kiosk-watchdog.timer ]]
grep -qx 'start billboard-kiosk-watchdog.timer' log

# Going back to a release from before the watchdog takes its units along, so no timer is left
# pointing at a script that is not there.
rm "$root/releases/2/billboard-kiosk-watchdog.service" "$root/releases/2/billboard-kiosk-watchdog.timer"
"$root/current/activate.sh" 2
[[ $(cat "$root/current/VERSION") = 2 ]]
[[ ! -e etc/systemd/system/billboard-kiosk-watchdog.service && ! -e etc/systemd/system/billboard-kiosk-watchdog.timer ]]
grep -qx 'stop billboard-kiosk-watchdog.timer billboard-kiosk-watchdog.service' log
grep -qx 'disable billboard-kiosk-watchdog.timer' log

# A failed upgrade from that release rolls back to it, and neither watchdog unit remains.
touch release/fail-start
if release/install.sh; then exit 1; fi
[[ $(cat "$root/current/VERSION") = 2 ]]
[[ ! -e etc/systemd/system/billboard-kiosk-watchdog.service && ! -e etc/systemd/system/billboard-kiosk-watchdog.timer ]]
rm release/fail-start

# Uninstalling from that release leaves nothing scheduled: it knows nothing of the watchdog,
# and the activation that went back to it took the units away.
"$root/current/uninstall.sh"
[[ ! -L $root/current && ! -d $root/releases ]]

# Install again, and the watchdog comes back with the kiosk.
release/install.sh
release/install-kiosk.sh --replace-desktop
[[ $(cat "$root/current/VERSION") = 3 ]]
[[ -f etc/systemd/system/billboard-kiosk-watchdog.service && -f etc/systemd/system/billboard-kiosk-watchdog.timer ]]

touch fail-stop
if "$root/current/uninstall.sh"; then exit 1; fi
[[ -x $root/current/node ]]
rm fail-stop
touch "$root/other"
"$root/current/uninstall.sh"
[[ $(cat default) = graphical.target ]]
[[ ! -L $root/current && ! -d $root/releases && -f $root/other ]]
[[ ! -e etc/systemd/system/billboard.service && ! -e etc/systemd/system/billboard-kiosk.service ]]
[[ ! -e etc/systemd/system/billboard-kiosk-watchdog.service && ! -e etc/systemd/system/billboard-kiosk-watchdog.timer ]]
[[ ! -e run/billboard ]]
grep -qx 'stop billboard-kiosk-watchdog.timer' log
grep -qx 'disable billboard-kiosk-watchdog.timer' log
[[ $(cat var/lib/billboard/slides) = saved && $(cat etc/billboard/release-key.pem) = trusted ]]
grep -qx '# saved' etc/billboard/billboard.env
echo multi-user.target > default
release/install.sh
release/install-kiosk.sh
grep -qx 'start billboard-kiosk-watchdog.timer' log
release/uninstall.sh
release/uninstall.sh
[[ $(cat default) = multi-user.target ]]
grep -qx 'disable billboard.service' log

# From here on, the older release is the real one from before the watchdog.
timer=billboard-kiosk-watchdog.timer
units=etc/systemd/system
echo 0 > legacy/VERSION
echo 4 > release/VERSION
release/install.sh
release/install-kiosk.sh
[[ -e enabled/$timer && -e running/$timer ]]

# When a switch to it fails, the watchdog is as it was: on and running, or switched off.
cp -R legacy "$root/releases/0"
touch "$root/releases/0/fail-start"
if "$root/current/activate.sh" 0; then exit 1; fi
[[ $(cat "$root/current/VERSION") = 4 && -e enabled/$timer && -e running/$timer ]]
systemctl stop $timer
systemctl disable $timer
if "$root/current/activate.sh" 0; then exit 1; fi
[[ $(cat "$root/current/VERSION") = 4 && -e $units/$timer && ! -e enabled/$timer && ! -e running/$timer ]]
systemctl enable $timer
systemctl start $timer

# Activating refuses a unit it does not own too, whichever way it goes.
cp "$units/$timer" timer.ours
echo 'Unit=something-else.service' > "$units/$timer"
for version in 0 4; do
  if "$root/current/activate.sh" $version; then exit 1; fi
  [[ $(cat "$root/current/VERSION") = 4 && $(cat "$units/$timer") = Unit=something-else.service ]]
done
mv timer.ours "$units/$timer"
rm -r "$root/releases/0"

# The server went back to the older release. Its own installer knows nothing of the watchdog,
# so the update takes the units out.
echo ID=ubuntu > etc/os-release
cp -R legacy billboard-0
tar -czf served/billboard-0.tar.gz billboard-0
(cd served && sha256sum billboard-0.tar.gz > billboard-linux-x64.sha256)
openssl genpkey -algorithm ed25519 -out key.pem 2>/dev/null
openssl pkey -in key.pem -pubout -out etc/billboard/release-key.pem
openssl pkeyutl -sign -inkey key.pem -rawin -in served/billboard-linux-x64.sha256 -out served/billboard-linux-x64.sha256.sig
cat > bin/curl <<'STUB'
#!/bin/bash
while [[ $1 != -o ]]; do shift; done
cp "$machine/served/${3##*/}" "$2"
STUB
chmod +x bin/curl
"$root/current/update.sh" https://signs.example
[[ $(cat "$root/current/VERSION") = 0 ]]
[[ ! -e $units/$timer && ! -e $units/billboard-kiosk-watchdog.service && ! -e enabled/$timer && ! -e running/$timer ]]

# Its installer run by hand leaves the units, so they must do nothing without the script. The
# next update starts the timer again, as a startup in between would have skipped it.
release/install.sh
legacy/install.sh
[[ $(cat "$root/current/VERSION") = 0 && ! -e $root/current/watchdog.sh ]]
for unit in $timer billboard-kiosk-watchdog.service; do
  grep -qx "ConditionPathExists=$machine/opt/billboard/current/watchdog.sh" "$units/$unit"
done
systemctl stop $timer
release/install.sh
[[ $(cat "$root/current/VERSION") = 4 && -e running/$timer ]]
echo 'Kiosk lifecycle passed.'
