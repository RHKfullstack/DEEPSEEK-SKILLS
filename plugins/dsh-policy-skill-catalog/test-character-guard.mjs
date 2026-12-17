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
console.log(`CHARACTER GUARD CASES ${cases} | BAD ${bad}`);
process.exit(bad ? 1 : 0);
