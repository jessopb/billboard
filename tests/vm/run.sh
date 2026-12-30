#!/bin/bash
# Run from the repository on an x86-64 Linux host. Never install anything on the host.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
cache=$PWD/data/kiosk-vm
mkdir -p "$cache"
exec 9>"$cache/lock"
flock -n 9 || { echo "Another VM test is running." >&2; exit 1; }
available=$(df -B1 --output=avail "$cache" | tail -1)
(( available >= 20*1024*1024*1024 )) || { echo "Need 20 GiB free before starting." >&2; exit 1; }
iso=$(command -v genisoimage || echo "$cache/tools/usr/bin/genisoimage")
[[ -x $iso ]] || { echo "Missing genisoimage. See docs/VM.md." >&2; exit 1; }
for tool in qemu-system-x86_64 qemu-img ssh ssh-keygen curl gpgv openssl; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. See docs/VM.md." >&2; exit 1; }
done
if [[ ! -r /dev/kvm || ! -w /dev/kvm ]]; then
  id -nG "$(id -un)" | grep -qw kvm && sg kvm -c 'test -r /dev/kvm && test -w /dev/kvm' || { echo "KVM access required." >&2; exit 1; }
fi

run=$(mktemp -d "$cache/run.XXXXXXXX")
logs=$cache/logs
mkdir -p "$logs"
export run
cleanup() {
  local status=$?
  trap - EXIT
  if [[ -s $run/pid ]]; then
    local pid
    pid=$(cat "$run/pid")
    kill "$pid" 2>/dev/null || true
    for _ in {1..50}; do [[ -e $run/pid ]] || break; sleep .1; done
  fi
  if [[ -n ${central:-} ]]; then
    kill "$central" 2>/dev/null || true
    wait "$central" || true
  fi
  du -sh "$run"
  rm -rf -- "$run"
  if (( status )); then echo "VM test failed. See $logs" >&2; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

base=$cache/ubuntu.img
url=https://cloud-images.ubuntu.com/releases/26.04/release
image=ubuntu-26.04-server-cloudimg-amd64.img
if [[ ! -f $base ]]; then
  for file in SHA256SUMS SHA256SUMS.gpg; do
    curl -fsSL --retry 3 "$url/$file" -o "$cache/$file"
  done
fi
gpgv --keyring /usr/share/keyrings/ubuntu-cloudimage-keyring.gpg "$cache/SHA256SUMS.gpg" "$cache/SHA256SUMS"
hash=$(awk -v file="*$image" '$2 == file {print $1}' "$cache/SHA256SUMS")
[[ $hash =~ ^[a-f0-9]{64}$ ]]
if [[ ! -f $base ]]; then
  curl -fSL --retry 3 "$url/$image" -o "$run/image"
  echo "$hash  $run/image" | sha256sum -c -
  mv "$run/image" "$base"
else
  echo "$hash  $base" | sha256sum -c -
fi
chmod 400 "$base"

echo 'Building and signing a disposable release...'
(umask 022; npm run build) > "$logs/build.log" 2>&1
cp -R dist "$run/server"
node --input-type=module - "$run/server/downloads" <<'JS'
import { generateKeyPairSync } from 'node:crypto';
import { makeDownloads } from './scripts/downloads.mjs';
import { checkComputer } from './scripts/package.mjs';
checkComputer();
const keys = generateKeyPairSync('ed25519');
console.log(makeDownloads({
  root: process.cwd(), folder: process.argv[2],
  privateKey: keys.privateKey.export({format:'der', type:'pkcs8'}).toString('base64'),
  publicKey: keys.publicKey.export({format:'der', type:'spki'}).toString('base64')
}));
JS
export BILLBOARD_DATA_DIR="$run/accounts" BILLBOARD_PORT=18321 BILLBOARD_HOST=127.0.0.1
VM_PASSWORD=$(openssl rand -hex 16)
export VM_PASSWORD
echo "$VM_PASSWORD" | node "$run/server/central.js" add vmtest
node "$run/server/central.js" > "$logs/central.log" 2>&1 &
central=$!
sleep 2
kill -0 "$central"
curl -fsS "http://127.0.0.1:$BILLBOARD_PORT/api/health" >/dev/null

ssh-keygen -q -t ed25519 -N '' -f "$run/key"
ssh-keygen -q -t ed25519 -N '' -f "$run/host"
echo "[127.0.0.1]:18222 $(cat "$run/host.pub")" > "$run/known_hosts"
echo 'instance-id: billboard-kiosk' > "$run/meta-data"
cat > "$run/user-data" <<CLOUD
#cloud-config
ssh_pwauth: false
ssh_authorized_keys:
  - $(cat "$run/key.pub")
ssh_keys:
  ed25519_private: |
$(sed 's/^/    /' "$run/host")
  ed25519_public: $(cat "$run/host.pub")
CLOUD
"$iso" -quiet -output "$run/seed.iso" -volid cidata -joliet -rock "$run/user-data" "$run/meta-data"
qemu-img create -q -f qcow2 -F qcow2 -b "$base" "$run/disk.qcow2" 12G
echo 'Starting Ubuntu Server with 2 vCPUs, 2 GiB RAM and a 12 GiB sparse overlay...'
: > "$logs/serial.log"
export logs
launch='exec qemu-system-x86_64 -accel kvm -cpu host -smp 2 -m 2048 -display none -vga virtio -daemonize -pidfile "$run/pid" -serial "file:$logs/serial.log" -drive "file=$run/disk.qcow2,if=virtio,format=qcow2" -cdrom "$run/seed.iso" -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:18222-:22'
if [[ -r /dev/kvm && -w /dev/kvm ]]; then
  bash -c "$launch"
else
  sg kvm -c "$launch"
fi
guest() {
  timeout 15m ssh -F /dev/null -p 18222 -i "$run/key" -o IdentitiesOnly=yes -o BatchMode=yes \
    -o UserKnownHostsFile="$run/known_hosts" -o StrictHostKeyChecking=yes -o ConnectTimeout=4 \
    -o ServerAliveInterval=10 -o ServerAliveCountMax=3 "$@"
}
wait_for_boot() {
  local previous=${1:-} boot_id
  for _ in {1..60}; do
    if boot_id=$(guest ubuntu@127.0.0.1 cat /proc/sys/kernel/random/boot_id 2>"$logs/ssh.log") && [[ -n $boot_id && $boot_id != "$previous" ]]; then
      guest ubuntu@127.0.0.1 'cloud-init status --wait && cat /etc/os-release | head -1'
      return
    fi
    sleep 2
  done
  tail -10 "$logs/serial.log"
  return 1
}
wait_for_boot
# A separate tunnel lets SSH finish commands even while the kiosk has
# a persistent HTTP connection. Rebooting closes this tunnel.
guest -fN -o ExitOnForwardFailure=yes -R "127.0.0.1:18321:127.0.0.1:$BILLBOARD_PORT" ubuntu@127.0.0.1
echo "Installing the signed release in the guest..."
guest ubuntu@127.0.0.1 'set -eo pipefail; curl -fsS http://127.0.0.1:18321/downloads/install.sh | sudo bash -s -- http://127.0.0.1:18321' > "$logs/install.log" 2>&1 || { tail -25 "$logs/install.log"; exit 1; }
echo 'Checking services and pairing...'
guest ubuntu@127.0.0.1 'sudo bash -s' < tests/vm/check.sh
code=$(guest ubuntu@127.0.0.1 'for i in {1..45}; do
  code=$(curl -fsS http://localhost:3000/api/active | /opt/billboard/current/node -pe "JSON.parse(require(\"fs\").readFileSync(0)).pairing?.code || \"\"")
  if [[ -n $code ]]; then echo "$code"; exit 0; fi
  sleep 2
done; exit 1')
VM_CODE=$code node tests/vm/publish.mjs
echo 'Rebooting without the tunnel to the central server...'
boot=$(guest ubuntu@127.0.0.1 'cat /proc/sys/kernel/random/boot_id')
guest ubuntu@127.0.0.1 'sudo systemctl reboot' || [[ $? = 255 ]]
wait_for_boot "$boot"
guest ubuntu@127.0.0.1 'sudo bash -s' < tests/vm/check.sh
guest ubuntu@127.0.0.1 'sudo bash -s' < tests/vm/remove.sh
echo 'VM lifecycle passed.'
