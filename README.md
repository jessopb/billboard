# Billboard

Local-first digital signage: design slides in a browser and loop them fullscreen on a store TV, with no internet needed. See `BILLBOARD_SPEC.md` for the brief and `docs/PLAN.md` for progress.

You can design slides, upload images, publish, and watch the result loop in the Player. Presentations can be exported and imported as ZIP files. Device setup and remote management don't exist yet.

## Run it

Needs Node 24 or newer.

```bash
npm install
npm run dev
```

- Studio: http://localhost:3000
- Player: http://localhost:3000/player/ (or port 3001 directly)

Press **Publish** in Studio and the Player picks up the change within a few seconds. Saving alone never changes what is playing.

**Export published** downloads the published version, so publish first if you have newer edits. **Import** replaces the slides in Studio; the previous ones are kept in `backups/` inside the data folder. The local API runs on port 3002. The first launch creates a sample project in `data/dev/`, which Git ignores.

## Commands

| Command | Does |
| --- | --- |
| `npm run dev` | Runs Studio, the Player and the local API with live reload |
| `npm run dev:studio`, `npm run dev:player`, `npm run dev:api` | Runs one of them |
| `npm run typecheck` | Checks types |
| `npm test` | Runs the unit and API tests |
| `npx playwright install chromium` | One-time browser download for the next command |
| `npm run test:e2e` | Builds both apps and tests them in a real browser; uses its own ports and data |
| `npm run build` | Builds both apps into their `dist/` folders |

## Settings

All optional. Copy `.env.example` to `.env`, edit it, and restart `npm run dev`.

Studio has no login yet. If you put it behind a reverse proxy, restrict who can reach it there.
