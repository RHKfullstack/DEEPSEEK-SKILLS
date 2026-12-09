# Provenance record - Acme web, link offered as proof

Fixture: expected **FAIL** (exit 1) on `rights.notAUrl` - the client offered a repository link
instead of the instrument, so no licence is on file.

<!-- check-provenance:begin -->
intake_id: acme-2026-12-10-web-rebrand
supplied_by: Jane Rivera <jane@acme.example>
supplied_on: 2026-12-10
supplied_form: git-url
source_ref: https://git.example/acme/web.git@4f2c9a1b8d3e5f60718293a4b5c6d7e8f9012345
source_sha256: NONE
origin: client-owned
rights_instrument: https://git.example/acme/web
rights_instrument_sha256: NONE
licence_spdx: NONE-PROPRIETARY
copyright_holder: Acme Holdings Ltd
permitted_use: modify, rebrand, distribute
work_scope: modify, rebrand
attribution_required: no
attribution_text: NONE
sow_ref: legal/sow-acme.md
sow_sha256: dd3127887678a76c2eb3d56657b0aac33fb3f0b3782c9d3475f6ce4c45c95183
q1_answer: Acme Holdings Ltd says it owns the code and pointed at their own repository.
q2_answer: They sent the repository link and said the licence is visible in the account.
q3_answer: Modify the storefront and rebrand it for the Spring campaign.
re_scope: none
re_scope_on: NONE
re_scope_basis: NONE
contractor_retains_rights: yes
contractor_rights_basis: The Contractor retains ownership of its own tooling and framework code identified in Schedule B.
supplied_roots: src
contractor_roots: contractor
contractor_additions: none
<!-- check-provenance:end -->
