# Decisions

Status: **proposed** (not yet used in code), **accepted**, or **superseded**.

## Architecture

| # | Decision | Why | Status |
| --- | --- | --- | --- |
| 1 | npm workspaces, TypeScript, Node 24 | Workspaces come from the brief; Node 24 is installed on the dev machine | accepted |
| 2 | Fastify for the API, one codebase with `local` and `central` configurations | Small, typed, and has plugins for static files and uploads | accepted |
| 3 | Zod schemas in `packages/schema`, with types inferred from them | One definition serves both validation and types | accepted |
| 4 | SQLite (`better-sqlite3`) for metadata; assets and revisions as files on disk | Bundles can be inspected, copied and swapped atomically | proposed |
| 5 | One GrapesJS **page per slide**, in one project | Slides share assets and styles, and the whole project saves as one JSON document | accepted |
| 6 | Slide order, duration and transitions live in our model, keyed by slide ID, not inside GrapesJS data | The Player and manifest can use them without understanding GrapesJS | accepted |
| 7 | Slides are fixed-size canvases (default 1920×1080) with absolutely positioned elements, scaled as a whole by the renderer | Signage needs free placement and identical output at any screen size; GrapesJS defaults to flowing web-page layout | accepted |
| 8 | Each slide renders in an iframe with `sandbox` set and neither `allow-scripts` nor `allow-same-origin` | Isolates slide content from the management UI and API | accepted |
| 9 | A revision has an opaque unique ID; the central service may add a display number | IDs decide whether to update, and remain unique when bundles move between machines | accepted |
| 10 | Only `apps/studio/src/editor/` may use GrapesJS; the schema stores its data as an opaque document tagged with the engine name | The editor can change without changing the presentation format | accepted |
| 11 | The editor canvas and the exported slide share one base stylesheet, in `packages/renderer` | This is what keeps the two identical | accepted |
| 12 | Browser tests run against the built Studio | Vite allows one dev server per project, so tests would otherwise clash with `npm run dev` | accepted |
| 13 | The Player loads all slides of a revision up front and only toggles which is visible | Playback needs no further requests, so a service restart can't blank the screen. Very large presentations will use more memory | accepted |
| 14 | Studio also serves the Player at `/player/` | One address is enough behind a reverse proxy, as it will be on the NUC | accepted |
| 15 | Publish also activates, for now | Quickest way to see a change on screen. CLAUDE.md treats them as separate steps, which 3.3 will restore | accepted |
| 16 | Import opens a bundle as the editable draft; the operator then publishes it | Only one project exists so far, and an import should never change the screen by surprise. The bundle's ready-made slide pages are checked but not used; pull and managed modes will install them directly | accepted |
| 17 | Studio has a strict Content Security Policy, in development too | The editor canvas shares Studio's origin, so scripts hidden in imported slides must be blocked there. It also blocks outside servers | accepted |
| 18 | `packages/editor-document` checks the editor's saved data against a list of what our editor produces, at publish and import | The server can't treat the data as plain text: that broke on ordinary words and let unusable drafts in. Saving a draft stays lenient, so work is never lost | accepted |
| 19 | Imports go to a temporary file and are read one image at a time (`yauzl`, `yazl`) | Keeps memory low and the API responsive on a small NUC | accepted |
| 20 | Every image is fully decoded with `sharp` before it is stored; the limit is 60 megapixels | Catches damaged files before they reach a screen. `sharp` is a native module, so the NUC build must include the right version | accepted |
| 21 | The Player's own port only reaches playback files | Limits what an exposed Player address can do | accepted |

### Consequences to watch

- **#7:** Works well, after fixing three GrapesJS 0.23 behaviours in the editor folder: the first click after a drag was ignored, snapping missed its guide unless zoom was 100%, and the slide size animated on load. The first two fixes rely on GrapesJS internals, so rerun `npm run test:e2e` after upgrading it.
- **#7:** GrapesJS drags only one element at a time in this mode, so multi-selection is off for now.
- **Offline:** GrapesJS by default sends telemetry and loads an icon font from a CDN. Both are switched off.
- **No login:** Studio's address can edit and publish. Add authentication at the API before any network exposure beyond a trusted proxy.
- **Fonts:** Slides use the system's Arial or Liberation Sans, so text could wrap differently on a NUC with other fonts. Fonts must be bundled before installing on a NUC.
- **#8:** A sandboxed iframe has an opaque origin. Images load normally (verified); bundled fonts will need CORS headers from the local service.

## Open questions

None of these block milestones 1–3.

| Question | Working assumption | Needed by |
| --- | --- | --- |
| Local admin access | On the device only; authenticated LAN access later | M4 |
| NUC OS version and display resolution | Current Ubuntu LTS, 1920×1080 landscape | M4 |
| Central auth provider, user or organization ownership | Undecided | M5 |
| Can a managed device be overridden locally? | Yes, explicitly and visibly | M6 |
| VPS domain and retention policy | Undecided | M7 |
| Audio, video, scheduled playlists | Not in the MVP | After the MVP |

## Deviations from the brief

None.
