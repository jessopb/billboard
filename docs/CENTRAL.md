# Central server

One server where people sign in, design their slides and publish them to their own screens. Screens fetch new versions themselves, so a store needs no open ports, and they keep playing when the server or the internet is down.

Each account has one presentation, shown on all of its screens.

## Try it on one computer

```bash
npm run dev:sync
```

This starts a server and a kiosk side by side and prints their addresses. The data is in `data/sync-central` and `data/sync-kiosk`.

## Use the development Player as a kiosk

This connects `npm run dev` to a server that is already running, and keeps live reload:

```bash
BILLBOARD_SERVER=https://billboard.example.com npm run dev
```

1. Open http://localhost:3000/player/?screen. It shows a code.
2. Sign in to Studio **on the server**, open **Screens** and enter the code.

What you publish on the server now appears in this Player. Publishing in the local Studio is refused while it is linked.

- **With a setup key** instead of a code, also set `BILLBOARD_SETUP_KEY`. It works once; remove it afterwards, and the link stays.
- **In a file:** both settings can go in `.env` in the repository's root folder, which Git ignores. Settings in the shell win. In the shell, a key can end up in its history.
- **Data** is in `data/dev-kiosk`, so your own project in `data/dev` is untouched. For more than one test kiosk, give each its own folder with `BILLBOARD_DATA_DIR=/absolute/path`. If you already set that, choose another folder: a linked kiosk replaces what is playing there.
- **To go back**, remove `BILLBOARD_SERVER`, the key and any data folder you set, from both the shell and `.env`, then restart.

## Install

If you use d.rymcg.tech, follow [its own guide](../deploy/server/d.ry/billboard/README.md) instead of this section. It also [creates the first account](../deploy/server/d.ry/billboard/README.md#the-first-account) for you.

You need a Linux server with Docker, a domain name that points to it, and a reverse proxy that provides HTTPS, such as Traefik, Caddy or nginx.

```bash
git clone YOUR_REPOSITORY billboard && cd billboard/deploy/server
cp .env.example .env      # then set BILLBOARD_HOSTNAME
docker compose up -d --build
```

Point the proxy at `127.0.0.1:3000`. It must:

- pass on the original `Host`, and set `X-Forwarded-For` and `X-Forwarded-Proto`;
- allow uploads of 1 GB (nginx: `client_max_body_size 1000m`).

If the proxy itself runs in Docker, connect both to one Docker network instead and use port 3000 of the `billboard` service.

## Accounts

There is no public sign-up. Add people from the server, with these commands or with [`make`](../deploy/server/d.ry/billboard/README.md#other-commands) under d.rymcg.tech; you are asked for a password of at least 10 characters:

```bash
docker compose exec billboard node /app/central.js add NAME
docker compose exec billboard node /app/central.js password NAME   # also signs them out everywhere
docker compose exec billboard node /app/central.js accounts        # lists everyone
```

## Add a screen

There are two ways to link a kiosk to an account. Install it first, as described in [NUC.md](NUC.md).

**With a setup key**, when you prepare the kiosk yourself:

1. In Studio on the server, open **Screens**, enter a name and choose **Get setup key**.
2. Add the two lines it shows to `/etc/billboard/billboard.env` on the kiosk, for example with `sudo nano`, then run `sudo systemctl restart billboard`. Only root can read that file.

The kiosk links itself the first time it reaches the server. The key works once, within 90 days. Until then, anyone who has it can use it, so treat it like a password; removing the screen in Studio cancels it.

Kiosks installed with an earlier version left that file readable by every user of the kiosk. Running the new `install.sh` closes it. If a key was in there and other people use that computer, remove the screen and prepare it again.

**With a code**, when the kiosk is already in front of someone:

1. On the kiosk, set the server in `/etc/billboard/billboard.env`, then restart the service:

   ```bash
   BILLBOARD_SERVER=https://billboard.example.com
   ```
   ```bash
   sudo systemctl restart billboard
   ```
2. The TV shows a code in the corner. In Studio on the server, open **Screens** and enter it with a name.

If you prepare every kiosk yourself, set `BILLBOARD_PAIRING_CODES=off` in `deploy/server/.env`. Unknown devices then get nothing from the server.

From then on the screen follows that account. Publishing on the kiosk itself is refused, so the two can't disagree. To make it independent again, remove the screen in Studio, remove the setting, and restart the service.

Removing a screen in Studio stops its updates. It keeps playing what it has and shows a new code.

## What Studio says about a screen

| Status | Meaning |
| --- | --- |
| Online, up to date | The Player on the screen confirmed that it is showing the active version. |
| Updating… | It is downloading, or the Player is about to change over. |
| Could not update / Could not show it | The reason follows. The screen keeps trying, and downloads a fresh copy if its own is damaged. |
| Online, but the Player is not showing anything | The service runs, but the Player hasn't reported for 15 seconds. Check Chrome and the TV. |
| Offline since … | It hasn't checked in for 45 seconds. It keeps playing what it has. |

Only a Player opened at `/player/?screen` reports, as the kiosk does. Looking at `/player/` from another computer doesn't count.

A presentation can hold up to 1,000 MB and 2,000 files. Publishing refuses more, because screens could not install it.

## Update

In `deploy/server`:

```bash
git pull && docker compose up -d --build
```

If you installed from `deploy/central`, that folder is now `deploy/server`. Git doesn't move your settings, so run `mv -n deploy/central/.env deploy/server/` from the root of the repository after pulling, then continue in the new folder. The data stays where it is.

## Back up and restore

The database and the files belong together, so stop the service while copying:

```bash
docker compose stop
docker run --rm -v billboard-central_data:/data:ro -v "$PWD":/backup node:24-slim tar czf /backup/billboard-backup.tar.gz -C /data .
docker compose start
```

To restore into a new, empty installation:

```bash
docker compose create
docker run --rm -v billboard-central_data:/data -v "$PWD":/backup node:24-slim tar xzpf /backup/billboard-backup.tar.gz -C /data
docker compose start
```

The backup holds password hashes and everyone's slides, so store it safely.

## Security

- Passwords are stored as scrypt hashes. After 10 wrong tries for a name, that visitor waits 15 minutes.
- Each screen has its own key, which can only fetch what its account has published. Nobody's password is on a screen.
- Accounts can't see each other's slides, files or screens.
- One network can have 50 screens waiting for a code, and unknown devices may check in 120 times a minute. A whole IPv6 /64 network counts as one. Only two passwords are checked at a time. Linked screens are not affected by these limits.
- These limits stop small floods, not large ones. Add rate limits in the reverse proxy, or a service in front of it. **The proxy must set `X-Forwarded-For`,** or all visitors share one limit.
- There is no limit yet on how much space one account may use, so only add people you trust.
