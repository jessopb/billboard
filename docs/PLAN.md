# Plan

Milestones match `BILLBOARD_SPEC.md`, which holds the full acceptance criteria. Steps are detailed for the near milestones only; later ones get broken down when reached.

The owner asked for the full path early, so 1.2 and the core of M2 and M3 were built ahead of the finishing work.

**Next: M4 on a real NUC.** Before that, two leftovers it depends on: bundled fonts (3.2) and a production build of the local service. 1.4 can fit in wherever it helps.

## M1. Scaffold and editor

- [x] **1.1 Editing experience.** Workspace, project schema, a deliberately minimal API (one JSON file), and Studio with a fixed 1920×1080 slide.
  - Verified in Chromium: scales to fit the window; text, image and shape drag, resize and layer independently; snapping, undo, nudging and text editing work; saved edits survive a reload; no requests to outside servers.
  - Verified: exported HTML, opened as a plain page with JavaScript off, matches the editor with zero differing pixels.
  - Verified: a fresh copy starts with `npm ci && npm run dev`.
  - Not yet checked: other browsers, and hot reload while editing.
- [x] **1.2 Image upload.** PNG, JPEG, GIF and WebP up to 25 MB, recognised by content and stored once each.
- [ ] **1.3 Reset and docs.** `npm run reset` for development data only, `.env.example`, `README.md`, lint, and a browser smoke test. README, `.env.example` and browser tests are done; reset and lint are not.
- [ ] **1.4 Editing gaps.** A real slide background, multi-selection drag, visible snap lines, renaming slides, and reusing uploaded images.

## M2. Slides and player

- [x] **2.1 Renderer.** Slides in locked-down iframes, scaled in proportion and letterboxed.
- [x] **2.2 Player.** Loops the active revision. It loads every slide first, so playback continues with the network off (tested).
- [x] **2.3 Slide management.** Add, delete, reorder and set durations. Undo covers only the open slide.
- [ ] **2.4 Preview.** Studio previews the open slide only. Add a full preview with timing, and a screenshot comparison with the Player.

## M3. Publishing and persistence

- [ ] **3.1 Storage.** SQLite metadata, multiple projects, drafts separate from revisions.
- [x] **3.2 Publish.** Self-contained, immutable revisions with a manifest and checksums; external references are rejected. Bundled fonts are still to do.
- [ ] **3.3 Activate.** Publishing activates a revision atomically, and the Player changes over between slides. Still to do: choose or roll back to an earlier revision, and clean up old ones. Original scope: switch the active revision atomically and keep the previous one; the Player changes over at a slide boundary.
- [x] **3.4 Export and import.** Exports the published revision as a ZIP. Import checks everything before writing, backs up the current draft, and never changes what is playing. Tested against path traversal, bad checksums, fake images, forged sizes and unknown versions.
- [ ] **3.5 Offline check.** Edit, publish and play with external networking disabled.

**The workstation half of the MVP is complete here.**

## M4. NUC installation

Production build, systemd service, Chromium kiosk, fallback screen, crash and reboot recovery. Needs a test device and the owner's approval.

**The MVP is complete here.**

## M5. Central API

Authentication, per-user authorization, library, numbered revisions, `dev:sync` simulation, pull mode.

## M6. Managed devices

Pairing, revocable credentials, assignment, polling with backoff, verified download, rollback, status reporting.

## M7. Production packaging

Docker deployment, backup and restore, NUC update and rollback docs, full end-to-end test.

## Main risks

1. **Editor fit.** GrapesJS is built for web pages, not slides. 1.1 showed it fits, with three small workarounds (see decision 7).
2. **Preview and Player drift.** Handled by the shared renderer and screenshot comparison in M2.
3. **Unsafe or partial bundles.** Handled by validation and atomic activation in M3, before any network sync exists.
