# Plan

Milestones match `BILLBOARD_SPEC.md`, which holds the full acceptance criteria. Steps are detailed for the near milestones only; later ones get broken down when reached.

The owner asked for the full path early, so 1.2 and the core of M2 and M3 were built ahead of the finishing work.

**Next: install on the real NUC** with `docs/NUC.md`, and go through the M4 checklist there. 1.4 can fit in wherever it helps.

## M1. Scaffold and editor

- [x] **1.1 Editing experience.** Workspace, project schema, a deliberately minimal API (one JSON file), and Studio with a fixed 1920×1080 slide.
  - Verified in Chromium: scales to fit the window; text, image and shape drag, resize and layer independently; snapping, undo, nudging and text editing work; saved edits survive a reload; no requests to outside servers.
  - Verified: exported HTML, opened as a plain page with JavaScript off, matches the editor with zero differing pixels.
  - Verified: a fresh copy starts with `npm ci && npm run dev`.
  - Not yet checked: other browsers, and hot reload while editing.
- [x] **1.2 Image upload.** PNG, JPEG, GIF and WebP up to 25 MB, recognised by content and stored once each.
- [x] **1.2b Background video.** One per slide, muted and looping, behind everything. Tested through to offline playback with WebM.
- [x] **1.2c Studio layout.** Everything to add is in the top bar, slide thumbnails on the left, settings on the right. Works in narrow windows.
- [x] **1.2d Live editing.** Changes show while typing and undo as one step. Layers can be dragged. Each slide can have a background colour or picture. Background and timing changes are not covered by Undo.
- [x] **1.2e Copying.** Duplicate a slide or an element, copy and paste elements between slides, and drag slides into order.
- [x] **1.2f Slide templates.** Requested by the owner. "Add slide" opens a gallery: blank, six built in, and the owner's own, saved from any slide. Images can be replaced in place. Own templates are kept in `templates/` in the data folder. They are not part of an export, and any future clean-up of unused images must keep the ones they use.
- [x] **1.2g Brand colours.** Requested by the owner. The built-in templates come in the presentation's own colours and heading font, or in one of six ready-made sets. Later, perhaps: a logo, and recolouring existing slides.
- [x] **1.3 Reset and docs.** `npm run reset` for development data only, `.env.example`, `README.md`, `npm run lint`, and browser tests. Reset was tested in throwaway copies of the folders, including its question.
- [ ] **1.4 Editing gaps.** A real slide background, multi-selection drag, visible snap lines, renaming slides, and reusing uploaded images.

## M2. Slides and player

- [x] **2.1 Renderer.** Slides in locked-down iframes, scaled in proportion and letterboxed.
- [x] **2.2 Player.** Loops the active revision. It loads every slide first, so playback continues with the network off (tested).
- [x] **2.3 Slide management.** Add, delete, reorder and set durations. Undo covers only the open slide.
- [ ] **2.4 Preview.** Studio plays all slides as they are now, with their timing. Still to do: a screenshot comparison with the Player.

## M3. Publishing and persistence

- [ ] **3.1 Storage.** SQLite metadata, multiple projects, drafts separate from revisions.
- [x] **3.2 Publish.** Self-contained, immutable revisions with a manifest and checksums; external references are rejected. Revisions carry the fonts they use.
- [x] **3.3 Activate.** Publishing activates a revision atomically, and the Player changes over between slides. **File > Published versions** puts an earlier one back on screen after checking its files, or deletes old ones. Nothing is deleted automatically, and the draft is never touched.
- [x] **3.4 Export and import.** Exports the published revision as a ZIP. Import checks everything before writing, backs up the current draft, and never changes what is playing. Tested against path traversal, bad checksums, fake images, forged sizes and unknown versions.
- [ ] **3.5 Offline check.** Edit, publish and play with external networking disabled.

**The workstation half of the MVP is complete here.**

## M4. NUC installation

- [x] **4.1 Production build.** Studio, Player and API on one port. The browser tests run against it.
- [x] **4.2 Release and installer.** Service, kiosk, update, rollback and uninstall scripts. Guide in `docs/NUC.md`.
  - Verified in an Ubuntu 26.04 container with systemd: install, restart after `kill -9` (about 3 seconds), update, automatic return from a broken update, manual rollback, and Chrome in `cage` showing a published slide on a virtual screen.
- [ ] **4.3 On the real device.** Not verified yet, because it needs real hardware:
  - [ ] The Player appears on the TV after a restart, without anyone signing in.
  - [ ] It comes back after Chrome is killed, and after a power cut.
  - [ ] It keeps playing, and starts again, with the network cable unplugged.
  - [ ] The picture fills the TV at its real resolution, and the screen never goes to sleep.
  - [ ] An H.264 background video plays smoothly, also with several slides.
  - [ ] Publishing through SSH changes the screen.
  - [ ] `--replace-desktop` works, if the NUC has Ubuntu Desktop.
- [ ] **4.4 Installer polish for unattended kiosks.** Session sleep inhibitor, hidden pointer, bounded Player watchdog, `diagnose.sh`, operator docs and unit ownership checks for the new units. The code and simulated tests are done; the physical checks remain in the checklist in `docs/NUC.md`.

**The MVP is complete here.**

## M5. Central API

Guide in `docs/CENTRAL.md`. Tested on one computer; not yet deployed anywhere.

- [x] **5.1 Accounts.** Username and password, added by the server's owner. Every account has its own folder; tests check that accounts can't reach each other.
- [x] **5.2 Studio on the server.** The same Studio, with a login. Unsaved work survives a session running out.
- [x] **5.3 Local try-out.** `npm run dev:sync`. The development Player can also follow a real server, with `BILLBOARD_SERVER`; tested against a server on the same computer only.
- [ ] **5.4 Several presentations per account**, with 3.1. Storage limits are in 8.3.
- [ ] **5.5 Pull mode.** Fetch a published presentation by hand, without following the account.

## M6. Managed devices

- [x] **6.1 Pairing.** The screen shows a code to enter in Studio, or is prepared with a one-time setup key. Its key can be revoked.
- [x] **6.2 Following the account.** Checks in every 10 seconds, backing off when the server is away. Downloads, checks everything, then switches; keeps the last three versions.
- [x] **6.3 Status in Studio.** Online or last seen, what the Player confirms it is showing, and errors. A damaged copy is replaced by itself.
- [ ] **6.4 Different presentations on different screens.** Needs 5.4.
- [ ] **6.5 On a real server and a real NUC.**

## M7. Production packaging

- [x] **7.1 Container for the central service**, with install, update, backup and restore steps in `docs/CENTRAL.md`. Verified on this computer, including restoring a backup.
- [x] **7.1b Kiosk software from the server.** The server's build packs and signs it, and **Screens > Add a screen > Set up a new kiosk computer** shows one command that installs it. Guide in `docs/NUC.md`.
  - Not yet checked: a real NUC with a TV, and a real HTTPS address.
- [ ] **7.2 First real deployment**, behind HTTPS. Needs the owner's go-ahead and a domain.
- [ ] **7.3 The whole path on real hardware:** edit, publish, download, play offline.

## M8. Selling it as a service

Customers pay by invoice, outside Billboard. No public sign-up or card payments yet.

- [x] **8.1 Administrators and customers.** Installing creates an administrator, who has no slides and can't open a customer's. Existing accounts become customers and keep everything. New files are refused when the disk is almost full.
- [x] **8.2 Customers page.** Add, suspend, reinstate and cancel customers, reset passwords, and see their screens and storage. Suspended screens keep playing. People change their own password.
- [x] **8.3 Plans and limits.** Screens and storage per customer, renewal dates as reminders, and a way for customers to free up space. The administrator sets the numbers per customer; the owner still has to decide them.
- [ ] **8.4 Permanent deletion.** After agreeing how long to keep data.
- [x] **8.5 Public front page.** The server opens on a page about Billboard, with sign-in at `/login` and everything else at `/manage`. Needs a contact address from the owner before it goes live.

## Main risks

1. **Editor fit.** GrapesJS is built for web pages, not slides. 1.1 showed it fits, with three small workarounds (see decision 7).
2. **Preview and Player drift.** Handled by the shared renderer and screenshot comparison in M2.
3. **Unsafe or partial bundles.** Handled by validation and atomic activation in M3, before any network sync exists.
