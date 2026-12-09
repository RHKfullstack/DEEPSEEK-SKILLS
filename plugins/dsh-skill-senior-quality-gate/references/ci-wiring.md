# CI wiring - from "the check runs" to "the check blocks"

The gate you built in Phase 2 is a report until a required check points at it. This file is the
exact wiring. Do not reconstruct it from memory; the context string is the part that silently
breaks.

`G4` in the manifest requires `requiredEvidence.ref` to hold the check context **exactly as the
repository reports it**. This page tells you how to read that string instead of guessing it.

## 1. The GitHub Actions job

```yaml
# .github/workflows/quality-gate.yml
name: Quality Gate

on:
  pull_request:
  push:
    branches: [main]

jobs:
  phpstan:
    name: phpstan
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: shivammathur/setup-php@v2
        with:
          php-version: '8.3'
          tools: composer
      - run: composer install --no-interaction --prefer-dist
      # the SAME command recorded in quality-gate.json
      - run: vendor/bin/phpstan analyse --no-progress
      - name: Gate manifest is honest
        shell: pwsh
        run: ./scripts/gate-audit.ps1 -Root .

  eslint:
    name: eslint
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - run: npm ci
      - run: npx eslint .
```

The check context GitHub reports is **`<workflow name> / <job name>`**, which is why both `name:`
keys above are pinned. With this file the contexts are:

```
Quality Gate / phpstan
Quality Gate / eslint
```

Rename either `name:` and the required check silently stops matching - the branch then merges with
red checks and nothing warns you. That is failure mode 1 of this skill, and it is one keystroke away.

## 2. Read the checks the branch actually requires

Settings UI is not evidence. Print the setting:

```bash
# GitHub CLI
gh api repos/OWNER/REPO/branches/main/protection/required_status_checks
```

```bash
# REST, no CLI
curl -sS -H "Authorization: Bearer $TOKEN" \
     -H "Accept: application/vnd.github+json" \
     https://api.github.com/repos/OWNER/REPO/branches/main/protection/required_status_checks
```

The response carries `contexts` (and `checks` with `context` + `app_id`). Copy those strings
verbatim into `requiredEvidence.ref` and into `docs/quality/GATE-EVIDENCE.md`.

`unverified here:` these two calls were **not executed** on the building host - `gh` is not
installed and no token was supplied. The endpoints are documented in GitHub's REST reference for
branch protection; treat the parsing of the response as the step to confirm on the first run.

## 3. Set the required check

```bash
gh api --method PATCH \
  repos/OWNER/REPO/branches/main/protection/required_status_checks \
  -f strict=true \
  -f 'contexts[]=Quality Gate / phpstan' \
  -f 'contexts[]=Quality Gate / eslint'
```

Two things that make this weaker than it looks:

- A **skipped** workflow due to `on.pull_request.paths` filtering does not produce the success the
  branch is waiting for. Prefer no path filter on a job that is required. `unverified here:` the
  exact merge outcome for a skipped-but-required check varies with repository settings and was not
  reproduced; treat the filter as a decision for the owner, not a default.
- A required check on a repository whose default branch is unprotected by a **ruleset** has two
  possible homes for the setting. `gate-audit.ps1` accepts `ruleset` as a
  `requiredEvidence.type` value for that case; it still demands the exact context string.

## 4. pre-commit - the local half

```yaml
# .pre-commit-config.yaml
repos:
  - repo: local
    hooks:
      - id: phpstan
        name: phpstan
        entry: vendor/bin/phpstan analyse --no-progress
        language: system
        pass_filenames: false
        always_run: true
      - id: eslint
        name: eslint
        entry: npx eslint .
        language: system
        pass_filenames: false
        always_run: true
```

Then `pre-commit install`. `pass_filenames: false` matters: a hook that receives only the staged
files runs a different command from CI and reports a different result.

Husky instead of the framework, on Husky >= 9: a `.husky/pre-commit` file whose content is the
command (`npx --no-install lint-staged`). `unverified here:` Husky's file format changed across
major versions; check `npx husky --version` before writing the hook.

## 5. What pre-commit does not buy

`git commit --no-verify` skips every hook. Pre-commit is a courtesy to the author, never the gate.
The wall is the required check, and the only thing that proves the wall exists is the API output in
section 2 - not the YAML.

## 6. Not covered here

GitLab and Bitbucket required-check settings are deliberately absent: their setting names and API
shapes were not verified on this host, and an invented setting name is a wrong fact that would be
copied for years. If the project uses either, read that vendor's documentation and record the
result in `docs/quality/GATE-EVIDENCE.md` under `## Required checks`.
