// PASS fixture, part 2 of 2. Separate file so the fixture has a real order-variant run:
// the two files can be handed to the runner in reversed order and must both stay green.

import test from "node:test";
import assert from "node:assert/strict";
import { access, tick } from "../src/calc.mjs";

test("access: admin", () => assert.equal(access("admin"), "full"));
test("access: guest", () => assert.equal(access("guest"), "limited"));
test("access: other", () => assert.equal(access("other"), "none"));

test("tick: true is 1", () => assert.equal(tick(true), 1));
test("tick: false is 0", () => assert.equal(tick(false), 0));
