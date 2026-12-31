# Central server

One server where people sign in, design their slides and publish them to their own screens. Screens fetch new versions themselves, so a store needs no open ports, and they keep playing when the server or the internet is down.

Each customer has one presentation, shown on all of its screens. An administrator runs the service, and has no presentation.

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
2. Sign in to Studio **on the server**, open **Screens > Add a screen** and enter the code.

What you publish on the server now appears in this Player. Publishing in the local Studio is refused while it is linked.

- **With a setup key** instead of a code, also set `BILLBOARD_SETUP_KEY`. It works once; remove it afterwards, and the link stays.
- **In a file:** both settings can go in `.env` in the repository's root folder, which Git ignores. Settings in the shell win. In the shell, a key can end up in its history.
- **Data** is in `data/dev-kiosk`, so your own project in `data/dev` is untouched. For more than one test kiosk, give each its own folder with `BILLBOARD_DATA_DIR=/absolute/path`. If you already set that, choose another folder: a linked kiosk replaces what is playing there.
- **To go back**, remove `BILLBOARD_SERVER`, the key and any data folder you set, from both the shell and `.env`, then restart.

## Install

If you use d.rymcg.tech, follow [its own guide](../deploy/server/d.ry/billboard/README.md) instead of this section. It also [creates the administrator](../deploy/server/d.ry/billboard/README.md#the-administrator) for you.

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

### The front page

Everyone who opens the server's address sees a public page about Billboard. **Sign in** there leads to `/login`, and from there to `/manage`: Studio for customers, the Customers page for administrators. Bookmark `/manage` to skip the front page; it asks you to sign in when needed.

Set `BILLBOARD_CONTACT_EMAIL` in `deploy/server/.env` to the address for people who want to buy. Everyone can see it. Without it, the page has no contact button.

The page is in `site/`: plain HTML and CSS, without scripts or anything from other servers. Change it there and build again. Parts between `<!--contact-->` and `<!--/contact-->` only show when there is an address. A standalone Billboard or kiosk has no front page, and opens Studio straight away.

### Offer the kiosk software

The server can offer new kiosks everything they need, so you can set one up with a single command. For that it needs a key to sign the software with. Make one, then build again. In `deploy/server`:

```bash
node release-key.mjs .env
docker compose up -d --build
```

Without Node on the server, use `docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/work -w /work node:24-slim node release-key.mjs .env`. Under d.rymcg.tech, `make config` makes the key, and `make install` builds with it.

**Screens > Add a screen > Set up a new kiosk computer** in Studio then shows the command. The software matches the server's own version. Kiosks don't update by themselves; see [Update and roll back](NUC.md#update-and-roll-back).

- **Keep a private backup of both `BILLBOARD_RELEASE_` settings.** A kiosk remembers the key from its first installation and refuses updates signed with another one. If you lose the key, make a new one, and on every kiosk remove `/etc/billboard/release-key.pem` and run the command from Studio again.
- **The key is only used while building.** It is not in the image, and the running service never has it. Someone who breaks into the service can't sign an update for existing kiosks. A new kiosk has to trust the server the first time.
- **Anyone can download the software** without signing in. It contains no settings, logins or slides.
- Without a key, or when building on an ARM computer, the server works as usual but offers no downloads.

## Customers and administrators

There is no public sign-up. Add people from the server, with these commands or with [`make`](../deploy/server/d.ry/billboard/README.md#other-commands) under d.rymcg.tech; you are asked for a password of at least 10 characters:

```bash
docker compose exec billboard node /app/central.js add-admin NAME      # an administrator
docker compose exec billboard node /app/central.js add NAME            # a customer
docker compose exec billboard node /app/central.js password NAME       # also signs them out everywhere
docker compose exec billboard node /app/central.js accounts            # lists everyone
docker compose exec billboard node /app/central.js remove-admin NAME   # never the last one
docker compose exec billboard node /app/central.js log                 # the last 100 of these changes
```

| | Administrator | Customer | Screen |
| --- | --- | --- | --- |
| Signs in with | username and password | username and password | its own key |
| Edit, upload, publish, import and export | no | their own only | no |
| Add and remove screens | no | their own only | no |
| Fetch what is published | no | their own only | its customer's active version only |

Administrators can't open a customer's slides with their own login. **Reset password** shows them a temporary password, though, and whoever has that can sign in as the customer. The reset is in the log, and the customer notices, as their own password stops working. Whoever can use the server itself, or its backups, still can.

An administrator is always a separate login; a customer can't become one.

### The Customers page

Administrators see this page when they sign in. It lists every customer with their status, screens, storage and last sign-in. Choose a name for the details.

- **Add customer** makes up a password and shows it once, for you to pass on. The customer chooses their own when they first sign in. **Reset password** does the same.
- **Suspend**, for example when someone hasn't paid, signs them out at once. They can't sign in, publish or add screens. **Their screens keep playing what they have**, and still report how they are doing.
- **Cancel service** does the same, and shows that you don't expect them back. Nothing is deleted.
- **Reinstate** undoes either. Screens catch up by themselves, without being added again.

While a customer is suspended, a screen whose copy gets damaged can't download a new one. Everyone can change their own password: customers under **File**, administrators at the top of the page. That signs them out everywhere else.

Storage counts everything the customer has stored, including earlier published versions, and can be a minute behind on this page.

### Plans and limits

Choose a customer to set their plan: its name, how many screens and how much storage it includes, and when it renews. **An empty number means no limit**, which is how every customer starts.

- **Screens** include prepared ones, until their setup key runs out.
- **At the storage limit** the customer can't upload, publish, import or add templates. They can still save their slides and choose an earlier version, and their screens carry on. **File > Storage** in Studio shows what they use, and lets them delete old versions and unused files.
- **Lowering a limit** below what someone uses removes nothing. They just can't add more.
- **The renewal date** is only a reminder: the list marks it from 14 days before, and **Renewal due** shows who to follow up. Nothing is switched off by itself, so suspend someone yourself if they don't pay.
- **Notes** are for administrators. The customer never sees them.
 Every change is recorded with who made it; the details show it per customer.

## Add a screen

There are two ways to link a kiosk to a customer. Install it first, as described in [NUC.md](NUC.md). One installed with the command from **Screens > Add a screen > Set up a new kiosk computer** already knows the server and shows a code.

**With a setup key**, when you prepare the kiosk yourself:

1. In Studio on the server, open **Screens > Add a screen > Prepare a kiosk without a code**, enter a name and choose **Get setup key**.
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
2. The TV shows a code, large if it has nothing to play yet and otherwise in the corner. In Studio on the server, open **Screens > Add a screen** and enter it with a name.

If you prepare every kiosk yourself, set `BILLBOARD_PAIRING_CODES=off` in `deploy/server/.env`. Unknown devices then get nothing from the server.

From then on the screen follows that customer. Publishing on the kiosk itself is refused, so the two can't disagree. To make it independent again, remove the screen in Studio, remove the setting, and restart the service.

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

**The updates that add administrators, the Customers page, and plans change the database.** [Back up](#back-up-and-restore) first. Logins, sessions, screens and files are kept. If you have no administrator yet, everyone becomes a customer, so add one afterwards with a name that isn't in use yet: `add-admin NAME`.

To go back to the version before it, restore the backup and then start the older version. If you have no backup, the service left a copy of only the database, made just before it changed it, next to `central.db` in the data volume: `central-before-v5.db` for plans and limits, `central-before-v4.db` for the Customers page, `central-before-v3.db` for administrators. Use the one from the update you want to undo:

```bash
docker compose stop
docker run --rm -v billboard-central_data:/data node:24-slim sh -c 'cd /data && test -f central-before-v5.db && rm -f central.db-wal central.db-shm && cp -p central-before-v5.db central.db'
```

Under d.rymcg.tech, use `make stop` and the volume `billboard_data`. Then start the older version. Logins, screens and changes to customers since then are lost. Never start the older version on the changed database: nobody could sign in. Delete the copy once you are happy, as it holds password hashes.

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
- Each screen has its own key, which can only fetch what its customer has published. Nobody's password is on a screen.
- Customers can't see each other's slides, files or screens.
- One network can have 50 screens waiting for a code, and unknown devices may check in 120 times a minute. A whole IPv6 /64 network counts as one. Only two passwords are checked at a time. Linked screens are not affected by these limits.
- A customer can send four things at once, and other websites can't show Billboard inside their own page.
- **Keep the reverse proxy's access log private.** Slides load their files from addresses under `/view/`, which work without signing in until that session ends. The log shows them.
- Guessing is limited per visitor, not per login, so that nobody can lock someone else out. Long passwords are what protects against guessing from many addresses.
- These limits stop small floods, not large ones. Add rate limits in the reverse proxy, or a service in front of it. **The proxy must set `X-Forwarded-For`,** or all visitors share one limit.
- Customers have no storage limit until you set one. The server always keeps 2 GB of the disk free. When storing something could take more than that leaves, it refuses new files and publishing, from everyone. Importing needs another 1 GB, as a presentation can unpack to that much. Drafts, sign-ins and screens carry on. The log then says "Refused to store files".
