# Billboard

Local-first digital signage: design slides in a browser (GrapesJS), publish them, loop them fullscreen on a store NUC. It must work with no internet and no central server.

- `BILLBOARD_SPEC.md`: the owner's brief and source of truth. Don't edit it; record deviations in `docs/DECISIONS.md`.
- `docs/PLAN.md`: milestones, broken into steps, with status. Work on the first incomplete step.
- `docs/DECISIONS.md`: architectural decisions, deviations and open questions.

## Status

The whole path works in development: edit, upload images, publish, loop in the Player. `docs/PLAN.md` has the details. `README.md` lists the commands; run `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:e2e` before calling a step finished.

## Rules

- **Offline first.** Studio, Player and the local API never need an external host at runtime: no CDNs, remote fonts or telemetry. This includes GrapesJS defaults, which can pull in remote assets.
- **Player stays small.** `apps/player` and `packages/renderer` must never import GrapesJS or Studio code.
- **One renderer.** Studio preview and Player both render through `packages/renderer`. Fix visual differences there, not in either app.
- **GrapesJS stays in `apps/studio/src/editor/`.** Everything else uses the `SlideEditor` interface there. Only `packages/editor-document` may read the saved document's layout, to check it and to find or rename images; it never imports GrapesJS. A unit test enforces this.
- **New element types or text formatting must also be allowed in `packages/editor-document`**, or publishing and importing will refuse them.
- **Published revisions are immutable.** Saving a draft never changes what is playing. Publishing creates a new revision; activating one is a separate step.
- **Slides use only the fonts in `packages/fonts`.** Publishing copies the ones in use into the revision.
- **The local service (`server.ts`) listens on this machine only**, as it has no login. Don't add an option to change that. The central service (`central.ts`) has logins and may listen more widely. Its public front page is in `site/`: no scripts, nothing from other servers, and only claims that are true.
- **Customers stay apart.** A customer owns slides and screens; a user signs in. An administrator is a user without a customer: never give one a route to slides or files, and never make anyone an administrator by upgrading or installing over existing data. Status and `mustChange` are checked on every request by `signedIn`. Admin routes (`adminRoutes.ts`) return sizes and states, never slide content or keys. A route that stores files must be in `STORES_FILES` (`centralApp.ts`), which enforces the customer's storage limit. Presentation routes only use `request.dataDir`, which the login check sets. Never build a path from anything else in a request. A screen's key is not a login, and a screen never holds a password.
- **A screen never stops playing** because of the server: download, check everything, then switch.
- **Slide HTML is untrusted.** Render it only in a sandboxed iframe with a restrictive CSP and no scripts. Validate every bundle import (schema, paths, checksums, size limits). Keep Studio's Content Security Policy strict: it is what stops scripts hidden in imported editor data.
- **Shared types live in `packages/schema`.** Validate at each boundary: API input, bundle import, reading from disk.
- **Standalone never depends on central.** Auth and accounts must not leak into local mode.
- No new framework or infrastructure without a concrete need. Next.js, Electron, queues and microservices are ruled out for the MVP.

## Working agreement

- Keep the app runnable between steps.
- Tick a PLAN item only after running it. Say what was verified and what was assumed.
- Ask before deploying, provisioning cloud resources, changing DNS or touching a real store device.
- Never commit secrets, `.env` or local data (`data/`).
