---
name: mobile-build
description: Use when building an Android app from a web app, an APK, or a phone app. Wraps the app in a Capacitor shell, writes a manifest that asks for nothing it does not use, builds the APK with Gradle, and runs check-app.mjs --apk on an attached emulator or phone - every screen, every control, every flow, and every record still there after the app is force-stopped.
---

# Mobile App Build

Builds an Android app the owner can install on a phone and use on the first day: a `webapp-build` app
inside a Capacitor shell, assembled into an APK, and proven on an attached device - every screen, every
control, every flow, and every record still there after the app is force-stopped.

An Android app is a web app plus four jobs: a native shell around the build, a manifest that asks for
nothing it does not use, an APK that installs, and a device that runs it. This skill owns those four.
Everything else (spec, screens, data store, UI states, Rule zero) is `webapp-build`, so load both, and
`ui-design` for the look.

This skill ships, under the same base directory as `webapp-build` (`<base>`):

- `scripts/add-mobile.mjs`: turns a project made from `templates/starter/` into a Capacitor Android app, in place
- `templates/mobile/capacitor.config.ts`: the shell's `appId`, `appName` and `webDir`
- `scripts/check-app.mjs --apk`: the gate, run against the APK on an attached emulator or phone
- `scripts/fixtures/mobile.mjs` and `scripts/run-fixtures.mjs --mobile`: the gate's own proof

## Rule zero still holds

Everything in `webapp-build` Rule zero applies: no lorem ipsum, no sample data, no dead controls, no
lost data. An Android app adds eight more stand-ins, and the gate refuses each:

- **A dev server or `file://` in the APK:** the WebView loads `http://` from a computer, or a local path, instead of the build inside the package (W59)
- **Capacitor's own launcher icon:** the phone shows the default blue icon instead of the app's (W60)
- **A backup door:** `allowBackup` on, so `adb backup` copies the app's data off the phone (W51)
- **A permission nobody asked for:** camera, microphone, contacts, location, text messages, phone state, shared storage (W54)
- **A release build that is debuggable:** anyone with the file can attach a debugger and read the data (W53)
- **A blank WebView:** the app opens and shows nothing, or a browser error page (W58)
- **Data lost on a force-stop:** the record lived in memory, so a reload loses it (W31)
- **A debug APK reported as a release:** `app-debug.apk` is signed with the debug key, installable only by sideload; it is not what the owner ships

## Who owns what

| Ground | Owner |
|---|---|
| Spec, flows, screens, data store, UI states | `webapp-build` |
| Capacitor shell, the Android manifest, the APK, the `--apk` gate | **this skill** |
| Look, layout and tap targets | `ui-design` |
| The mark the icon carries | `icon-design` |
| Writing that mark into the APK as the launcher icon | **this skill**, `add-mobile.mjs` |
| A signing keystore, the Play Console, iOS | the owner; see Stop conditions |

## Step 1 - the web app first

Follow `webapp-build` Steps 1 to 4: the spec with its flows, the screens, and local data in the
IndexedDB store. Nothing new goes in the spec for Android - there is no mobile-only flow step, and the
390 px width the web gate already checks is the real target. Two things differ inside an app:

- **The data lives in the app's sandbox.** IndexedDB sits in the WebView's storage inside the installed
  package, so it survives a restart and an update and dies with an uninstall. If a record must outlive
  the install, the spec needs `data: "server"`.
- **The screens come from inside the APK.** The WebView opens the synced `dist/`, never a computer on
  the network, and a `server` app talks to its backend over `https` (cleartext is W52).

## Step 2 - add the Android shell

In the project folder made from `templates/starter/`, with `app-spec.json` holding the real app name and
purpose:

```powershell
node <base>/scripts/add-mobile.mjs
npm install
```

It copies the files below (never overwriting one that exists), names the app after the spec's `app` and
derives the `appId` from it, adds the `mobile:add`, `mobile:sync` and `mobile:apk` scripts, runs
`npm install` and `npx cap add android` itself when `node_modules` or `android/` is missing, writes
`android/local.properties` with the SDK path, and writes the app's launcher icon.

| File | What it does | Change it? |
|---|---|---|
| `capacitor.config.ts` | `appId` (`local.` plus the app name), `appName`, `webDir: 'dist'` | no: a new `appId` is a second app on the phone, not an update |
| `android/` | the generated Capacitor project; `local.properties` holds `sdk.dir` | only the manifest line below |
| `android/app/src/main/AndroidManifest.xml` | adds `android:allowBackup="false"` to `<application>` | never turn it back on |
| `android/app/src/main/res/mipmap-*` | the launcher icon written from the project's artwork (see below) | no: re-run `add-mobile.mjs` after the artwork changes |
| `.gitignore` | ignores `android/app/build/`, `android/.gradle/`, `android/local.properties` | no |
| `package.json` | pins `@capacitor/core`, `@capacitor/android`, `@capacitor/cli` at `9.1.1` | no |

**Exit 2 means the project is not ready, and the message says why.** Before writing anything it
refuses: no `package.json`, no `app-spec.json`, invalid JSON, an `app`/`purpose` missing or still
holding `REPLACE`, or no icon artwork at all. After it has copied files and added packages it also stops
on `REPLACE` markers left in `capacitor.config.ts`, a failed `npm install` or `npx cap add android`,
`android/` still missing, no `ANDROID_HOME`/`ANDROID_SDK_ROOT`, a missing `AndroidManifest.xml`, or an
`allowBackup` it could not set. Fix the cause and run it again: copied template files are not overwritten.

**Rules for the shell:**

1. Keep `android:allowBackup="false"`: it stops `adb backup` from copying the app's data off a phone.
2. Add no cleartext permission and no `android:usesCleartextTraffic="true"`; a `server` app uses `https`.
3. Request a dangerous permission only for a spec feature, one name at a time, and name that feature in the report.
4. Leave `webDir: 'dist'` alone: the package carries the build, which is what W59 checks.
5. Keep the generated activity as it is. The debug build stays debuggable so the gate can attach; W53 refuses a debuggable release.
6. Never point the WebView at a dev server: `npm run mobile:sync` is the only thing that updates what the app loads.

## The launcher icon

The launcher icon is the app's face on the phone: the owner sees it in the app drawer, on the home
screen and in the task switcher before a single screen loads. Capacitor generates its own blue icon, so
a build that never replaces it puts Capacitor's app on the phone, and Capacitor's default is never
shipped.

`add-mobile.mjs` writes the real icon from the project's own artwork, first match wins:

1. `build/icon.png` - what `render-icon.mjs` produces from `build/icon.svg`, and what `add-desktop.mjs` already uses
2. `public/icon.svg` - rasterised once at 1024 px with Chrome or Edge
3. `public/icon.png`

It writes the five mipmap densities (`mdpi` 48 px up to `xxxhdpi` 192 px), the round variant, the
adaptive foreground, and `mipmap-anydpi-v26/ic_launcher.xml` plus `ic_launcher_round.xml`. The adaptive
background is the project's `--accent` token when `src/styles/tokens.css` has one, else the artwork's own
corner colour, and it lands in `values/ic_launcher_background.xml`. With no artwork at all it exits 2 and
names the three files it looked for: draw `build/icon.svg`, render it with `render-icon.mjs`, run it again.

**W60** means the tree still carries Capacitor's own icon, or the icon could not be checked at all. The
gate decodes `ic_launcher.png`, `ic_launcher_round.png` and `ic_launcher_foreground.png` per density,
reduces each to an 8x8 colour grid and compares that against the grid Capacitor generates - so
re-encoding the stock artwork does not pass, and a custom square icon with a stock round one still
fails on the round name. It fails closed: no `mipmap-*/ic_launcher.png` under the project, or no
`@capacitor` icon in `node_modules` to compare against, is a W60 rather than a skip, because a passed
icon check has to mean the comparison ran. Draw the icon, re-run `add-mobile.mjs`, rebuild the APK and
check again.

## Step 3 - build the APK

```powershell
npm test
npm run mobile:apk
```

`mobile:apk` runs `npm run build`, then `npx cap sync android`, then `gradlew.bat assembleDebug` inside
`android/`. The APK lands at exactly:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

The first build downloads Gradle and the dependencies, so it takes minutes and needs a network. A JDK
and the Android SDK are required, and `android/local.properties` already points Gradle at the SDK. If
this step fails, read the Gradle output: the gate never builds the APK for you.

## Step 4 - prove it on a device

Start an emulator or connect a phone, then check it is ready:

```powershell
emulator -avd <name>
adb devices
```

`adb devices` must list the target as `device` - not `unauthorized`, not `offline`. On a phone, confirm
the USB debugging prompt. With more than one attached, pass `--serial` with the one to check.

```powershell
node <base>/scripts/check-app.mjs --root . --apk android/app/build/outputs/apk/debug/app-debug.apk
```

`--serial <id>` picks the device; `--adb`, `--aapt2` and `--out` override the adb path, the manifest
reader and the report folder (default `.work/app-check/`).

The gate reads the APK with `aapt2` - badging and the manifest tree - before it touches a device, so a
package defect is reported even with nothing plugged in. Then it:

1. installs with `adb install -r -t`
2. starts the app cold with `am force-stop <pkg>`, then `am start -W -n <pkg>/<activity>`
3. finds the WebView's `webview_devtools_remote` socket in `/proc/net/unix`, forwards it with `adb forward tcp:0 localabstract:<socket>`, and speaks CDP to `/json/list` on that port, as `--dist` does to Chrome
4. runs the web gate's checks at the width the device actually has (a 1080x2400 phone reports 390-411 CSS px): every screen, every control clicked, every flow

Every screen and every flow starts from a fresh app (`pm clear`), so nothing passes on state an earlier
check left behind. A `reload` step is a real force-stop and restart, then a return to the same path: if
the record is gone, that is W31, and it lived in memory.

| Exit | Meaning |
|---|---|
| `0` | pass: the APK installed, the app opened, every screen and flow passed |
| `1` | findings: at least one `FAIL` line |
| `2` | blocked: no `app-spec.json`, no adb, no device, a device `unauthorized` or `offline`, more than one device without `--serial`, or a bad argument |

`report.mode` is `"apk"`, and `app-report.json` in `--out` holds `"mode": "apk"`, the screens, the
flows, and `apk: { path, package, activity, device }` with the serial it ran on. The last line reads
`CHECK-APP mode=apk screens=4 flows=6 controls=23 findings=0 shots=... -> PASS`: that `mode=apk` is the
proof, and a web `--dist` PASS on a mobile app is not a device run. Screenshots land beside the report -
`app-start.png` is the app as it opens - so open them and say what you saw.

| Code | Refused, and what it means for the owner |
|---|---|
| W50 | the APK is missing, empty, not a zip, unreadable by `aapt2`, or `aapt2` is not in build-tools: there is nothing to install yet. |
| W51 | `allowBackup` is true or absent (the default), so `adb backup` copies the app's data - the owner's bookings, clients - off the phone. |
| W52 | cleartext traffic is allowed: `http` requests and pages from the app are readable on the network. |
| W53 | a release APK is debuggable, so anyone with the file can attach a debugger and read the data. A `debug/` path or a `-debug.apk` name is the only place it is allowed. |
| W54 | the manifest asks for a dangerous permission the app cannot justify: camera, microphone, contacts, location, text messages, call log, phone calls, phone identity, shared storage. Each is a prompt the user can only refuse. |
| W55 | `adb install` failed: the package, the device or the signing; the message is the adb output. |
| W56 | the app did not open: no activity started, so nothing inside it was checked. |
| W57 | no WebView DevTools socket: the content cannot be inspected, so nothing the owner sees was proven. |
| W58 | the WebView shows nothing, or a browser error page: the packaged build did not load. |
| W59 | the WebView loads a development server or `file://` instead of the build inside the APK: `mobile:sync` did not put `dist/` in the package, or the shell points elsewhere. |
| W60 | the launcher icon is still Capacitor's default: the phone shows Capacitor's blue icon, not the app's. Draw `build/icon.svg`, render `build/icon.png` and re-run `add-mobile.mjs`. |

With no device, no screen, control or flow ran: exit 2 proves nothing about the app. If W51-W54 or W60
already failed, the gate prints those findings and exits 1 instead.

The gate's own proof: `node <base>/scripts/run-fixtures.mjs --mobile` assembles one APK per manifest
defect, one carrying the default launcher icon, plus two clean ones and prints
`MOBILE CASES n | MISMATCH 0`. It needs the Android SDK, and its device cases are skipped rather than
failed when nothing is attached (`SKIPPED n (needs a device)`).

## What this skill does not do

- **iOS.** It needs macOS and Xcode; this skill builds Android only, so do not promise one build for both stores.
- **Publish.** No Play Store upload: the listing, the privacy policy, the content rating and the console are the owner's.
- **Sign for release.** That needs the owner's keystore and signing config - never generate one, commit one, or paste one into a report.
- **Call a debug APK a release.** `app-debug.apk` is signed with the debug key and installs by sideload or `adb install`; it is exactly what W53 tolerates. A release build is a signed build with the owner's key.
- **Gate a release build.** Capacitor enables WebView debugging only when the application is debuggable, and a signed release APK is not. Such an APK exposes no DevTools socket, so the gate reports W57 and cannot check it. Prove the debug APK with the gate, then check the release build by hand on a phone: open every screen, add a record, force-stop the app, reopen it and confirm the record is still there.

The gate cannot prove:

- Android versions, screen sizes or densities other than the attached device
- data surviving an app update (it clears app data on every screen and flow), behaviour no flow exercises, performance, battery or Play policy compliance
- that the app is what the owner wanted

Say so in the report instead of implying it.

## Stop conditions

Stop and ask the owner before you:

- build for iOS: it needs a Mac with Xcode
- sign or publish: the keystore and the Play Console are the owner's, and a keystore never goes into the repository or the APK
- add a native plugin or permission the spec does not need
- weaken the manifest (`allowBackup`, cleartext, an exported component) to make something work: find the safe way or report the block
- report a mobile app done on a web PASS or with no device: exit 2 proved nothing

## Definition of done

All of these hold, each shown by its own output in the report:

- `npm test` passes and `npm run mobile:apk` produced `android/app/build/outputs/apk/debug/app-debug.apk`
- `adb devices` showed the target as `device`
- `check-app.mjs --apk` ended `CHECK-APP mode=apk ... -> PASS`
- the gate printed no W60: the launcher icon is the app's own, not Capacitor's default
- `.work/app-check/app-report.json` says `"mode": "apk"` and names the device serial it ran on
- you opened `app-start.png` and the screen and flow shots, and say what you saw
- the report names every permission the manifest requests and the feature that needs it
- `ui-design` judged the look, and the owner approved it through `live-preview-gate`
- the report states the Android version it ran on, and that a passing debug APK is not a release build
