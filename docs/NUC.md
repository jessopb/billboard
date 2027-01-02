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

## Install Ubuntu and the kiosk without anyone typing (experimental)

**Experimental:** a whole installation has not been tested yet. Try it on a spare computer first.

For a computer that only needs a USB stick, power, a network (cable or Wi-Fi) and the TV. It needs a central server that offers the kiosk software. **It erases the computer's disk.**

### With a stick that already has Ubuntu Server 26.04

Make the file, in this repository on your own Linux computer. It asks for a password for the maintenance account, `billboard-admin`:

```bash
deploy/installer/make-installer.sh --server https://billboard.example.com \
  --ssh-key ~/.ssh/id_ed25519.pub --out autoinstall.yaml
```

Then, depending on the stick:

- **You can add files to it** (made with Rufus in ISO mode, for example): copy `autoinstall.yaml` to its top folder, next to `casper`.
- **It is read-only** (made with Startup Disk Creator, balenaEtcher or `dd`): use a second stick, formatted as FAT32 with the label `CIDATA`. Copy the file onto it with the name `user-data`, without an extension, and add an empty file named `meta-data`. Leave both sticks in.

Start the computer from the Ubuntu stick. The installer asks once whether to continue with the autoinstall; type `yes`. To skip that question too, press `e` in the first menu, add the word `autoinstall` before `---` on the line that starts with `linux`, and press F10. When the computer has turned off, continue with step 4 below.

### With a new stick that asks nothing

1. On your own Linux computer, in this repository, download [Ubuntu Server 26.04 LTS](https://ubuntu.com/download/server) and compare its SHA-256 checksum with the one Ubuntu publishes. Then make the installer. It asks for a password for the maintenance account, `billboard-admin`:

   ```bash
   sudo apt install xorriso
   deploy/installer/make-installer.sh --server https://billboard.example.com \
     --ssh-key ~/.ssh/id_ed25519.pub --iso ubuntu-26.04.1-live-server-amd64.iso --out kiosk.iso
   ```

   Run it without options to see the others, such as the time zone and keyboard. With `--ssh-key`, SSH accepts only that key, and the password is for `sudo` and the kiosk's own keyboard.

2. Write `kiosk.iso` to a USB stick, for example with Ubuntu's Startup Disk Creator. This erases the stick.
3. Start the kiosk computer from the stick. After 15 seconds it installs Ubuntu by itself, and then **turns off**. Most computers need a key such as F10 once to choose the stick.
4. Take the stick out and turn the computer on. It installs Billboard from your server, which can take several minutes, restarts, and shows a pairing code on the TV. If there is no internet yet, it keeps trying every 30 seconds.

Good to know:

- It stops without changing anything unless the computer has exactly one internal disk. USB disks are never used.
- **A computer started from this stick is erased**, after those 15 seconds. Label it, and don't leave it in a kiosk.
- To link one kiosk without a code, get a setup key under **Screens > Add a screen** and run the script with `BILLBOARD_SETUP_KEY` set. Such an installer is for one kiosk only. Without a setup key, one stick can install any number.
- The installer contains the password's hash, and the setup key if you gave one. Keep it private.
- It uses any network cable with DHCP. For Wi-Fi, add `--wifi "NETWORK NAME"`. It asks for the password, which is then **in plain text on the stick**. It stops if the computer has no Wi-Fi that Ubuntu recognises. Networks that need a sign-in page or a username don't work.
- It installs the minimized Ubuntu Server: no extra languages, and few tools.
- To see what happened: `journalctl -u billboard-setup` on the kiosk.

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

## Maintenance at the kiosk

Connect a keyboard and press **Ctrl+Alt+F2**. The Player makes way for a text login, which needs the username and password of the computer's own account. Press **Ctrl+Alt+F1** to go back to the Player. While the login is on screen, nothing plays and the watchdog waits, so always go back or restart when you are done.

This needs a kiosk with this version or newer. Before it, the keys did nothing.

### Connect to Wi-Fi

After that login, or through SSH:

```bash
sudo /opt/billboard/current/wifi.sh "NETWORK NAME"
```

It asks for the password and waits for the connection. It remembers one network, next to any set up with Ubuntu; running it again replaces that one. Through SSH the connection may drop for a moment. Playback doesn't need the network, only new publishes do.

## Update and roll back

On a kiosk installed from a central server, after updating the server:

```bash
sudo /opt/billboard/current/update.sh
```

A kiosk from before Chrome's automatic updates and `wifi.sh` also needs this once, with internet:

```bash
sudo /opt/billboard/current/install-kiosk.sh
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

Settings are in `/etc/billboard/billboard.env`. If you can't sign in at the NUC's own keyboard, see [Maintenance at the kiosk](#maintenance-at-the-kiosk).

## How it is set up

- `billboard.service` runs as its own user, can write only to `/var/lib/billboard`, and restarts after a crash.
- `billboard-kiosk.service` runs `cage` and Chrome as a second user, on the first screen terminal. Chrome keeps its security sandbox. It restarts after a crash too.
- The kiosk session holds a systemd idle and sleep inhibitor for exactly as long as Chrome runs, so the computer does not idle the display away; stopping or uninstalling the kiosk releases it. If the session is not allowed to block sleep, the kiosk says so in its journal and plays anyway.
- The pointer is hidden during playback: the Player page turns off pointer events for the slides, which need no mouse. Studio still shows its own cursor while editing.
- `billboard-kiosk-watchdog.timer` checks every 30 seconds that the Player is still answering the local service, and restarts the kiosk if it is not (bounded, with the reason in the journal).
- Ubuntu installs security updates by itself, and Chrome's updates too. Between 3 and 5 at night the watchdog restarts the kiosk if Chrome was updated, which takes a few seconds.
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
