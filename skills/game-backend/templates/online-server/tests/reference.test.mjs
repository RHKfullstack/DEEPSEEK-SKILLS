/** Owns node:test integration coverage that runs every cheat scenario against an in-memory reference server. */

import test from "node:test";
import assert from "node:assert/strict";
import { runCheatScenarios } from "./cheat-scenarios.mjs";

test("reference server survives cheat and fault scenarios", async () => {
  const { checks } = await runCheatScenarios({ dbPath: ":memory:", log: () => {} });
  assert.ok(checks.length >= 20, "expected all cheat and fault checks to run");
});
