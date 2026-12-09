---
name: diagram-and-wireframe
description: Use when explaining how something works, agreeing a flow before building it, or drawing a wireframe before UI code. Ships a diagram gate - one stated question per diagram, labelled edges, a node ceiling and a wireframe that carries its empty, loading and error states.
---

# Diagram and Wireframe

A diagram exists to **settle one question**. Not to decorate a doc, not to show you can draw — to
end a disagreement or make a flow unambiguous before anyone writes code. A sentence can be agreed
with while meaning different things; a picture of the same sentence cannot.

So this skill has one required field above all others: **the question the diagram answers**. It is
stored, not implied by a filename, and a script refuses the work until it is a real question.

The gate is `scripts/check-diagrams.mjs` and the register is `diagram-set.json`. Resolve both against
this skill's resource base directory. Nothing below is a suggestion that a paragraph can satisfy.

## What this skill does not own

| Ground | Owner |
|---|---|
| Colour, type, spacing, components, "make it look good" | `ui-design` |
| Design in another medium — print, slides, social, video | `creative-designer` |
| Motion, transitions, recorded demo video | `motion-and-video` |
| Whether the architecture is sound (not what it looks like) | `senior-architecture-review` |
| Where the files live, deletion, cleanup | `organizer` |

This skill owns **one** thing: a text diagram in the repo whose question was written down before it
was drawn. The moment a wireframe gains colour, a shadow or a font, it has stopped being a wireframe
and become `ui-design`'s artefact — the gate fails it as **C18**, not as a style preference.

## Phase 0 — The gate, before anything is drawn

Every diagram lives in a **set**: one `diagram-set.json` beside its sources, registered in it.

```text
docs/diagrams/
├── diagram-set.json          the register — the gate reads only this
├── checkout-flow.mmd         the source, committed
├── authorise-sequence.mmd
├── invoices-wireframe.txt
└── out/                      rendered svg/png; ignored or committed by project policy, never the only copy
```

```bash
node scripts/check-diagrams.mjs docs/diagrams/diagram-set.json
# exit 0 pass · exit 1 findings · exit 2 usage
```

**A diagram that is not registered does not exist.** The gate fails an unregistered source (**C16**)
and fails a registered source that is missing (**C07**). Copy `templates/diagram-set.json`,
`templates/flow.mmd`, `templates/sequence.mmd`, `templates/wireframe.txt`; the templates carry
`TODO`/`<...>` on purpose, so they fail until they are filled.

## Phase 1 — The question picks the artifact

Write the question first, in one sentence, ending in one `?`, 5 to 24 words. It must name what is
**undecided** — "Does the refund go back through the provider or the ledger first?" — not the system
("Checkout flow"). Then:

| The question is about | `kind` | Formats the gate can audit |
|---|---|---|
| what a screen looks like, structure only | `wireframe` | `ascii` |
| how a process moves, step by step | `flowchart` | `mermaid`, `dot`, `d2` |
| who calls whom, in what order | `sequence` | `mermaid`, `plantuml` |
| what data exists and how it relates | `erd` | `mermaid`, `dot` |
| what states it can be in | `state` | `mermaid`, `plantuml` |
| how the system is split, one C4 level per set | `c4-context`, `c4-container`, `c4-deployment` | `mermaid`, `d2` |
| what the types are and how they inherit | `class` | `mermaid`, `plantuml` |

That matrix is the whole supported set — a pair outside it is refused by **C06**. It is also the rule
that killed Excalidraw and draw.io from this skill: their sources are opaque scene JSON and compressed
mxGraph, so a reviewer cannot read the diff without the app. Use them privately if you like; the
**committed** artefact must be one of the formats above.

**One question, one diagram.** If the answer needs two verbs for the same pair of boxes, or a
ten-item legend, it is two diagrams. The gate enforces this with C04 (one question), C11 (≤ 9 nodes)
and C15 (no two diagrams ask the same thing).

## Phase 2 — The source carries its own question

Every source starts with a header, in **that format's own comment token**, repeating the question
verbatim. The gate compares it against the register line by line (**C05**) — a header that drifts from
the register is a failed gate, not a cosmetic detail.

| format | token | first lines |
|---|---|---|
| mermaid | `%%` | `%% question: <exact question>` · `%% owner: <name>  updated: YYYY-MM-DD` |
| dot | `//` | `// question: <exact question>` |
| d2 | `#` | `# question: <exact question>` |
| plantuml | `'` | `' question: <exact question>` |
| ascii | none | `question: <exact question>` as the first line |

Then the rules the gate actually applies to the source:

- **Boxes are nouns, arrows are verbs.** Every edge carries a label — C12, per format. `A --> B` is a
  failed diagram, not a terse one.
- **At most nine nodes** — C11 counts them and prints the count. Over budget: split by layer, by
  actor, or by transaction boundary. Never shrink the labels to fit.
- **A legend whenever a shape, colour or border means anything** — C10. `legend: "none"` is a claim
  the gate accepts only when the source carries no styling and the kind is not `wireframe`/`c4-*`.
- **Name the file after the question**, and keep the question out of the filename's job: the filename
  is a slug (`checkout-flow`), the question is a sentence in the register.

## Phase 3 — Render, present, and say which

Rendering is a **recorded value**, never a silent skip. Fill `presented` with one of:
`rendered-svg`, `rendered-png`, `source-inline`, `ascii-block`.

```bash
# mermaid — package resolves to 12.2.0 from this host (npm view @mermaid-js/mermaid-cli version)
npx @mermaid-js/mermaid-cli -i docs/diagrams/checkout-flow.mmd -o docs/diagrams/out/checkout-flow.svg
# graphviz — install: winget install --id Graphviz.Graphviz
dot -Tsvg docs/diagrams/graph.dot -o docs/diagrams/out/graph.svg
# d2 — install: winget install --id Terrastruct.D2
d2 docs/diagrams/system-context.d2 docs/diagrams/out/system-context.svg
# plantuml — no first-party winget package exists (verified negative); use the official jar
java -jar plantuml.jar -tsvg docs/diagrams/authorise-sequence.puml
```

**Verified on this host 2026-12-10:** `mmdc`, `d2`, `dot` and `plantuml` are all **MISSING**. The
package ids above were confirmed with `winget show`; the invocation flags were **not** run here, so
treat the flags as documented form, not as proof.

- Rendered → `presented: "rendered-svg"` **and** `rendered: "out/…svg"`; C19 fails a claimed file that
  does not exist (**C09**).
- Not rendered → `presented: "source-inline"` **and** `render_note` naming the missing tool or pasting
  the renderer's error (**C19**), plus the source in a fenced block in the reply, **labelled as not
  rendered**. The note is what makes this a decision instead of a loophole.
- ASCII wireframe → `presented: "ascii-block"`, `render: "none"`.

Never describe a diagram you did not produce. If the renderer is missing and the owner wants an image,
that is a stop, not a paragraph.

## Phase 4 — Wireframe discipline, before any UI code

A wireframe answers **structure**, not taste. It is deliberately plain, and the gate checks the
plainness.

- **Boxes and labels only** — C18 fails `fill:`, `classDef`, `stroke:`, `font-family`, `border-radius`,
  `box-shadow`, hex colours, gradients, `skinparam`. If you need those, the artefact is a styled mock
  and `ui-design` owns it.
- **All three states drawn, in the file** — C13 requires `empty`, `loading` and `error` in both the
  `states` field and the source, each as its own labelled row (`empty: …`). The happy path alone is a
  failed wireframe.
- **One primary action, marked, and named in the register** — C14 requires `primary_action` and
  requires its label to appear in the source as `[label]`.
- **Approved before the first line of UI code** — `status: "agreed"` requires `approved_by` (C19). No
  approval, no `agreed`, no UI code; `live-preview-gate` starts after this, not before.

```text
question: What does the invoices list show when the owner has no invoices yet?
primary:  [New invoice]
┌───────────────────────────────────────────────┐
│ Invoices                       [New invoice]  │
├───────────────────────────────────────────────┤
│ #1042  Acme Ltd      ₱12,400   Overdue        │
├───────────────────────────────────────────────┤
│ empty:   "No invoices yet — create the first" │
│ loading: 5 skeleton rows, header stays fixed  │
│ error:   "Could not load — retry"             │
└───────────────────────────────────────────────┘
```

## Phase 5 — The diagram as the instruction

For "how it works" documentation, the diagram plus a numbered walkthrough beats three paragraphs. The
numbers refer to nodes, so give the nodes **stable ids** in the source (`api`, `provider`, `webhook`)
and number by id, not by position — a redraw that reorders the picture must not renumber the prose.

**EVIDENCE:** the walkthrough is in the same commit as the source, and its node ids come from a command
you can paste:

```bash
grep -oE '[A-Za-z_][A-Za-z0-9_-]*[[:space:]]*[\[({]' docs/diagrams/checkout-flow.mmd \
  | tr -d ' [({' | sort -u
# Client  API  Provider  Order  Queue

# Windows: same output (verified on this host against the 5-node and 10-node fixtures)
Select-String -Path docs\diagrams\checkout-flow.mmd -Pattern '([A-Za-z_][\w-]*)\s*[\[\(\{]' -AllMatches |
  ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
```

Every id that command prints must appear in the walkthrough — an id in the picture the prose never
mentions is a node the reader cannot place. The command lists **labelled** nodes; compare its count
with the `nodes` column the gate printed, and when they differ, the missing ones were declared bare
(`A --> B`) and still need a line in the prose.

## Phase 6 — Run the gate and paste its output

```bash
node scripts/check-diagrams.mjs docs/diagrams/diagram-set.json
```

The gate runs 19 checks: C01 schema · C02 required fields · C03 placeholder refusal · C04 one question
· C05 source carries the question · C06 kind↔format · C07 source resolution · C08 date · C09 render
honesty · C10 legend · C11 node budget · C12 edge labels · C13 wireframe states · C14 primary action ·
C15 duplicate questions · C16 orphan sources · C17 `settles`/`status` · C18 wireframe styling ·
C19 approval and presentation.

**What it does not prove, stated so nobody over-trusts it:** it is a structural lint of a documented
subset, not a full parser — only the renderer proves the renderer accepts the file; node counts are
derived and printed so you can argue with them; C12 is skipped by design for `class` diagrams (the
arrowhead is the verb) and for `ascii`.

## Stop conditions

Stop and say so — do not guess, and do not draw around it:

1. **The owner cannot state the question in one sentence.** Stop. Ask for the decision, not the design.
2. **Two owners disagree about the same flow.** Stop: put both readings in `settles`, leave `status:
   "draft"`, and make the disagreement the deliverable. Never average two flows into one picture.
3. **C11 — over nine nodes.** Stop and split. Never shrink labels to fit.
4. **C12 — an edge with no verb.** Stop. You do not yet know what the arrow means; ask.
5. **C18 — styling in a wireframe.** Stop. Either strip it back to structure or hand the task to
   `ui-design`; do not ship a half-styled mock under the name "wireframe".
6. **C15/C16 — the question is already answered, or a source is unregistered.** Stop and update the
   existing record (`status: "superseded"` + `superseded_by`) instead of adding a near-duplicate.
7. **No renderer and an image is required.** Stop, name the missing tool with its install command, and
   ask. A described diagram is not a diagram.

## Anti-default

| The default a lazy agent ships | What this skill requires instead | Checked by |
|---|---|---|
| A prose paragraph called "the architecture" | a registered `c4-container` diagram | C01/C02 |
| A diagram titled after the system ("Checkout") | one question, 5–24 words, ending `?` | C04 |
| A question that exists only in the chat | the same question verbatim in the source header | C05 |
| `A --> B` with no verb | every edge labelled | C12 |
| One giant diagram | ≤ nine nodes, split by layer/actor/boundary | C11 |
| A PNG with no source | a committed text source + a recorded `presented` | C07, C19 |
| "Renderer missing" used as a silent escape | `presented: source-inline` + `render_note` + a labelled fenced block | C19 |
| A wireframe with the happy path only | `empty`, `loading`, `error` drawn in the file | C13 |
| A styled mock called a wireframe | no styling tokens; styled work is `ui-design` | C18 |
| "Approved" as the agent's recollection | `approved_by` in the register before `status: agreed` | C19 |
| An old diagram left beside the new one | `superseded` + `superseded_by`, or the file is deleted | C15/C17 |

## Definition of done

Each line has a command, not an adjective:

1. `node scripts/check-diagrams.mjs docs/diagrams/diagram-set.json` → **exit 0**.
2. `git ls-files docs/diagrams` → every source the set names, and the set itself, are tracked.
3. The reply shows the rendered image, **or** the source in a fenced block with `presented` and
   `render_note` explaining which — never a diagram described from memory.
4. Wireframe before UI code: `status: "agreed"` and `approved_by` are set, and C13 passed.
5. No `TODO`/`<...>` survives in the set — C03 would have refused it.

## Failure modes this replaced

- **Prose instead of a diagram** — agreed with, misunderstood, rebuilt. Now: no record, no diagram.
- **The question that was never asked** — a file called `checkout-flow.mmd` answered three different
  questions and nobody noticed which part was wrong. Now C04/C05/C15.
- **PNG only** — nobody can edit it, so it goes stale immediately. Now C07/C19.
- **Unlabeled arrows** — the reader invents the verb and the code follows the invention. Now C12.
- **The happy-path wireframe** — the empty and error states ship undesigned. Now C13.

## Sources

- `mermaid`, `D2`, `Graphviz DOT`, `PlantUML` — the four text formats the gate audits; the `ascii`
  wireframe is its own format because a terminal and a chat message render it without a toolchain.
- `C4 model` — the context/container/deployment split used for `kind: c4-*`.
- The gate's thresholds (nine nodes, 5–24 word question, three wireframe states) are **house
  conventions of this skill**, chosen so the checks can fail. They are not external standards.
- Package and install facts asserted above were observed on 2026-12-10 with `Get-Command`,
  `npm view @mermaid-js/mermaid-cli version` (`12.2.0`), `winget show --id Graphviz.Graphviz`
  (`Found`), `winget show --id Terrastruct.D2` (`Found`) and `winget show --id JGraph.PlantUML`
  (`No package found`). Anything not observed that way is marked *unverified* in place.
