# Install on a store NUC

The NUC runs one local service (Studio, Player and API on port 3000) and shows the Player full screen from startup, with nobody signed in. Once installed, it needs no internet.

## What you need

- A 64-bit Intel or AMD computer with **Ubuntu Server 26.04 LTS** (recommended). With Ubuntu Desktop, the Player takes the desktop's place; see step 3.
- OpenSSH turned on during the Ubuntu setup, and an account that can use `sudo`.
- Internet during installation only.
- In the computer's BIOS, set it to turn on by itself after a power cut. On the TV, turn off sleep timers and automatic power-off.

## Install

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

Copy a new release over and run its `install.sh`. If the new version doesn't start, the installer goes back to the previous one. The screen goes blank for a few seconds during an update.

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

| Look at | Command |
| --- | --- |
| Is it running? | `systemctl status billboard billboard-kiosk` |
| Service messages | `journalctl -u billboard -e` |
| Screen messages | `journalctl -u billboard-kiosk -e` (Chrome's D-Bus errors are harmless) |
| Restart the screen | `sudo systemctl restart billboard-kiosk` |

Settings are in `/etc/billboard/billboard.env`. If you can't sign in at the NUC's own keyboard, press Ctrl+Alt+F2 for a text login.

## How it is set up

- `billboard.service` runs as its own user, can write only to `/var/lib/billboard`, and restarts after a crash.
- `billboard-kiosk.service` runs `cage` and Chrome as a second user, on the first screen terminal. Chrome keeps its security sandbox. It restarts after a crash too.
- The Player loads all slides first, so it keeps playing if the service stops.
- `sudo ./uninstall.sh` removes the program and keeps the presentations.
