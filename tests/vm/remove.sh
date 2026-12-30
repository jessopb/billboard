# Run inside the guest after reboot with no central server available.
set -euo pipefail
[[ $EUID = 0 && $(cat /var/lib/cloud/data/instance-id) = billboard-kiosk ]] || exit 1
if curl -fsS http://127.0.0.1:18321/api/health 2>/dev/null; then exit 1; fi
curl -fsS http://localhost:3000/api/active | /opt/billboard/current/node -e '
  if (!JSON.parse(require("fs").readFileSync(0)).manifest?.revisionId) process.exit(1)'
echo 'Cached presentation available. Checking recovery after Chrome exits...'
current=/opt/billboard/current
wait_for_player() {
  local after
  after=$(date +%s%3N)
  for _ in {1..45}; do
    if curl -fsS http://localhost:3000/api/health | "$current/node" -e '
      const seen = JSON.parse(require("fs").readFileSync(0)).playerLastSeenMs;
      process.exit(seen > Number(process.argv[1]) ? 0 : 1)' "$after"; then return; fi
    sleep 2
  done
  journalctl -b -u billboard-kiosk -n 20 --no-pager
  exit 1
}
old=$(systemctl show -p MainPID --value billboard-kiosk)
pkill -KILL -u billboard-kiosk -x chrome
sleep 5
wait_for_player
[[ $(systemctl show -p MainPID --value billboard-kiosk) != "$old" ]]

# Freeze the browser without exiting. The real timer must notice and recover
# after the initial two-minute grace period, without a central connection.
echo 'Waiting for the watchdog to recover a frozen browser...'
old=$(systemctl show -p MainPID --value billboard-kiosk)
pkill -STOP -u billboard-kiosk -x chrome
# Allow for the timer interval and systemd’s 90-second stop timeout.
for _ in {1..150}; do
  pid=$(systemctl show -p MainPID --value billboard-kiosk)
  if [[ $pid != 0 && $pid != "$old" ]]; then break; fi
  sleep 2
done
[[ $pid != 0 && $pid != "$old" && -s /run/billboard/watchdog/restarts ]]
wait_for_player

# Exercise the offline installer with a second version of the same payload.
echo 'Checking an offline upgrade and rollback...'
original=$(cat "$current/VERSION")
copy=$(mktemp -d /var/tmp/billboard-vm.XXXXXXXX)
cp -a "$current/." "$copy/"
echo "$original-vmtest" > "$copy/VERSION"
"$copy/install.sh"
[[ $(cat "$current/VERSION") = "$original-vmtest" ]]
wait_for_player
"$current/activate.sh" "$original"
[[ $(cat "$current/VERSION") = "$original" ]]
wait_for_player
echo 'Removing Billboard...'
/opt/billboard/current/uninstall.sh
for unit in billboard.service billboard-kiosk.service billboard-kiosk-watchdog.timer billboard-kiosk-watchdog.service; do
  [[ ! -e /etc/systemd/system/$unit ]]
  if systemctl is-active --quiet "$unit"; then exit 1; fi
done
[[ ! -L /opt/billboard/current && ! -d /opt/billboard/releases ]]
[[ -s /var/lib/billboard/device.json && -s /etc/billboard/release-key.pem ]]
if systemd-inhibit --list | grep -q Billboard-kiosk-playback; then exit 1; fi
