# Provenance record - Northwind maintenance

Fixture: expected **FAIL** (exit 1) on `scope.withinRights` - the vendor licence permits modify
only, the engagement also rebrands, and the record does not hide the gap.

<!-- check-provenance:begin -->
intake_id: northwind-2026-12-10-maintenance
supplied_by: Jane Rivera <jane@acme.example>
supplied_on: 2026-12-10
supplied_form: vendor-handover
source_ref: handover/northwind-storefront-2026-09-02
source_sha256: NONE
origin: vendor-purchased
rights_instrument: legal/vendor-agreement-northwind.md
rights_instrument_sha256: 422d91c513ec298871934a22ef35726a9021f5c0f74c341ce52c0e9692a9c647
licence_spdx: NONE-PROPRIETARY
copyright_holder: Northwind Systems Ltd
permitted_use: modify
work_scope: modify, rebrand
attribution_required: no
attribution_text: NONE
sow_ref: legal/sow-northwind.md
sow_sha256: 6546d7292e0fc34e9e06389be09554d9cab7be124faf33fe9ca943e35ed24193
q1_answer: Acme bought the storefront from Northwind Systems Ltd on 2026-09-02.
q2_answer: The vendor agreement is stored at legal/vendor-agreement-northwind.md.
q3_answer: Modify the storefront and rebrand it for the Acme Spring campaign.
re_scope: none
re_scope_on: NONE
re_scope_basis: NONE
contractor_retains_rights: yes
contractor_rights_basis: The Contractor retains ownership of its own tooling and framework code identified in Schedule B.
supplied_roots: src
contractor_roots: contractor
contractor_additions: none
<!-- check-provenance:end -->
