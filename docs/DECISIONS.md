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
| 22 | Five open-licensed fonts are bundled; Arimo is the default | Slides look the same on every machine. Arimo has Arial's letter widths. Covers Latin scripts only | accepted |
| 23 | In production one Node process serves Studio, Player and API on one loopback port, and refuses unknown hostnames | Simple to run, and safe without a login. Operators connect through SSH | accepted |
| 24 | The kiosk is `cage` plus Google Chrome under systemd, without a desktop | Nothing else can appear over the slides. Ubuntu's Chromium is a snap, which is unreliable for a system user | accepted |
| 25 | Releases contain their own Node, and sit side by side with a `current` link | The NUC needs no toolchain, and rolling back is one command | accepted |
| 26 | A background video belongs to the slide in our own model, and plays behind the slide's frame, not inside it | Locked-down frames can't start videos, and loosening them would weaken security. It also lets the Player pause videos that aren't showing | accepted |
| 27 | Videos are checked for format but not converted: MP4 with H.264, VP9 or AV1, or WebM, up to 200 MB | Converting would need FFmpeg and a lot of processor time on the NUC | accepted |
| 28 | Studio's interface is our own: things to add are in the top bar, slides on the left, and settings for the selected element or the slide on the right. Icons come from Lucide, bundled | GrapesJS's own panels are made for web pages. One place per job is easier to learn | accepted |
| 29 | Background colour and picture belong to the slide in our own model, like the video. A slide has a picture or a video, not both | One place for all backgrounds, checked by the shared schema | accepted |
| 30 | A template is a one-slide project, and using one makes a copy with no link back | The existing checks apply as they are, and changing a template can never change a slide or what is playing | accepted |
| 31 | The central service is the local one plus accounts: each account has a data folder of the same layout | One set of presentation code, and accounts are kept apart by folder | accepted |
| 32 | Accounts are username and password, created by the server's owner. No sign-up, email or outside login provider | The simplest thing that is safe. Requested by the owner | accepted |
| 33 | Accounts, sessions and screens are in SQLite, through Node's own `node:sqlite` | No extra native module, unlike `better-sqlite3` in decision 4 | accepted |
| 34 | The TV shows a code to enter in Studio; the screen makes its own key | Nothing to type on the TV, and no password on it | accepted |
| 35 | Screens ask every 10 seconds instead of keeping a connection open | Works through any network, and is easy to reason about. Publishing takes up to 10 seconds | accepted |
| 36 | Signed-in slides load files from an address that contains a key tied to the session | Browsers don't send the login cookie from inside a locked-down slide. Weakening the cookie or the lock-down would be worse | accepted |
| 37 | A kiosk can also be prepared with a one-time setup key, and codes can be turned off | Suits an owner who sets kiosks up before shipping them, and leaves unknown devices nothing to use up | accepted |
| 38 | A screen's settings file is readable by root only, and the kiosk service drops the setup key from its environment | Other users of the kiosk, and Chrome, never see the key. One settings file stays simpler than a separate one for the key | accepted |
| 39 | Publishing enforces the limits that installing does, on every service | A version that screens or an import would refuse must never become the active one | accepted |
| 40 | The Player reports what it shows, and only the kiosk's own (`?screen`) counts | A download is not proof that anything is on the TV | accepted |
| 41 | Saving a draft uses the same editor check as publishing | Studio can't open a draft that fails it, so saving one would lose the slides | accepted |
| 42 | With d.rymcg.tech, installing creates the first account, only when there are none | A new operator can sign in without another command. It has no special rights, and later installs never touch accounts | superseded by 43 |
| 43 | A customer owns slides, files and screens; a user signs in. An administrator is a user without a customer, and installing creates the first one | Billboard is sold as a service. Several people per customer can come later without moving files. Requested by the owner | accepted |
| 44 | Nobody becomes an administrator by upgrading, and customers can't be promoted. A new administrator is added by command | A customer who happens to be called admin must never gain rights. Two separate logins are simpler to reason about than one with two roles | accepted |
| 45 | An existing account's ID becomes its customer's ID, and the database is copied before its tables change | No files move, and the previous version can be put back | accepted |
| 46 | The server refuses new files when less than 2 GB is free | One customer could otherwise stop the service for all, until there are limits for each | accepted |
| 47 | Suspended and cancelled customers can't sign in, publish, or add screens. Their screens are told there is nothing new | The screens keep playing, need no update for this, and catch up when the customer is reinstated. While paused, a damaged copy can't be repaired | accepted |
| 48 | An administrator never chooses a customer's password: the server makes one up, shows it once, and it only works for choosing another | Nobody but the customer knows the password in use | accepted |
| 49 | Suspending stops new requests at once, but a video or import already being received may still be stored | It changes nothing on a screen, and stopping it halfway adds complexity for no gain | accepted |
| 50 | Limits are set per customer, and no number means no limit. Plans are only a name, not a list to choose from | The owner hasn't decided the plans yet, and existing customers keep what they have | accepted |
| 51 | Storage counts what is on the disk, and space is held from before a file is received until it is stored | Several uploads at once can't go over the limit together. While one is stored, publishing from another window may have to wait | accepted |
| 52 | Lowering a limit never deletes anything or stops a screen. Drafts can always be saved | The customer decides what to delete, and nobody loses work over an invoice | accepted |
| 53 | Unused uploads are deleted when the customer asks, not automatically | Undo, and slides that aren't saved yet, may still need them. The last hour's uploads are always kept | accepted |
| 54 | Space on the disk is held for the most a request could add, before it is received. A customer can send four things at once | One customer could otherwise fill the disk or the memory for everyone. An import holds 1 GB, so on a small disk only one may fit at a time | accepted |
| 55 | The central server's build also packs the kiosk software, and anyone may download it | A new kiosk has no login, and there is nothing private in it. Downloads are limited per visitor | accepted |
| 56 | Kiosk releases are signed with an Ed25519 key that only the build has. A kiosk trusts the key from its first installation from then on | Someone who breaks into the running server can't push software to existing kiosks. The first installation has to trust the server's HTTPS address. Without a key the server offers nothing | accepted |
| 57 | Kiosks update when someone runs a command, not by themselves | A bad release can't take down every screen at once. A signed older release is accepted, so that a server can be rolled back | accepted |
| 58 | The kiosk session holds one `systemd-inhibit` idle and sleep block around Chrome itself, and plays on without it if the session isn't allowed one | The inhibitor lives exactly as long as playback and disappears when the kiosk stops or is uninstalled, with nothing persistent to undo. Permissions vary between systems, so playback must never depend on the inhibitor being granted | accepted |
| 59 | A systemd timer runs `watchdog.sh` as root, which restarts the kiosk only when the local service is healthy but the Player's heartbeat (already sent to `/api/playback` every few seconds) is missing or stale, at most three times in ten minutes. It keeps trying at that pace | The Player's existing reports distinguish a frozen browser from a static slide or an unreachable central server for free. The limit stops a tight loop, but a kiosk nobody visits should never give up for good. The reason goes to the journal | accepted |
| 59a | The Player reports on its own clock, independent of checking and loading revisions, and the watchdog gives a freshly started kiosk *or* service two minutes before judging | A revision with a big video loads slowly while the old slides keep playing, and a restarted service starts with no heartbeat in memory; neither may look like a frozen browser. Reporting keeps whatever is on screen being reported until the new revision takes over. As reports then no longer show that loading works, the Player itself gives up on a load without any progress for a minute and tries again | accepted |
| 59b | Activation installs the watchdog's units, or takes them out when the release being switched to (including a rollback target) predates them, and starts a newly added timer only after the release proves healthy. An operator's disabled timer stays disabled. A failed switch restores the timer as it was. `update.sh` also removes the units after installing such an older release, and both units have a condition that makes them do nothing under one | An older release's `install.sh` runs its own activation, which doesn't know the units. No timer may point at a script that is not there, and the kiosk must not be watched by a release it has never run | accepted |
| 60 | The Player page hides the pointer by turning off pointer events on the slides, instead of changing the shared renderer | Slides are opaque-origin frames with a cursor of their own, and need no mouse during playback. The renderer stays untouched, so Studio's editing cursor is unaffected | accepted |
| 61 | `diagnose.sh` is read-only, ships with the installer, and reads settings but never prints them | An operator at a store needs one command that reports everything, and the script reaches TVs and support logs where keys must not appear | accepted |
| 62 | `BILLBOARD_DEV_HOST` opens the development Studio and Player to the network. Off by default | The owner wants to work on slides from another computer. There is no login, so it is only for trusted networks. The API itself, the preview servers and production don't read it. Vite refuses to serve files from `data/`, which can hold a screen's key | accepted |
| 63 | Studio always shows whether the draft is unsaved, saved or published. The server decides whether it is published, by comparing the draft's checksum with the active revision's. With an account, it also counts the screens whose Player reports showing it | "Published" only meant that the last click worked. This stays right after a reload, or when an earlier version is put back | accepted |
| 64 | The central server opens on a public page at `/`, with Studio at `/login` and `/manage`. Studio checks the session itself and corrects the address. Standalone keeps Studio at `/` | The owner's request. The server can't choose by the login cookie: browsers leave it out when someone follows a link from another website | accepted |
| 65 | A presentation can have brand colours: a main colour, an accent and a heading font. The built-in templates are generated from them, with text colours chosen for a contrast of at least 4.5. Slides that exist never change | Requested by the owner. A few choices give a matching set of slides, without a long wizard. Recolouring existing slides could undo colours someone chose by hand | accepted |
| 66 | Deleting a slide asks nothing, and can be undone until another presentation is opened or the page is closed. Ctrl+Z also brings it back once the open slide has nothing left to undo | A question before every deletion is soon clicked away without reading. The editor's own history covers one slide, so deleted slides are kept next to it | accepted |
| 67 | Every service refuses changes sent by another website, gives up on a request after an hour, and keeps the accounts database readable by its own user only | From the security audit in December 2026. Browsers already stopped other websites from changing a kiosk; this no longer depends on that alone | accepted |
| 68 | `npm run lint` uses oxlint, for likely mistakes only. Formatting isn't checked | One small development dependency that doesn't rely on TypeScript's compiler interface, which changed in version 7. The React Compiler's rules are off, as Studio doesn't use it | accepted |
| 69 | `npm run reset` only deletes the default development folders, after a question, and refuses while something runs on their ports. A folder set with `BILLBOARD_DATA_DIR` is never touched | That folder may hold real slides, and there is no way back | accepted |
| 70 | An unattended Ubuntu installer is made on the owner's own computer from Canonical's image. It installs Ubuntu only; the kiosk then comes from the central server on first start, with the normal installer. It uses the disk only if there is exactly one internal disk, and turns the computer off at the end | Requested by the owner. One way of installing Billboard, so updates and trust work the same. Restarting with the stick still in could erase the disk again and again | accepted |
| 71 | Ctrl+Alt+F2 on the kiosk opens a text login, and the watchdog waits while it is used | The owner needs a way in for maintenance without a network. It still asks for a password, so a customer with a keyboard gets no further | accepted |
| 72 | Kiosks update Chrome automatically, and restart at night to use it | Ubuntu's automatic updates leave out Google's packages, so Chrome would stay at the version it was installed with | accepted |

### Consequences to watch

- **#7:** Works well, after fixing three GrapesJS 0.23 behaviours in the editor folder: the first click after a drag was ignored, snapping missed its guide unless zoom was 100%, and the slide size animated on load. The first two fixes rely on GrapesJS internals, so rerun `npm run test:e2e` after upgrading it.
- **#7:** GrapesJS drags only one element at a time in this mode, so multi-selection is off for now.
- **Offline:** GrapesJS by default sends telemetry and loads an icon font from a CDN. Both are switched off.
- **No login on the local service:** its address can edit and publish, so it must stay on the device. Only the central service may be exposed, behind HTTPS.
- **#8:** A sandboxed iframe has an opaque origin. Images load normally (verified); fonts are sent with a CORS header, for font files only.

## Open questions

None of these block milestones 1–3.

| Question | Working assumption | Needed by |
| --- | --- | --- |
| Local admin access | On the device, or through SSH; authenticated LAN access later | Before any network exposure |
| NUC OS version and display resolution | Current Ubuntu LTS, 1920×1080 landscape | M4 |
| Several people sharing one customer's slides | One login per customer for now | When needed |
| Plan names and numbers, time to pay, and how long to keep a cancelled customer's data | Undecided. No limits until the administrator sets them. Invoices are sent outside Billboard | Launch, and 8.4 |
| Can a managed device be overridden locally? | Not while it follows a server; publishing there is refused with an explanation | Revisit with 6.4 |
| VPS domain and retention policy | Undecided | M7 |
| Audio, movable video, scheduled playlists | Not in the MVP | After the MVP |

## Deviations from the brief

- **Background video** is included now, at the owner's request. The brief left video out of the MVP. Sound and video as a movable element are still out.
