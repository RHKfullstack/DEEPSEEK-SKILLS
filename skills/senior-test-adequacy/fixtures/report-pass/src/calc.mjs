// Pricing and access rules used as the mutation-probe fixture.
// Every branch is reachable and every mutant below is killable by a boundary test -
// that property is what makes this fixture a PASS case.

export function classify(age) {
  if (age >= 18) return "adult";
  return "minor";
}

export function grade(score) {
  if (score > 90) return "A";
  if (score > 80) return "B";
  return "C";
}

export function discount(total, isMember) {
  if (total > 100 && isMember) return 10;
  if (total > 100 || isMember) return 5;
  return 0;
}

export function access(role) {
  if (role === "admin") return "full";
  if (role === "guest") return "limited";
  return "none";
}

export function tick(enabled) {
  if (enabled === true) return 1;
  return 0;
}
