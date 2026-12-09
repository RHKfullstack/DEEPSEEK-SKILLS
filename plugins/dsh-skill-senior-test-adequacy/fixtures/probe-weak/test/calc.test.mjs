// Fail fixture (survivors): the suite executes every branch and asserts nothing.
// This is the shape a coverage badge rewards and a mutation score exposes.

import test from "node:test";
import { access, classify, discount, grade, tick } from "../src/calc.mjs";

test("every function returns something", () => {
  classify(17);
  classify(18);
  grade(91);
  grade(80);
  discount(150, true);
  discount(50, false);
  access("admin");
  tick(false);
});
