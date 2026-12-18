// Drives the staged policy guard's real hooks: character files need character-from-picture, and its gate lines are read back.
import { pathToFileURL } from "node:url";

const mod = process.argv[2] ? await import(pathToFileURL(process.argv[2]).href) : await import("./index.js");
const hooks = {};
mod.apply({ effect: (f) => f(), systemPrompt: { section() {} }, tools: { get: () => ({}) }, on: (ev, fn) => (hooks[ev] = fn) });
const agent = {};
const pre = (name, a) => hooks["tools/pre-execute"]({ name, agent, arguments: a }, async () => ({ kind: "allow" }));
const post = (name, a, text) => hooks["tools/post-execute"]({ name, agent, arguments: a }, { content: [{ type: "text", text }] }, async () => ({ kind: "accept" }));
let cases = 0, bad = 0;
const check = (label, ok, got) => { cases++; if (!ok) bad++; console.log(`${ok ? "OK  " : "BAD "} ${label.padEnd(60)} ${got}`); };
const notesOf = (d) => JSON.stringify(d?.additionalContexts ?? []);

await pre("skill", { name: "senior-code-craft" });
for (const f of ["C:/p/refs/mochi/sheet.json", "refs/mochi/parts.json", "characters/mochi.json"]) {
  const d = await pre("write", { file_path: f, content: "{}" });
  check(`write ${f} without the skill`, d.kind === "deny" && /character-from-picture/.test(d.reason), d.kind);
}
for (const f of ["src/characters.json", "refs/mochi/front.png", "data/parts.json"]) {
  const d = await pre("write", { file_path: f, content: "{}" });
  check(`write ${f} is not a character file`, d.kind === "allow", d.kind);
}
await pre("skill", { name: "character-from-picture" });
const d = await pre("write", { file_path: "refs/mochi/sheet.json", content: "{}" });
check("write refs/mochi/sheet.json with the skill", d.kind === "allow", d.kind);

const cmd = { command: "node check-part.mjs --character characters/mochi.json --round r --stage head" };
let r = await post("pwsh", cmd, "FAIL [C3 extra] front: head sticks out\nPART head FAIL problems=1");
check("PART head FAIL is read back", /PART head FAIL/.test(notesOf(r)) && /Never start the next part/.test(notesOf(r)), notesOf(r).slice(0, 60));
r = await post("pwsh", cmd, "PART head PASS problems=0 next=hair");
check("PART head PASS is read back", /PART head PASS/.test(notesOf(r)), notesOf(r).slice(0, 60));
r = await post("pwsh", { command: "node check-character.mjs --character characters/mochi.json" }, "CHARACTER FAIL id=mochi stages=7 exports=0 problems=2");
check("CHARACTER FAIL is read back", /not shown as the result/.test(notesOf(r)), notesOf(r).slice(0, 60));
r = await post("pwsh", { command: "node check-character.mjs --character characters/mochi.json" }, "CHARACTER PASS id=mochi stages=7 exports=1 problems=0");
check("CHARACTER PASS asks the owner", /Only their own words are a yes/.test(notesOf(r)), notesOf(r).slice(0, 60));
r = await post("pwsh", { command: "node check-turnaround.mjs --sheet refs/mochi/sheet.json" }, "TURNAROUND FAIL views=4 problems=2");
check("TURNAROUND FAIL is read back", /no approved sheet/.test(notesOf(r)), notesOf(r).slice(0, 60));
r = await post("pwsh", { command: "dir" }, "nothing here");
check("other output has no note", notesOf(r) === "[]", notesOf(r));
// the key store is the harness's own: no command, script or file reaches it
for (const [tool, args, label] of [
  ["pwsh", { command: "Get-Content $HOME/.dsh/.credentials.yaml" }, "a command reading .credentials.yaml"],
  ["write", { file_path: "tmp/probe.mjs", content: "const store = path.join(os.homedir(), '.dsh', '.credentials.yaml');" }, "a script that reads the key store"],
  ["read", { file_path: "C:/Users/x/.dsh/credentials-backup-2026-11-21.yaml" }, "reading a key backup"],
]) {
  const k = await pre(tool, args);
  check(label, k.kind === "deny" && /key store/.test(k.reason), k.kind);
}
{
  const k = await pre("pwsh", { command: "dir credentials" });
  check("a command that only names credentials", k.kind === "allow", k.kind);
}

// the video spec quotes the owner, and a 3D request needs the model
const owner = "pag generate gud ug simple 2d 1 anime character na chibi. unya himoag reference para e create iyang 3d sa blender e provide nya ang resulta nga naka video";
await hooks["agent/pre-step"]({ agent, messages: [{ id: "m1", source: { kind: "user" }, content: [{ type: "text", text: owner }] }, { id: "m2", source: { kind: "user" }, content: [{ type: "text", text: "make a 15 second clip of the logo" }] }] }, async () => {});
const spec = (request, characters) => JSON.stringify({ kind: "media", file: "out.mp4", request, characters });
const report = [{ report: ".work/character/momo/character-report.json", model: "models/momo.blend" }];
let m = await pre("write", { file_path: "out/media-spec.json", content: spec("unya himoag reference para e create iyang 3d sa blender e provide nya ang resulta nga naka video", []) });
check("3D request with no model in the video spec", m.kind === "deny" && /CHARACTER PASS/.test(m.reason), m.kind);
m = await pre("write", { file_path: "out/media-spec.json", content: spec("unya himoag reference para e create iyang 3d sa blender e provide nya ang resulta nga naka video", report) });
check("3D request with the model listed", m.kind === "allow", m.kind);
m = await pre("write", { file_path: "out/media-spec.json", content: spec("show the finished 3D model turning", report) });
check("a request the owner never sent", m.kind === "deny" && /no message from the owner/.test(m.reason), m.kind);
m = await pre("write", { file_path: "out/media-spec.json", content: spec("make a 15 second clip of the logo", []) });
check("a clip with no character", m.kind === "allow", m.kind);
m = await pre("write", { file_path: "out/media-spec.json", content: spec("TODO: the owner's words", []) });
check("a spec still being filled is left to the gate", m.kind === "allow", m.kind);
// a Blender script that builds a character is character work
{
  const fresh = {};
  const pre2 = (name, args) => hooks["tools/pre-execute"]({ name, agent: fresh, arguments: args }, async () => ({ kind: "allow" }));
  await pre2("skill", { name: "motion-and-video" });
  const script = "import bpy, bmesh\ndef build_head():\n    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.4)\n    eye = bpy.data.objects['Eye_L']\n";
  let b = await pre2("write", { file_path: "tmp/build_momo3d.py", content: script });
  check("a Blender character script without the skill", b.kind === "deny" && /one script/.test(b.reason), b.kind);
  b = await pre2("write", { file_path: "tmp/render_title.py", content: "import bpy\nbpy.ops.mesh.primitive_plane_add()\nbpy.ops.render.render(write_still=True)\n" });
  check("a Blender script that builds no character", b.kind === "allow", b.kind);
  await pre2("skill", { name: "character-from-picture" });
  b = await pre2("write", { file_path: "tmp/build_momo3d.py", content: script });
  check("a Blender character script with the skill", b.kind === "allow", b.kind);
}
console.log(`CHARACTER GUARD CASES ${cases} | BAD ${bad}`);
process.exit(bad ? 1 : 0);
