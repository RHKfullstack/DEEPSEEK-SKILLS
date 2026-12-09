// PASS fixture, part 1 of 2: every operator mutant in the pricing/boundary rules is killed.
// The kill comes from a boundary case, not from a second copy of the implementation.

import test from "node:test";
import assert from "node:assert/strict";
import { classify, discount, grade } from "../src/calc.mjs";

test("classify: 17 is a minor", () => assert.equal(classify(17), "minor"));
test("classify: 18 is an adult", () => assert.equal(classify(18), "adult"));

test("grade: 91 is A", () => assert.equal(grade(91), "A"));
test("grade: 90 is B", () => assert.equal(grade(90), "B"));
test("grade: 81 is B", () => assert.equal(grade(81), "B"));
test("grade: 80 is C", () => assert.equal(grade(80), "C"));

test("discount: 150 member is 10", () => assert.equal(discount(150, true), 10));
test("discount: 150 non-member is 5", () => assert.equal(discount(150, false), 5));
test("discount: 50 member is 5", () => assert.equal(discount(50, true), 5));
test("discount: 50 non-member is 0", () => assert.equal(discount(50, false), 0));
test("discount: 100 member is 5", () => assert.equal(discount(100, true), 5));
test("discount: 100 non-member is 0", () => assert.equal(discount(100, false), 0));
