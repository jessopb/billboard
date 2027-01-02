# Kiosk

Runs Billboard on a store computer and shows the Player full screen from startup. `npm run package` packs this folder with the app and Node into one release file.

## Install

If your central Billboard server offers it, use the command under **Screens > Add a screen > Set up a new kiosk computer** in Studio there instead. It does all of this, and links the kiosk.

You need a 64-bit Intel or AMD computer with Ubuntu, and internet during installation. From the unpacked release:

```bash
sudo ./install.sh          # the service, or an update of it
sudo ./install-kiosk.sh    # the Player on the TV; only the first time
sudo reboot
```

## Link it to a server

Optional. In `/etc/billboard/billboard.env`, set the address, then run `sudo systemctl restart billboard`:

```bash
BILLBOARD_SERVER=https://billboard.example.com
```

The TV shows a code. In Studio on the server, open **Screens** and enter it. To skip the code, get a setup key there and also set `BILLBOARD_SETUP_KEY`.

## Afterwards

```bash
systemctl status billboard billboard-kiosk          # is it running?
/opt/billboard/current/activate.sh                  # list installed versions
sudo /opt/billboard/current/activate.sh VERSION     # switch to one of them
sudo /opt/billboard/current/update.sh                # update from the central server, if installed from there
sudo /opt/billboard/current/diagnose.sh              # a read-only report: services, inhibitors, display, disk, pairing
sudo /opt/billboard/current/wifi.sh "NAME"         # connect to a Wi-Fi network
sudo /opt/billboard/current/uninstall.sh             # then reboot
```

On the kiosk's own keyboard, Ctrl+Alt+F2 opens a text login and Ctrl+Alt+F1 goes back to the Player.

While it plays, the kiosk holds a sleep inhibitor so the display stays awake, hides the pointer, and a small watchdog restarts the browser if it freezes. Uninstall restores desktop startup if this installer changed it. It keeps presentations, pairing, settings, service accounts, browser data, installed packages and Chrome’s APT configuration. See [Uninstall](../../docs/NUC.md#uninstall) for older installations.

The full guides are in the Billboard repository: [docs/NUC.md](../../docs/NUC.md) for installing, backups and problems, and [docs/CENTRAL.md](../../docs/CENTRAL.md#add-a-screen) for linking. These links only work there.
