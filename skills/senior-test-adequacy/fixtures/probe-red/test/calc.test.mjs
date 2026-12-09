// Fail fixture (baseline red): the suite fails before any mutation, so no kill can be
// attributed to the mutation. The probe must refuse to produce a score.

import test from "node:test";
import assert from "node:assert/strict";
import { classify } from "../src/calc.mjs";

test("classify: 18 is a minor", () => assert.equal(classify(18), "minor"));
