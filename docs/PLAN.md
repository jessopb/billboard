# Plan

Milestones match `BILLBOARD_SPEC.md`, which holds the full acceptance criteria. Steps are detailed for the near milestones only; later ones get broken down when reached.

**Next: step 1.2**

## M1. Scaffold and editor

- [x] **1.1 Editing experience.** Workspace, project schema, a deliberately minimal API (one JSON file), and Studio with a fixed 1920×1080 slide.
  - Verified in Chromium: scales to fit the window; text, image and shape drag, resize and layer independently; snapping, undo, nudging and text editing work; saved edits survive a reload; no requests to outside servers.
  - Verified: exported HTML, opened as a plain page with JavaScript off, matches the editor with zero differing pixels.
  - Verified: a fresh copy starts with `npm ci && npm run dev`.
  - Not yet checked: other browsers, and hot reload while editing.
- [ ] **1.2 Images and editing gaps.** Upload images to local storage and choose them in Studio. Add a real slide background, multi-selection drag, and visible snap lines.
- [ ] **1.3 Reset and docs.** `npm run reset` for development data only, `.env.example`, `README.md`, lint, and a browser smoke test.

## M2. Slides and player

- [ ] **2.1 Renderer.** `packages/renderer`: sandboxed iframe, proportional scaling, letterboxing.
- [ ] **2.2 Player.** Loops a fixture bundle. An automated check confirms GrapesJS is not in its build.
- [ ] **2.3 Slide management.** Add, delete, reorder and set durations.
- [ ] **2.4 Preview.** Studio preview uses the shared renderer; a screenshot test compares it with the Player.

## M3. Publishing and persistence

- [ ] **3.1 Storage.** SQLite metadata, multiple projects, drafts separate from revisions.
- [ ] **3.2 Publish.** Generate slide HTML/CSS, bundle assets, write the manifest with checksums, and reject external references.
- [ ] **3.3 Activate.** Switch the active revision atomically and keep the previous one; the Player changes over at a slide boundary.
- [ ] **3.4 Export and import.** ZIP round trip, with tests for path traversal, bad checksums, oversized archives and unknown schema versions.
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
