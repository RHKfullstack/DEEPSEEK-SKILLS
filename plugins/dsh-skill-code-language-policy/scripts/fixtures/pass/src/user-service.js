// Loads one user record and exposes the display name.
export function loadUser(repo, id) {
  const record = repo.find(id);
  if (!record) {
    throw new Error("user not found: " + id);
  }
  return record;
}
