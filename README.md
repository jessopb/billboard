# Billboard

Local-first digital signage: design slides in a browser and loop them fullscreen on a store TV, with no internet needed. See `BILLBOARD_SPEC.md` for the brief and `docs/PLAN.md` for progress.

You can design slides, upload images and background videos, publish, and watch the result loop in the Player. Presentations can be exported and imported as ZIP files. To put it on a store TV, see `docs/NUC.md`. To manage screens from one server with logins, see `docs/CENTRAL.md`.

## Install on a store TV

If your central server offers the kiosk installer, sign in to Studio and open **Screens → Add a screen → Set up a new kiosk computer**. Run the displayed command on your Ubuntu kiosk and reboot it. Then enter the code shown on the TV under **Screens** in Studio.

To install Ubuntu and the kiosk in one go, without typing anything, [make an installer stick](docs/NUC.md#install-ubuntu-and-the-kiosk-without-anyone-typing-experimental) (experimental).

See the [kiosk installation guide](docs/NUC.md) for prerequisites, security details, and manual installation.

## Run locally for development

Needs Node 24 or newer.

```bash
npm install
npm run dev
```

- Studio: http://localhost:3000
- Player: http://localhost:3000/player/ (or port 3001 directly)

Press **Publish** in Studio and the Player picks up the change within a few seconds. Saving alone never changes what is playing.

**Export published** downloads the published version, so publish first if you have newer edits. **Import** replaces the slides in Studio; the previous ones are kept in `backups/` inside the data folder. **File > Published versions** puts an earlier version back on screen. The local API runs on port 3002. The first launch creates a sample project in `data/dev/`, which Git ignores.

## Commands

| Command | Does |
| --- | --- |
| `npm run dev` | Runs Studio, the Player and the local API with live reload |
| `npm run dev:studio`, `npm run dev:player`, `npm run dev:api` | Runs one of them |
| `npm run typecheck` | Checks types |
| `npm run lint` | Looks for likely mistakes |
| `npm test` | Runs the unit and API tests |
| `npx playwright install chromium` | One-time browser download for the next command |
| `npm run test:e2e` | Builds the production version and tests it in a real browser; uses its own ports and data |
| `npm run test:vm` | [Run the signed kiosk installer in a disposable Ubuntu VM](docs/VM.md) on Linux with KVM |
| `npm run test:vm:autoinstall` | The same, starting with [installing Ubuntu unattended](docs/VM.md#test-the-unattended-ubuntu-installer) |
| `npm run build` | Builds the production version into `dist/` |
| `BILLBOARD_DATA_DIR=data/local npm start` | Runs `dist/`: Studio, Player and API together on http://localhost:3000 |
| `npm run reset` | Deletes the development project in `data/dev`, after asking, so the next start begins with the sample. `npm run reset -- dev-kiosk` and `-- sync` do the same for the test kiosk and `dev:sync` |
| `npm run package` | Packs a release for a store NUC into `release/`. A central server can also [offer it for download](docs/CENTRAL.md#offer-the-kiosk-software) |

## Settings

All optional. Copy `.env.example` to `.env`, edit it, and restart `npm run dev`. To open `npm run dev` from other devices, set `BILLBOARD_DEV_HOST=0.0.0.0` there. There is no login, so anyone on that network can then edit and publish.

The Studio you run on your own computer or a kiosk has no login, so keep it on that machine. If you put it behind a reverse proxy, restrict who can reach it there. Only the [central server](docs/CENTRAL.md) has logins.

## Central server

Optional: people sign in on one server and publish to their own kiosks. `npm run dev:sync` tries it out on this computer, and `BILLBOARD_SERVER=https://billboard.example.com npm run dev` makes the development Player a kiosk of a real server. See [docs/CENTRAL.md](docs/CENTRAL.md).
