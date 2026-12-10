import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// One skill, one plugin. Added 2026-12-11: building a web app with no placeholder work, proven in a browser.
const BODY = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
// Added 2026-12-11 (phase 3): the desktop skill shares this base, its gate and its starter.
const DESKTOP_BODY = readFileSync(new URL("./desktop/SKILL.md", import.meta.url), "utf8");
// Added 2026-12-11 (phase 4): the Android skill drives the same app through its WebView over adb.
const MOBILE_BODY = readFileSync(new URL("./mobile/SKILL.md", import.meta.url), "utf8");
const BASE = fileURLToPath(new URL("./", import.meta.url)).replace(/[\\/]+$/, "");

export const name = "dsh-skill-webapp-build";
export const inject = ["skills"];

export function apply(ctx) {
  ctx.effect(() =>
    ctx.skills.register({
      name: "webapp-build",
      description:
        "Use when building a web app, dashboard, admin panel, internal tool, booking or store front with screens and saved data. Ships an app spec, a React starter with a tested IndexedDB store and real UI states, and check-app.mjs, which runs the production build in Chrome, clicks every control, runs every flow with a reload, and refuses placeholder text, mock data, dead buttons and lost data.",
      whenToUse:
        "Use when the owner asks for a web app, site with data, dashboard, admin panel, CRM, booking, inventory or any multi-screen tool, when scaffolding a new Vite, React, Next.js or Vue app, and before reporting such an app done.",
      source: "dsh-skill-webapp-build",
      resourceBase: { kind: "directory", path: BASE },
      content: BODY,
    }),
  );
  ctx.effect(() =>
    ctx.skills.register({
      name: "desktop-build",
      description:
        "Use when building a desktop app for Windows, macOS or Linux. Turns a webapp-build app into a locked-down Electron app (sandboxed preload, app:// protocol with a CSP, native dialogs, a real menu, hardened fuses), packages it with electron-builder, and runs check-app.mjs on the packaged exe, covering every screen, control and flow, with data surviving an app restart.",
      whenToUse:
        "Use when the owner asks for a desktop app, an installer, an .exe, a Windows or Mac app, or an Electron app, when adding Electron to a web app, and before reporting such an app done. Load webapp-build and ui-design with it.",
      source: "dsh-skill-webapp-build",
      resourceBase: { kind: "directory", path: BASE },
      content: DESKTOP_BODY,
    }),
  );
  ctx.effect(() =>
    ctx.skills.register({
      name: "mobile-build",
      description:
        "Use when building an Android app from a web app, an APK, or a phone app. Wraps the app in a Capacitor shell, writes a manifest that asks for nothing it does not use, builds the APK with Gradle, and runs check-app.mjs --apk on an attached emulator or phone - every screen, every control, every flow, and every record still there after the app is force-stopped.",
      whenToUse:
        "Use when the owner asks for an Android app, an APK, a phone or tablet app or a Capacitor wrapper, when adding @capacitor to a web app, when editing android/AndroidManifest.xml or a gradle file, and before reporting such an app done. Load webapp-build and ui-design with it.",
      source: "dsh-skill-webapp-build",
      resourceBase: { kind: "directory", path: BASE },
      content: MOBILE_BODY,
    }),
  );
}
