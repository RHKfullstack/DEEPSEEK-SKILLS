// Drives the policy guard's real hooks: a picture job goes straight to the image model, and game, 3D and app work is untouched.
import { pathToFileURL } from "node:url";
const mod = process.argv[2] ? await import(pathToFileURL(process.argv[2]).href) : await import("./index.js");
let cases = 0, bad = 0, n = 0;
const check = (label, ok, got) => { cases++; if (!ok) bad++; console.log(`${ok ? "OK  " : "BAD "} ${label.padEnd(66)} ${got}`); };
const session = (hasImageTool = true) => {
  const hooks = {}, agent = {};
  mod.apply({ effect: (f) => f(), systemPrompt: { section() {} }, tools: { get: (t) => (t.startsWith("mcp__imgen") && !hasImageTool ? undefined : {}) }, on: (ev, fn) => (hooks[ev] = fn) });
  return {
    say: (text, image = true) => hooks["agent/pre-step"]({ agent, messages: [{ id: `m${++n}`, source: { kind: "user" }, content: [...(image ? [{ type: "image" }] : []), { type: "text", text }] }] }, async () => {}),
    run: async (command) => (await hooks["tools/pre-execute"]({ name: "pwsh", agent, arguments: { command } }, async () => ({ kind: "allow" }))).kind,
    made: (isError) => hooks["tools/post-execute"]({ name: "mcp__imgen__generate_image", agent, arguments: {} }, { isError, content: [] }, async () => ({ kind: "accept" })),
  };
};
const CROP = "@'\nfrom PIL import Image\nim=Image.open('a.webp').crop((0,0,9,9)).resize((90,90))\n'@ | python -";
for (const [text, want, image = true] of [
  ["boss editi gud ko ug image himuon ni ug 50% discount ayaw lang na apila ng limited time!", "deny"],
  ["mali mani imong ginabuhat boss!! ni gamit nalang unta ka dritso ug image model para e generate nalang dritso ang reference tsk!", "deny"],
  ["change the text in this picture to SALE", "deny"],
  ["tangtanga ang tawo sa litrato", "deny"],
  ["make a poster for our christmas party", "deny", false],
  ["editi ni", "deny"],
  ["crop this image to a square", "allow"],
  ["himoa kining image nga 3D sa blender", "allow"],
  ["himo ug 2d game gamit ani nga image", "allow"],
  ["fix the dashboard page to look like this screenshot", "allow"],
  ["unsa ang nakasulat ani nga image?", "allow"],
  ["audit this repo", "allow", false],
]) { const s = session(); await s.say(text, image); const got = await s.run(CROP); check(text.slice(0, 64), got === want, got); }
const s = session(); await s.say("edit this image, remove the logo");
check("a plan in a picture job", (await s.run('plannable create "edit the image"')) === "deny", "");
check("an ordinary command in a picture job", (await s.run("Copy-Item a.webp b.webp")) === "allow", "");
await s.made(false); check("zooming into the finished picture", (await s.run(CROP)) === "deny", "");
await s.made(true); check("a script after the image tool failed", (await s.run(CROP)) === "allow", "");
await s.say("now build the 3d model in blender", false); check("the next job is 3D", (await s.run(CROP)) === "allow", "");
const t = session(false); await t.say("edit this image"); check("no image tool in the session", (await t.run(CROP)) === "allow", "");
console.log(`CASES ${cases} | BAD ${bad}`); process.exit(bad ? 1 : 0);
