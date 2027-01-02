# Test a kiosk without deploying

Run `npm run test:vm` from the repository root as your normal user. The test boots Ubuntu Server 26.04 on KVM with a virtual display. The Ubuntu package installer, systemd, Cage and Chrome run inside the guest.

## Host requirements

- x86-64 Linux with hardware virtualization enabled, QEMU, and read/write access to `/dev/kvm`. The script also tries `sg kvm` for a newly added group member.
- Two virtual CPUs, 2 GiB of guest memory and at least 20 GiB free on the workspace filesystem before the run. The guest disk grows as needed up to 12 GiB.
- Node.js 24, the repository dependencies and Playwright Chromium. On Ubuntu, install missing prerequisites with the following commands.

```bash
sudo apt install qemu-system-x86 qemu-utils genisoimage ubuntu-cloudimage-keyring openssh-client curl openssl gpgv
npm ci
npx playwright install chromium
```

On a host without a system installation of genisoimage, the test also accepts a copy extracted under `data/kiosk-vm/tools/usr/bin/`.

Run the test with internet access for Canonical’s image, Ubuntu packages and Google Chrome. Keep loopback ports 18222 and 18321 free. Avoid concurrent builds or Playwright runs in this checkout because they share `dist/`.

## What runs

1. Verify Canonical’s signed checksum list and the Ubuntu cloud image. Create a fresh QCOW2 overlay and a cloud-init seed with temporary SSH keys.
2. Build Billboard from this checkout, sign a release with a one-use test key and run a separate central server on the host’s loopback interface. The account and data live in the temporary run folder.
3. Forward the central server to the guest over SSH. Run the actual download installer inside Ubuntu and check service enablement, watchdog timer status and a Player heartbeat.
4. Use Chromium on the host to pair the guest in Studio, publish the sample and wait for the screen to report the published version.
5. Reboot without the SSH tunnel to the central server. Check the cached revision, Player heartbeat and sleep inhibitor. The guest retains its virtual network connection, but the central server is unavailable.
6. Kill Chrome and verify that systemd brings the Player back. Then suspend the Chrome processes without exiting. Allow several minutes for the actual watchdog timer to detect the missing heartbeat and restart playback.
7. Install a second version of the same payload using the offline installer, switch back to the original version, and verify fresh Player heartbeats after each change. This checks release switching within one build. It does not exercise cross-version data migrations.
8. Uninstall Billboard and check that the units, releases and sleep inhibitor are gone while the device identity and trusted release key remain.

The guest uses QEMU user-mode networking with outbound internet access. No host directories or Docker socket are mounted. This exercises the loopback HTTP installer path. Production HTTPS, Traefik, physical HDMI, GPU acceleration, TV sleep behavior and power recovery still need separate checks.

## Test the unattended Ubuntu installer

`npm run test:vm:autoinstall` starts earlier, with an empty disk. It makes an installer with `make-installer.sh` from Canonical's signed Ubuntu Server image, starts a UEFI virtual machine from it as a USB stick, and types nothing. After Ubuntu has turned the machine off, it starts from its own disk, sets up Billboard by itself, and goes through steps 4 to 8 above. It also checks that the setup keeps trying while the server can't be reached.

It also needs `sudo apt install xorriso ovmf` and 3 GiB of guest memory. The Ubuntu image, about 3 GB, is kept in `data/kiosk-vm/iso/`.

## Disk use and troubleshooting

A measured run used about 2.6 GiB for the temporary working directory in addition to the roughly 810 MiB image cache. Actual usage depends on the package versions. The test reuses the verified read-only image in `data/kiosk-vm/ubuntu.img`. To refresh it or reclaim its space, delete that file while no test is running. The next run fetches a fresh signed manifest and image. The test removes the temporary overlay, keys, accounts and signed release on normal exit or failure.

Check `data/kiosk-vm/logs/` for build, central server, serial console, SSH and installer logs. The logs and VM files are ignored by Git. If the test was forcibly killed, check for a running VM before removing any leftover `data/kiosk-vm/run.*` directory.
