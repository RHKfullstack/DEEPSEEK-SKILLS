---
name: desktop-build
description: "Use when building a desktop app for Windows, macOS or Linux. Turns a webapp-build app into a locked-down Electron app (sandboxed preload, app:// protocol with a CSP, native dialogs, a real menu, hardened fuses), packages it with electron-builder, and runs check-app.mjs on the packaged exe, covering every screen, control and flow, with data surviving an app restart."
---

# Desktop App Build

Builds a desktop app (Windows, macOS, Linux) the owner can install and use on the first day. It is a
`webapp-build` app inside a locked-down Electron shell, packaged, and proven by launching the packaged
app: every screen, every control, every flow, and every record still there after the app restarts.

A desktop app is a web app plus four jobs: a secure main process, native file dialogs and menus,
data that survives a restart, and a package that installs. This skill owns those four. Everything
else (spec, screens, data store, UI states, Rule zero) is `webapp-build`, so load both, and
`ui-design` for the look.

This skill ships, under the same base directory as `webapp-build` (`<base>`):

- `scripts/add-desktop.mjs`: turns a project made from `templates/starter/` into a desktop app, in place
- `templates/desktop/electron/`: the main process, the preload, the menu, window state, and `os.mjs`
- `templates/desktop/src/lib/desktop.ts`: the screens' typed door to the desktop
- `templates/desktop/electron-builder.json`: asar packaging, hardened fuses, installers for each OS
- `scripts/render-icon.mjs`: renders `build/icon.svg` to the 1024 px `build/icon.png` the package needs
- `templates/reference/chair-book/desktop/`: the five files Chair Book changed to become a desktop app (menu command, `useMenuCommands` in the layout, export through the save dialog, the spec with `expectFile`, the icon). Read them for the pattern; the rest of the app is `templates/reference/chair-book/`
- `scripts/check-app.mjs --exe`: the gate, run on the packaged app

## Rule zero still holds

Everything in `webapp-build` Rule zero applies: no lorem ipsum, no sample data, no dead controls, no
lost data. A desktop app adds four more stand-ins, and the gate refuses each:

- **A demo shell:** Electron's default menu (with Reload and Toggle Developer Tools), the default
  Electron icon, a window titled "Electron", DevTools opening by themselves
- **A web page in a frame:** a window that loads a dev server, a remote site, or `file://`
- **A browser download instead of a save dialog:** desktop files are saved where the user chooses
- **An unpackaged app:** `electron .` from the project folder is development, not the deliverable

## Who owns what

| Ground | Owner |
|---|---|
| Spec, flows, screens, data store, UI states | `webapp-build` |
| Main process, preload, IPC, menu, native dialogs, packaging, fuses, the `--exe` gate | **this skill** |
| Look, layout, window chrome, the 800x600 smallest window | `ui-design` (`creative-designer` "Desktop app") |
| Code signing certificates, auto-update servers, store listings | the owner; see Stop conditions |

## Step 1 — the web app first

Follow `webapp-build` Steps 1 and 2: the spec with its flows, and local data in the IndexedDB store.
The store keeps its data in the app's userData folder, so it survives restarts and updates. Do not
add a database driver, a native module or a local server for data that IndexedDB holds.

Desktop features go in the spec like any other:

- Export or save to a file → a feature, with a flow that ends in `expectFile`
- Import or open a file → a feature, with a flow that starts with `chooseFile`
- A menu command → also a button or link on screen; the flow clicks the button

## Step 2 — add the desktop shell

In the project folder made from `templates/starter/`, after `app-spec.json` has the real app name:

```powershell
node <base>/scripts/add-desktop.mjs
npm install
```

It copies the files below (never overwriting one that exists), names the package after the spec's
`app`, and adds the `start`, `package` and `dist` scripts. React and the other screen libraries move to
devDependencies, because Vite bundles them into `dist/` and the package needs nothing else.

| File | What it does | Change it? |
|---|---|---|
| `electron/main.mjs` | serves `dist/` from `app://local/` with a CSP; one window; IPC jobs `file:save`, `file:open`, `external:open`, `app:info`, each checking the caller | add an IPC job per new native need, same pattern |
| `electron/preload.cjs` | exposes `window.desktop`: one named function per job | add the matching function |
| `electron/os.mjs` | every dialog, message box, outside link and the menu go through here | never call `dialog` or `shell` anywhere else |
| `electron/menu.mjs` | the application menu from Electron roles, plus `COMMANDS` | add the app's commands to `COMMANDS` |
| `electron/window-state.mjs` | reopens the window at its last size and place | no |
| `src/lib/desktop.ts` | `desktop()` and `useMenuCommands()` for the screens | no |
| `electron-builder.json` | asar, fuses, NSIS/DMG/AppImage targets | `appId` if the owner has a domain |

**Rules for the main process:**

1. Keep `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` and `webSecurity: true`.
2. Expose one named function per job in the preload. Never expose `ipcRenderer`, or a function that
   takes a channel name.
3. Every `ipcMain.handle` goes through `handle()` in `main.mjs`, which refuses calls from any page
   but the app's own. Validate every argument: type, size, allowed values.
4. Files the user picks are read and written by the main process only after a dialog, never by a path
   the page sends.
5. Links open in the user's browser through `openExternal`, which allows `https:` and `mailto:` only.
6. Ask for no permission (camera, microphone, location, notifications) unless a feature in the spec
   needs it; then add that one name to `allowed` in `main.mjs`.
7. Never call `openDevTools()` in a packaged build, and never load `http://localhost` from `main.mjs`.

**In the screens**, call the desktop only through `src/lib/desktop.ts`:

```ts
const saved = await desktop().saveTextFile("bookings-2026-12-11.csv", csv, [{ name: "CSV", extensions: ["csv"] }]);
if (saved) toast(`Saved to ${saved}`); // null means the user cancelled: say nothing
```

Mount `useMenuCommands({ "new-booking": () => navigate("/bookings/new") })` once, in the layout. Every
command in `menu.mjs` `COMMANDS` must have a handler there; the gate refuses one without.

**The icon:** draw `build/icon.svg` (a square `viewBox`, no text smaller than a quarter of the icon,
readable at 16 px), then:

```powershell
node <base>/scripts/render-icon.mjs build/icon.svg build/icon.png
```

It prints `ICON build/icon.png 1024x1024 rgba -> ok`. Reuse the same drawing for `public/icon.svg`.

## Step 3 — run it while building

```powershell
npm start
```

This builds and opens the app with Electron. The first run downloads the Electron runtime once,
because Electron 45 fetches it on first use, not at install. Developer items (Reload, Toggle
Developer Tools) appear in the View menu only here, never in the package.

## Step 4 — package and run the gates

```powershell
npm test
npm run package
node <base>/scripts/check-app.mjs --root . --exe "release/win-unpacked/<product name>.exe"
```

On macOS pass `release/mac/<product name>.app/Contents/MacOS/<product name>`. On Linux pass
`release/linux-unpacked/<name>`. `npm run package` builds the unpacked app the gate needs.
`npm run dist` also builds the installer (NSIS `.exe`, `.dmg`, `.AppImage`). Run it when the owner
asks for an installer, after the gate passes on the unpacked app.

The gate starts the packaged app many times, each with its own empty userData folder, so windows
open and close on screen while it runs. It sets `APP_CHECK_DIR`, and through `os.mjs` the app then:

- answers save dialogs into that folder
- answers open dialogs from it
- records every outside link instead of opening it
- writes its menu to `menu.json`

That is how a flow saves a file and reads it back. Every `reload` step **restarts the app** and returns
to the same screen. The final line reads `CHECK-APP mode=desktop … -> PASS|FAIL`.

Flow steps added for desktop apps:

| Step | Does |
|---|---|
| `{ "chooseFile": "fixtures/clients.csv" }` | the next open dialog answers this file (path inside the project) |
| `{ "expectFile": { "name": "bookings-*.csv", "contains": ["Ramon Dizon"] } }` | a save dialog wrote a file with that name (`*` matches anything) holding every listed text |

Everything in `webapp-build` Step 5 applies: W01–W31 run on the packaged app; W28 checks the 800x600
smallest window instead of a phone. The desktop codes:

| Code | Refused |
|---|---|
| W40 | not a packaged app: the bare Electron runtime, app files loose instead of in `app.asar`, or a `main` entry that is not in the package |
| W41 | the package ships secrets (`.env`, keys), build tools (vite, typescript, electron), or source files |
| W42 | a fuse left open: RunAsNode, NODE_OPTIONS, `--inspect`, loading outside `app.asar`, plain-text cookies, file:// privileges |
| W43 | the page can reach Node, or the main process turns off isolation, sandbox or web security, or the preload exposes `ipcRenderer` or a channel-taking function |
| W44 | no Content-Security-Policy: an injected inline script ran |
| W45 | Electron's default menu, developer items in the packaged menu, DevTools opening, or a menu command no screen handles |
| W46 | the window loads `file://` or a web site instead of `app://` |
| W47 | `dialog.*` or `shell.*` called outside `electron/os.mjs` |
| W48 | no `setWindowOpenHandler` or no `will-navigate` guard |
| W49 | no app icon, so the package carries Electron's |

W29 also covers a packaged app that loads a development server. W31 after a restart means the data
lived in memory.

The gate's own proof: `node <base>/scripts/run-fixtures.mjs --desktop --electron <dist>` packages
the Errands app with the starter's own `electron/` files, plus 16 copies with one desktop defect each
and one blocked run. It prints `DESKTOP CASES 18 | MISMATCH 0`. `<dist>` is `node_modules/electron/dist`
of any folder where `npm install electron` and `node node_modules/electron/install.js` ran.

**What the gate cannot prove:**

- that the installer installs, upgrades and uninstalls cleanly: run `npm run dist` and install it on
  a clean machine (`windows-vm-studio` gives a disposable Windows)
- that the app is signed, or that SmartScreen or Gatekeeper will open it
- anything on an OS it did not run on
- native menu clicks and keyboard accelerators (it checks the menu's contents and that each command
  is handled)
- auto-update

Say so in the report instead of implying it.

## Stop conditions

Stop and ask the owner before you:

- sign the app: certificates are the owner's, and never go into the repository or the package
- publish an update feed or wire auto-update: it needs a server the owner controls
- add a native module or a bundled binary: it must be rebuilt per OS and per Electron version
- ask for a permission (camera, microphone, location) the spec does not need
- weaken a fuse, the sandbox or the CSP to make something work: find the safe way, or report the block

## Definition of done

All of these hold, each shown by its own output in the report:

- `npm test` passes
- `npm run package` succeeds
- `check-app.mjs --exe` on the packaged app ends `CHECK-APP mode=desktop … -> PASS`
- you opened the screenshots in `.work/app-check/` and say what you saw (`app-start.png` is the window as it opens)
- `ui-design` judged the look, and the owner approved it through `live-preview-gate`
- the report names what the gate cannot prove for this app (installer, signing, other OSes)
