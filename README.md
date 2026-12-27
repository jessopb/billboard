# Billboard

Local-first digital signage: design slides in a browser and loop them fullscreen on a store TV, with no internet needed. See `BILLBOARD_SPEC.md` for the brief and `docs/PLAN.md` for progress.

So far there is a single-slide editor with preview and save. The Player, publishing and device setup don't exist yet.

## Run it

Needs Node 24 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000. The local API runs on port 3002. The first launch creates a sample project in `data/dev/`, which Git ignores.

## Commands

| Command | Does |
| --- | --- |
| `npm run dev` | Runs Studio and the local API with live reload |
| `npm run dev:studio`, `npm run dev:api` | Runs one of them |
| `npm run typecheck` | Checks types |
| `npm test` | Runs the unit and API tests |
| `npx playwright install chromium` | One-time browser download for the next command |
| `npm run test:e2e` | Builds Studio and tests it in a real browser; uses its own ports and data |
| `npm run build` | Builds Studio into `apps/studio/dist/` |

## Settings

All optional. Copy `.env.example` to `.env`, edit it, and restart `npm run dev`.

Studio has no login yet. If you put it behind a reverse proxy, restrict who can reach it there.
