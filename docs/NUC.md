# Install on a store NUC

The NUC runs one local service (Studio, Player and API on port 3000) and shows the Player full screen from startup, with nobody signed in. Once installed, it needs no internet.

## What you need

- A 64-bit Intel or AMD computer with **Ubuntu Server 26.04 LTS** (recommended). With Ubuntu Desktop, the Player takes the desktop's place; see step 3.
- OpenSSH turned on during the Ubuntu setup, and an account that can use `sudo`.
- Internet during installation only.
- In the computer's BIOS, set it to turn on by itself after a power cut. On the TV, turn off sleep timers and automatic power-off.

## Install from your central server

If you run a [central server](CENTRAL.md) that [offers the kiosk software](CENTRAL.md#offer-the-kiosk-software), the NUC can get everything from there. In Studio, open **Screens > Add a screen > Set up a new kiosk computer**, and run the command it shows on the NUC:

```bash
curl -fsSL https://billboard.example.com/downloads/install.sh | sudo bash -s -- https://billboard.example.com
sudo reboot
```

It checks the release's signature, installs the service and the Player, and links them to that server. The TV then shows a code to enter under **Screens**. On Ubuntu Desktop it stops and explains how to continue.

**The first installation trusts the server.** The command runs a script from it as root, and that script brings the key that releases are checked with. HTTPS makes sure it is really your server. From then on the kiosk keeps that key in `/etc/billboard/release-key.pem`, and its own `update.sh` refuses releases signed with any other, whatever the server says. Running the command from Studio again trusts the server's script again, so use `update.sh` for updates.

To check the script before running it, compare it with the one in the image. Get the first line's result on the server itself, through SSH, and not from the website:

```bash
docker compose exec billboard sha256sum /app/downloads/install.sh         # on the server, in deploy/server
curl -fsSO https://billboard.example.com/downloads/install.sh             # on the NUC
sha256sum install.sh                                                      # must show the same
sudo bash install.sh https://billboard.example.com
```

It is safe to run again, for example after losing the connection halfway. Settings and the link to the server are kept.

To install by hand instead, download the release, its checksum and signature from the same place. If you got `release-key.pem` from a kiosk you already trust (`/etc/billboard/release-key.pem`), check the release before you copy it:

```bash
openssl pkeyutl -verify -pubin -inkey release-key.pem -rawin -in billboard-linux-x64.sha256 -sigfile billboard-linux-x64.sha256.sig
sha256sum -c billboard-linux-x64.sha256
```

Then continue with step 2 below.

## Install without a central server

1. On your development computer, make the release. It contains everything, including Node:

   ```bash
   npm ci
   npm run package
   scp release/billboard-*.tar.gz YOU@NUC:
   ```

2. On the NUC, install the service:

   ```bash
   tar xzf billboard-*.tar.gz
   cd billboard-*/
   sudo ./install.sh
   ```

3. Show the Player on the TV. This installs `cage` (a minimal full-screen display) and Google Chrome, from Google's own package source:

   ```bash
   sudo ./install-kiosk.sh
   ```

   On Ubuntu Desktop it stops and explains how to continue with `--replace-desktop`, and how to undo that.

4. Restart with `sudo reboot`. The TV should show "Nothing published yet" until you publish.

## Change what is on screen

Billboard has **no login yet**, so it only accepts connections from the NUC itself. Reach it through SSH, which provides the login and encryption:

```bash
ssh -L 3300:localhost:3000 YOU@NUC
```

Keep that open and visit http://localhost:3300 on your computer. Design there and press **Publish**, or use **Import…** to bring in a presentation exported from another computer and then publish it.

Don't put a reverse proxy in front of the NUC, or make it listen on the network, until Billboard has a login: anyone who could reach it could change the screen.

## Update and roll back

On a kiosk installed from a central server, after updating the server:

```bash
sudo /opt/billboard/current/update.sh
```

Otherwise, copy a new release over and run its `install.sh`. Either way, if the new version doesn't start, the installer goes back to the previous one. The screen goes blank for a few seconds during an update.

```bash
/opt/billboard/current/activate.sh                 # list installed versions
sudo /opt/billboard/current/activate.sh VERSION    # switch to one of them
```

Old versions stay in `/opt/billboard/releases/`. Delete the ones you no longer need, but not the one in use.

## Back up and restore

Everything you create is in `/var/lib/billboard`. The Player keeps showing its slides while the service is stopped.

```bash
sudo systemctl stop billboard
sudo tar czf billboard-backup.tar.gz -C /var/lib billboard
sudo systemctl start billboard
```

To restore, stop the service, move the current `/var/lib/billboard` aside, then run `sudo tar xzf billboard-backup.tar.gz -C /var/lib` and start the service.

## If something is wrong

First run the read-only report; it covers most of the table below and prints no passwords or keys:

```bash
sudo /opt/billboard/current/diagnose.sh
```

| Look at | Command |
| --- | --- |
| Is it running? | `systemctl status billboard billboard-kiosk` |
| Service messages | `journalctl -u billboard -e` |
| Screen messages | `journalctl -u billboard-kiosk -e` (Chrome's D-Bus errors are harmless) |
| Restart the screen | `sudo systemctl restart billboard-kiosk` |
| Watchdog messages | `journalctl -u billboard-kiosk-watchdog -e` |

If the browser on the TV freezes, the watchdog (a small check every 30 seconds) restarts the kiosk by itself, at most three times in ten minutes. If that doesn't help, it says so in its journal and keeps trying at that pace. The Player keeps the local service posted every few seconds, so a quiet central server, a long static slide, a slowly downloading new presentation or a just-restarted service never triggers it. Going back to a release from before the watchdog with `activate.sh` or `update.sh` removes its units. If you run such a release's own `install.sh` instead, the units stay but do nothing.

Settings are in `/etc/billboard/billboard.env`. If you can't sign in at the NUC's own keyboard, press Ctrl+Alt+F2 for a text login.

## How it is set up

- `billboard.service` runs as its own user, can write only to `/var/lib/billboard`, and restarts after a crash.
- `billboard-kiosk.service` runs `cage` and Chrome as a second user, on the first screen terminal. Chrome keeps its security sandbox. It restarts after a crash too.
- The kiosk session holds a systemd idle and sleep inhibitor for exactly as long as Chrome runs, so the computer does not idle the display away; stopping or uninstalling the kiosk releases it. If the session is not allowed to block sleep, the kiosk says so in its journal and plays anyway.
- The pointer is hidden during playback: the Player page turns off pointer events for the slides, which need no mouse. Studio still shows its own cursor while editing.
- `billboard-kiosk-watchdog.timer` checks every 30 seconds that the Player is still answering the local service, and restarts the kiosk if it is not (bounded, with the reason in the journal).
- The Player loads all slides first, so it keeps playing if the service stops.

## Outside the installer's control

Some things can only be set by hand, in firmware or on the TV. Check them once, when the kiosk is set up:

- **The computer turns on after a power cut.** In the BIOS/UEFI, set power restoration to "on" (sometimes called AC Recovery or After Power Loss).
- **The disk unlocks without anyone typing.** Full-disk encryption needs a password at boot, which nobody is there to type. Install Ubuntu without it on an unattended kiosk.
- **The TV input stays on the right connector**, and its own sleep timer, energy saving and automatic power-off are off.
- Ubuntu's own sleep settings, if any desktop leftovers remain. A server install has none.

`diagnose.sh` shows the state of some of these, but cannot change any of them.

## Field test checklist

Run through this on a real kiosk before putting it in a store. Record what was tested, on what, and for how long; keep simulated results (scripts and containers) separate from physical ones.

| Check | Result |
| --- | --- |
| Cold boot with no keyboard, mouse or network: the published presentation appears on its own | |
| Ubuntu version, computer model, TV model | |
| A static slide overnight, past every idle timeout: the TV stays lit and playback continues | |
| Recovery after AC power is restored (note any firmware or TV settings it needed) | |
| Killing Chrome, cage or the service by hand: each comes back within seconds | |
| A new publish changes the screen, and stopping the kiosk clears its sleep inhibitor (`systemd-inhibit --list`) | |
| Uninstall on Server and Desktop: the previous startup target returns after a reboot, and presentations and pairing survive | |

## Uninstall

Run these commands on the kiosk, over SSH or from a text login (Ctrl+Alt+F2). If installation stopped before the current release was linked, run `sudo ./uninstall.sh` from the unpacked release instead.

```bash
sudo /opt/billboard/current/uninstall.sh
sudo reboot
```

The uninstaller stops and disables both services, removes their unit files and installed releases, and restores desktop startup if this installer changed it. If stopping a service fails, fix the reported problem and run the uninstaller again.

Older installations did not record the desktop change. **Only if this computer previously started a desktop** and you used `--replace-desktop` with an older installer, run `sudo systemctl set-default graphical.target` before rebooting.

This keeps presentations and device credentials in `/var/lib/billboard`, settings and the trusted key in `/etc/billboard`, service accounts, group memberships, the browser profile, installed packages and Chrome’s APT configuration. Reinstalling can reuse the existing pairing. Before handing the computer to someone else, remove the screen in Studio and wipe the computer according to your organisation’s procedures.
