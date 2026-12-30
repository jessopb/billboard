# Run inside the test VM over SSH.
set -euo pipefail
[[ $EUID = 0 && $(cat /var/lib/cloud/data/instance-id) = billboard-kiosk ]] || exit 1
cd /opt/billboard/current
for unit in billboard billboard-kiosk billboard-kiosk-watchdog.timer; do
  systemctl is-enabled "$unit"
  systemctl is-active "$unit"
done
for _ in {1..45}; do
  if curl -fsS http://localhost:3000/api/health | grep -q '"playerLastSeenMs":[0-9]'; then
    systemd-inhibit --list | grep Billboard-kiosk-playback
    ./diagnose.sh
    exit 0
  fi
  sleep 2
done
journalctl -b -u billboard-kiosk --no-pager -n 30
exit 1
