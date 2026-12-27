# Billboard — Project Brief

## Purpose

Build a local-first digital signage system for a retail store. A small Ubuntu NUC connected to a TV displays a continuously looping slideshow. Presentations are designed in a browser-based GrapesJS editor.

The device must work without an internet connection or a central server. Optionally, an operator can sign into a centrally hosted service to access presentations, publish revisions, or manage the screens remotely.

The first objective is a functional standalone product, not a cloud platform.

## Instructions for the coding agent

1. Inspect the existing directory and any repository instructions before changing anything.
2. Use this brief to create an implementation plan, broken into small, testable milestones. Identify architectural decisions that materially affect the rest of the project.
3. Begin with the first incomplete milestone. Keep the application runnable between milestones.
4. Use simple implementations and established dependencies. Do not introduce a framework or infrastructure component without a concrete need.
5. Maintain a README with exact setup, development, test and deployment commands. Provide an example environment configuration; never commit secrets.
6. Before marking a milestone complete, run its tests and verify its acceptance criteria. Distinguish actual verification from assumptions.
7. Do not deploy publicly, provision cloud infrastructure, change DNS, or modify a real store device without explicit approval.
8. Record material deviations from this brief and unresolved decisions. Preserve existing user work.

## Architecture

Use a TypeScript monorepo with npm workspaces. Suggested initial structure:

```text
billboard/
├── apps/
│   ├── studio/         # React + Vite + GrapesJS
│   ├── player/         # Lightweight Vite + TypeScript runtime
│   └── api/            # Node.js HTTP service, local/central configurations
├── packages/
│   ├── schema/         # Shared validated data types and bundle format
│   ├── renderer/       # Shared playback/preview behavior
│   └── api-client/     # Typed API interfaces
├── fixtures/           # Sample presentations and bundled assets
├── tests/              # Integration and end-to-end tests
├── deploy/             # Production packaging and deployment docs
├── package.json
├── .env.example
└── README.md
```

Treat the directory layout and technologies as defaults, not reasons to rewrite an existing viable implementation. Use SQLite and filesystem asset storage initially. Avoid Next.js, Electron, distributed queues, microservices and mandatory cloud authentication for the MVP.

### Responsibilities

- **Studio:** Edit slides, manage assets, preview slides, set order and duration, save drafts, publish and export presentations.
- **Player:** Render a published presentation, advance slides on schedule, and loop indefinitely. No editing logic or GrapesJS dependency in playback.
- **Local service:** Store editable projects and published bundles on disk, serve Studio/Player, manage the active presentation, and optionally sync with the central API.
- **Central service:** Manage authenticated users, presentation library, published revisions, devices and assignments.
- **Shared packages:** Define the presentation contract and prevent Studio preview and Player playback from drifting apart.

Prefer one API implementation with explicit local and central configurations where practical. Do not force central-only authentication or account features into standalone operation.

## Local development

A fresh clone should support:

```bash
npm install
npm run dev
```

The root dev command should start all required local processes, print their URLs, support hot reload, and shut down cleanly.

Suggested ports (configurable):

| URL | Role |
| --- | --- |
| http://localhost:3000 | Studio |
| http://localhost:3001 | Player preview |
| http://localhost:3002 | Local API |

Support the following workflows:

- Run Studio and Player independently for focused development.
- Supply a working sample presentation, including local assets, on first launch.
- Use a fixture-backed mock API or a seeded disposable API instance to develop UI without a remote server or account.
- Provide a separate development configuration that simulates a central server and a device syncing with it on the same workstation.
- Keep local development data out of Git; allow an intentional reset/reseed without touching production data.
- Use Vite dev proxying or equivalent to avoid unnecessary CORS complexity.

Suggested root scripts: `dev`, `dev:studio`, `dev:player`, `dev:api`, `dev:sync`, `build`, `test`, `test:e2e`, `lint`, `typecheck`. Add them as their capabilities are implemented; document exact commands.

## Presentation model

A presentation consists of:

- Stable presentation ID, title, canvas width and height (default 1920×1080).
- Ordered slides with stable IDs, durations and optional transition settings.
- GrapesJS project data sufficient to reopen and edit the presentation.
- A local asset library; images used in slides must have portable references.
- Draft state and separately published, immutable revisions.

A published revision should be self-contained and portable, with a versioned manifest. Conceptual ZIP/directory format:

```text
presentation.zip
├── manifest.json
├── project.json
├── slides/
│   ├── 001.html
│   ├── 002.html
│   └── 003.html
└── assets/
    ├── logo.png
    └── product.jpg
```

The manifest must identify schema version, presentation ID, revision ID, canvas dimensions, ordered slide paths, positive durations, and asset paths/checksums. Store/export the editable GrapesJS project data separately from the playback HTML/CSS.

The player must not require remote fonts, CDNs, live image URLs or GrapesJS to render. Bundle required assets and rewrite references to local paths at publish time. Reject or clearly flag unbundled external dependencies. A presentation should look the same in Studio preview and Player, scale proportionally to the display, and letterbox rather than distort when aspect ratios differ.

Start with text, images, shapes, backgrounds and basic typography. Keep animations, video, advanced scheduling, data feeds and custom scripting outside the initial MVP.

## Standalone device operation

A store NUC runs a small local service and Chromium in full-screen kiosk mode.

- The local service listens on loopback by default and serves independently built Studio and Player routes.
- Start local service and player automatically after reboot; restart on unexpected failure. Document the graphical session requirement for the kiosk process.
- Persist projects, assets, device settings and published bundles across restarts and upgrades.
- The local player starts immediately from the active cached revision, without login, internet access or a central API request.
- Local administration allows selecting/importing a bundle, editing a local presentation, publishing it and selecting it for display.
- Use a distinct management view from the fullscreen player. If LAN administration is enabled, require authentication and document the binding/firewall/TLS implications.
- Provide a useful fallback screen when no presentation has been installed.
- Keep kiosk configuration and power/display behavior configurable. Do not globally disable system security to make kiosking easier.

The true offline requirement is **no external server**, not the absence of a local HTTP process.

## Optional central service and synchronization

The centrally hosted Studio/API should eventually be deployable to a small VPS using Docker and the operator's d.rymcg.tech stack.

Support three explicit device modes:

1. **Standalone:** Local projects and imported bundles; no cloud account required.
2. **Pull:** An authorized operator connects to the central service and downloads a chosen published presentation, then activates it locally.
3. **Managed:** A device is paired to a central account and assigned a presentation. It periodically checks for a newer published revision.

Separate human authentication from device authentication. Pairing should issue a revocable, scoped device credential, stored securely on disk. Avoid storing the operator's human login password on the display device. The device initiates outbound HTTPS requests; it need not expose inbound management ports to the internet.

Central publishing should not inadvertently replace a running presentation when an operator merely saves a draft. Assignments identify a presentation and its published revision/channel. Version IDs, rather than timestamps alone, determine whether an update is needed.

### Download and activation

1. Check for the assigned revision periodically and on demand; back off on failure.
2. Download into a temporary directory.
3. Validate the manifest, file paths, schema and checksums. Reject invalid archives and traversal paths.
4. Only activate a complete valid bundle by atomically changing the active revision reference.
5. Switch presentations at a slide boundary when practical.
6. Retain the previous known-good revision for rollback.
7. Report sync status, active revision and last successful sync when connected.

Network errors, expired device credentials, incomplete downloads and central outages must not interrupt playback of a valid cached revision. Local override should remain explicit: managed mode follows central assignments, while standalone/pull mode does not silently switch to centrally assigned content.

For the MVP, avoid bidirectional project merge/conflict resolution. A device may import an editable copy of a central project as a new local draft; do not silently overwrite a central original. Add an explicit upload/publish flow only after the basic remote workflow works.

## Security and deployment

- Validate API inputs and bundle imports; impose reasonable upload and extraction limits.
- Do not run arbitrary user-supplied slide scripts. Isolate rendered HTML from management/authentication contexts (for example, a restricted iframe and content security policy).
- Authorize access to each user's presentations and devices on the server, not just in the UI.
- Keep tokens, passwords and device secrets outside the repository; avoid logging them.
- Back up the central database and asset storage together.
- Build immutable production artifacts; do not run Vite's development server at the store.
- Provide Docker-based central deployment with persistent volumes, documented ports, environment settings, health checks and a reverse-proxy-compatible configuration.
- Provide a reproducible NUC installation procedure, service definitions, kiosk setup, upgrade procedure and rollback instructions.
- The offline store installation must continue functioning when the VPS is down.

## Milestones and acceptance criteria

### 1. Development scaffold and editor
- [ ] Fresh install and root `npm run dev` succeed.
- [ ] Studio opens in a browser with a working GrapesJS canvas.
- [ ] Add/edit text and images, and save/reopen an editable single-slide project.
- [ ] Hot reload works and a sample project is available.

### 2. Multi-slide presentation and player
- [ ] Add, delete and reorder slides; set durations.
- [ ] Preview and player use matching slide rendering and aspect ratio.
- [ ] Player loops a bundled fixture with no server-side slide rendering.
- [ ] Player does not load the GrapesJS editor runtime.

### 3. Portable publishing and local persistence
- [ ] Draft changes do not modify the published presentation until explicitly published.
- [ ] Export/import a portable bundle, including all assets and editable project data.
- [ ] Published revision validation prevents malformed or unsafe imports.
- [ ] Local API can save, retrieve and activate a project; data survives restart.
- [ ] Playback and local editing work with external networking disabled.

### 4. Standalone installation on a NUC
- [ ] Document and install a production build with Chromium kiosk.
- [ ] Reboot into the active presentation without human sign-in.
- [ ] Recover from a killed player/service process.
- [ ] Verify the presentation continues after disconnecting internet access.
- [ ] A local operator can change the active presentation.

### 5. Central API, authentication and library
- [ ] Users can sign in, manage projects/assets and publish numbered revisions.
- [ ] Access checks prevent cross-account reads/writes.
- [ ] Local development can simulate the central API without contacting production.
- [ ] An authorized local operator can browse and pull a published presentation.

### 6. Managed device synchronization
- [ ] Register/pair a device, assign a presentation and revoke its credential.
- [ ] Download and atomically activate a newer complete revision.
- [ ] Interrupted downloads and invalid revisions leave existing playback untouched.
- [ ] The previous version can be restored.
- [ ] A cached managed device continues playback when the server becomes unavailable.
- [ ] Central status distinguishes active revision, online/last-seen status and sync errors.

### 7. Production packaging
- [ ] Document exact central deployment, configuration and backup/restore commands.
- [ ] Document NUC installation, update and rollback.
- [ ] Automated checks run locally and can run in CI later.
- [ ] Test the complete edit → publish → assign → download → offline-playback path.

## Early decisions to confirm

- Local admin UX: device-only access initially, optional authenticated LAN access later.
- Central authentication provider and user/organization ownership semantics.
- Whether published content needs audio/video or scheduled playlists in a later release.
- Whether a centrally managed device can be locally overridden and how that is displayed.
- Exact VPS domain, production retention policy, and supported NUC operating system/display resolution.

Do not block the first standalone milestone on these cloud/deployment questions.

## Definition of the MVP

On an ordinary development workstation, an operator can run the system locally, create a presentation, publish it, see it loop in the player, and export/import it. On a NUC, the same presentation survives reboot and plays without internet access. A later central service adds authenticated browsing, remote publishing and managed downloads, without making that standalone capability dependent on the cloud.
