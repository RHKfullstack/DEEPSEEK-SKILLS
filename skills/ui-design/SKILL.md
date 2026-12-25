---
name: ui-design
description: "Use whenever creating pages or components, when the UI looks bad, cheap or \"AI-looking\", or before declaring a UI task done. Ships a record gate - tokens, computed WCAG contrast, type and spacing scales, the state matrix, tap targets and real screenshot bytes."
---

# UI Design

Models ship "AI-looking" UI because they optimise for *completion*: every element exists, nothing
is decided. This skill replaces taste-by-default with three artifacts — a **record** that holds the
decisions, a **gate** that proves the measurable half, and a **rubric** that names the half only a
person can answer. A page that looks like the default now fails with a list of what to change.

Three rules carry the upgrade. Everything else is detail.

1. **A default page fails.** `node scripts/check-ui-record.mjs <record>` reads the real stylesheet,
   the real token file and the real PNG bytes. Raw hex outside the tokens, a `13px`, eight type
   sizes, seven identical bordered cards, `outline: none`, `confirm()`, lorem ipsum, a missing state
   and a blank screenshot are each a named failure with a file, a line and a fix.
2. **A claim the source contradicts fails.** `outlineCardDefault: false` is cross-checked against
   the CSS: the gate counts every block with a border *and* a radius *and* a background and fails
   above the budget. You cannot assert a surface language the code does not have.
3. **Taste is not asserted.** Fourteen rubric items. Six are computed by the gate and your verdict
   must agree with it. Three can never be `accepted-fail`. Every answered item needs a file that
   exists or a number attached to a metric.

## What this skill owns — and what it points at

| Ground | Owner | What this skill does instead |
|---|---|---|
| A web page or web app — layout, tokens, states, the visual pass | **this skill** | — |
| Building the app itself: spec, data store, screens that work, flows, the `check-app` gate | `webapp-build` | decides how the screens look; `webapp-build` proves they work |
| Any other visual medium (print, slides, social, desktop, mobile) | `creative-designer` | hands over the brand, type and colour decisions as tokens; never re-derives another medium's layout |
| An icon set of three or more icons | `icon-design` | checks only that the chosen family sits consistently inside the artifact |
| A wireframe, flow or diagram | `diagram-and-wireframe` | — |
| Transitions, video, GIFs | `motion-and-video` | `120/200/320` timings belong here; export mechanics belong there |
| The preview the owner approves before production | `live-preview-gate` | this skill produces the shot and the gate report; that one runs the loop |
| Component implementation, state ownership, bundle budget | `senior-frontend-engineering` | this skill decides what the component *is* |
| Auth, uploads, rendered HTML | `senior-app-security` | — |
| Where a file goes | `organizer` | screenshots to `.work/<run>/raw/`, reports to `logs/` |

**Paths.** Every `scripts/` and `templates/` path below resolves against this skill's base
directory, which the loader reports.

## The four artifacts

1. **`ui-record.json`** — copy `templates/ui-record.json`. Every `null` in it is a decision you have
   not made. It holds the brief, the references, the system (tokens, surface language, signature),
   one object per screen, the source-scan roots, the rubric answers, the hand-off and the decisions.
2. **The real screenshots** — `1440×900` and `390×844` per screen, saved under
   `.work/<run>/raw/<surface>-1440.png`. A screenshot is a file with bytes the gate parses; a path
   in a sentence is not a screenshot.
3. **`tokens.css`** — copied from `templates/tokens.css` and wired into the entry point *before* the
   first component (§2). The record's `system.tokensFile` points at it, and every colour the record
   declares must be found in it.
4. **`gate-report.txt`** — the checker's stdout, saved. The reply carries the block from
   `templates/gate-report.md`, filled from that output and nothing else.

**Where they live.** The deliverable path the owner named is the deliverable. If they named none,
the run sink `.work/<YYYY-MM-DD>-<slug>/out/ui/`, with the gate output under `logs/`. A record that
exists only in the chat is not an artifact.

**Write the record's `brief` and `system` before the first component.** If they only appear after
the build, they describe what you made instead of driving it.

## The loop — six steps, in this order

| Step | Do | Produces |
|---|---|---|
| 1 Decide | Brief, references, surface language, signature decision | `brief.*`, `references[]`, `system.*` in the record |
| 2 Tokenise | Copy `templates/tokens.css`, replace the palette with the brand's, wire it in | `tokens.css`, `system.colour`, `system.contrastPairs` |
| 3 Build | Compose against the tokens and the state matrix | the page, and one `screens[]` entry |
| 4 Shoot | `1440×900` and `390×844`, saved to the sink `raw/` | `screens[].shots[]` |
| 5 Gate | `node scripts/check-ui-record.mjs <record>` | `gate-report.txt` |
| 6 Critique | Walk the fourteen rubric items **against the shot**, not from memory | `critique.items[]` |

Then fix the smallest failing thing and re-run. Stop when the gate exits `0` **and** no rubric item
is `fail`. Report done only after that, quoting the ratios and counts the gate printed.

**Show the screenshot inline in the reply, not just its path.** A preview the owner has to go find
is not a preview. A report that names `.work/.../shot.png` and never displays it has done the work
and hidden the result.

## 1. Before writing any markup

1. **Find the tokens.** `tokens.css`, `theme.css`, `tailwind.config.*`, `:root { --… }`, a
   design-system folder. Read them.
2. **If there are none, create one first** from `templates/tokens.css` and wire it into the entry
   point. Do not style a component before the token file exists — this is the step that makes the
   output consistent instead of random, and the gate cannot check a palette it cannot read.
3. **Identify the component library.** Tailwind + shadcn/ui, MUI, Chakra, Bootstrap, Blade
   components — whatever is installed. Use it. If none is installed and dependencies are not
   forbidden, prefer Tailwind + shadcn/ui for React, or hand-authored primitives driven by the
   tokens for server-rendered stacks.
4. **Get one reference.** A screenshot of a screen whose quality bar the owner wants matched, or one
   concrete public product in the same category. Read it with the eight rows below, then match its
   *spacing and type rhythm*, not its brand.
5. **Count the surfaces.** List the screens and states you will build. "A dashboard" includes the
   empty, loading and error dashboards — not just the happy path with fake data.

### Reading any reference — the eight rows

A reference is read the same way every time. `references[].borrow` must name at least one of these
rows; a borrow of "premium feel" is rejected by the gate.

| Row | The question to answer |
|---|---|
| `measure` | one reading column, or lines that run the full width? |
| `surfaces` | is anything outlined, and does every container share one treatment? |
| `weight` | how many things are heavy, and does that match what matters? |
| `first-visual` | does the product appear before the prose, or after it? |
| `type` | how many sizes, and does the hierarchy survive a squint? |
| `bands` | how many background steps, and does each one mean something? |
| `signature` | the one thing a competitor would not accidentally copy |
| `restraint` | what is deliberately absent — cards, shadows, icons, colour? |

## 1b. The direction decision — the outline card is not a design

**The default this pack keeps producing: a white card, a 1px neutral border, a 16px radius,
repeated for every object on the screen.** It needs no decision — any model can emit
`border: 1px solid #e5e7eb; border-radius: 16px`. When every surface is outlined the same way,
nothing on the page carries more weight than anything else.

So the surface language is **decided once, written in the record, and applied to every container**:

| Direction (`system.surfaceLanguage.choice`) | The container is | What it needs | Fails when |
|---|---|---|---|
| `tinted` | a surface colour step, no border, no shadow | a 3-step tinted neutral ramp | the ramp is too subtle to see |
| `elevation` | a shadow only, no border | tinted shadows, two lower levels at most | the shadow sits on a bordered card |
| `hairline` | a 1px border in a *tinted* neutral, on a tinted background | a border token that is not `#e5e7eb` | it is the same border on white |
| `borderless` | no container — spacing and type do the grouping | real hierarchy and generous rhythm | the grouping becomes unreadable |
| `editorial` | an asymmetric background change, or one accent panel per view | layout confidence | it becomes decoration without meaning |

- **Exactly one direction per project.** Two surface languages on one screen is the
  "outlined *and* shadowed" mess that reads as assembled rather than designed.
- **The gate enforces the claim.** `system.outlineCardDefault` must be `false`; the gate then counts
  bordered+rounded+background blocks and fails above `system.outlineCardBudget` — `4` by default, or
  `12` when the direction is `hairline` and the field is not set, because there the border *is* the
  language.
- **A border may not rescue an unclear grouping.** A hairline used as the chosen treatment is fine;
  a border added to make a vague grouping legible is not.

### The signature decision

Tokens make a page *correct*. One deliberate decision makes it *designed*, and it has to be specific
to this product rather than inherited from a library. `system.signatureDecision.kind` is one of:
`type-pairing`, `accent-role`, `grid-break`, `icon-family`, `owned-surface`.

**One, not five.** Three signature moves cancel each other and read as noise.

### The cover test

Cover the logo. **Could this screen be any product?** If yes, there is no direction — go back to the
table. A screen that survives the cover test has at least one thing a competitor would not
accidentally copy.

## 2. Tokens — the actual values

`templates/tokens.css` ships these. Replace the palette with the brand's; do not invent a fourth
scale.

**Spacing (4px base):** `4 8 12 16 24 32 48 64 96`. Gaps and padding come from this set only.
Default section padding 24–32; card padding 20–24; never below 16 inside a card.

**Type scale (1.25):** `12 14 16 20 25 31 39 49`. Body 16, UI labels 14, captions 12. **At most 4
sizes on one screen**, and the largest is at least `1.5×` the smallest — four sizes within two
pixels of each other is not a hierarchy.

**Display and body never resolve to the same family:** `--font-display` carries its own real stack
(a display face visibly unlike the body face) and is only a starting point the project's design
direction replaces - a heading set in the body face is a default, not a decision.

**Line height:** body `1.5`, UI `1.25`, headings `1.15`. Never `1` on wrapped text.

**Weight:** `400` body, `500` labels and buttons, `600` headings. Avoid `700+` except one hero line;
avoid `300` below 20px.

**Radius:** `sm 6`, `md 10`, `lg 16`, `full 999`. One family — at most **three** values below 100px.
Controls at `md`, cards at `lg`. **Never mix unrelated radii** (`4px` inputs with `12px` cards is
the tell).

**Elevation (3 levels max):** `sm 0 1px 2px`, `md 0 4px 12px`, `lg 0 12px 32px`, tinted by the
background hue, never pure black. A flat surface gets **neither a shadow nor a border by default** —
§1b decides which, and it is one, applied everywhere.

**Color roles (not hex names):** `bg`, `surface`, `surface2`, `border`, `borderStrong`, `text`,
`textMuted`, `accent`, `accentContrast`, `success`, `warning`, `danger`. One accent. Neutrals are
*tinted* (a hint of the accent hue) — pure `#000`/`#fff` and pure greys fail the gate.

**Dark mode:** never invert. Re-derive: surfaces get lighter as they come forward, text drops off
pure white, borders lose contrast. `system.darkMode` is `derived` or `not-supported`; `derived`
requires a dark block in the token file.

## 3. Layout and hierarchy

- **8pt rhythm.** Vertical spacing between blocks is a multiple of 8; inside components, 4 is allowed.
- **Section breathing room ≥ 24px** (`screens[].sectionGapPx`) — `gap: 4px` everywhere is the cheap tell.
- **One primary action per view.** Secondary actions are quiet; destructive ones are never adjacent
  to the primary.
- **Hierarchy order is size → weight → color → space.** Never colour alone to separate two items at
  the same level.
- **Prose measure:** 60–75 characters (`max-width: 65ch`). Reading column max `720px`; app content
  max `1200–1280px`.
- **Alignment:** left-aligned text for anything longer than a headline. Centred text is for heroes
  and empty states only.
- **Density:** a card with fewer than three pieces of information is a line of text. **Never nest cards.**
- **Skeletons over layout shift:** reserve space for async content.

## 4. Components — the state matrix

Every component declares a `kind`, a `probe` (a selector that must exist in the source) and its
states. The gate owes each kind this set and fails the missing ones by name:

| `kind` | States it must ship |
|---|---|
| `action` (button) | `default`, `hover`, `active`, `focus-visible`, `disabled`, `loading` |
| `control` (link, tab, toggle) | `default`, `hover`, `active`, `focus-visible`, `disabled` |
| `field` (input, select, textarea) | `default`, `hover`, `focus-visible`, `disabled`, `error` |
| `surface` (table, list, dashboard) | `default`, `loading`, `empty`, `error` |

| State | Requirement |
|---|---|
| default | token-driven, no ad-hoc overrides |
| hover | surface or border shift, no layout movement |
| active | 1px press translate or darker surface |
| focus-visible | 2px ring + 2px offset, accent coloured. **Never `outline: none` without a visible replacement.** |
| disabled | 40–50% opacity, `pointer-events: none`, `aria-disabled` |
| loading | skeleton for content, inline spinner only for actions under ~1s, label swaps without width jump |
| empty | says what would be here, why it is empty, and offers exactly one action |
| error | human sentence + retry, never a raw stack trace or `Error: undefined` |

If `screens[].dataSurface` is `true`, the page must declare `loading`, `empty` and `error` somewhere.

Fives rule for forms: label above input (not placeholder-as-label), helper text below, error
replaces the helper and is `aria-describedby`-linked, required marked in the label not by `*`
alone, and the submit button reflects pending state.

**Give every touch control an explicit `min-height` (and `min-width`) of at least `44px`.** The gate
measures the number out of the real stylesheet — it cannot measure a target sized by padding
alone, so the declaration is also what makes the target auditable.

## 4b. Never ship the platform default

A browser control is not a design — it is the absence of one, and the fastest way for a finished
page to read as a prototype.

**The test:** does the platform own this surface, or does the product? The platform owns the OS file
picker in a desktop build and the share sheet on mobile. The product owns confirmation, feedback,
selection, validation, navigation, and every empty state. On a surface the product owns, the browser
default is a defect.

| Never ship | Ship instead |
|---|---|
| `window.confirm()` before a destructive action | the project's modal, naming the object, destructive-styled primary, cancel focused by default |
| `window.alert()` / `window.prompt()` | an inline message or a toast; a form for input |
| `<select>` with browser chrome | the project's own listbox: a `role="combobox"` button that opens a `role="listbox"` styled from tokens. A native select is never shipped, styled or not - `appearance: none` changes the closed box and nothing else, the open menu is the operating system's |
| unstyled `<input type="date">` / `type="file"` | the project's styled trigger and drop zone; a native date/time/colour picker is a platform affordance and may stay, but the field around it is ours |
| native validation bubbles as the only error UI | inline error text tied by `aria-describedby`; the bubble is a fallback |
| `title=""` as a tooltip | the project's tooltip |
| a library toast with its default theme | the project's toast: same radius, shadow, type, placement |
| unstyled `<dialog>` | the project's modal, with focus trap, Escape, and scroll lock |
| default scrollbars inside a designed panel | a styled scrollbar, or no scroll container |

**Before building any interactive surface, inventory the project's components** (`components/`,
`ui/`, a design-system folder, the framework's kit). If one exists, use it — a second modal in one
project is a defect. If none exists, build it from the §2 tokens and add it to the shared set;
never inline a one-off in one page. `confirm()`, `alert()` and `prompt()` are detected by the gate.

## 5. The rejection list — any hit is a fail

Items marked **(gate)** are detected by a source scan or a computation; the rest are rubric items.

- Purple→blue (or any) gradient used as the default surface treatment. **(gate: a surface language of `gradient` is rejected)**
- Emoji standing in for icons. **(gate)**
- Everything centred.
- Mixed radii and mixed grays. **(gate: radii family, tinted neutrals)**
- Drop shadows on flat cards that also have borders. **(gate)**
- Body text below 14px, or captions below 12px. **(gate)**
- Three font families, or a display font used for body copy. **(gate)**
- Placeholder text as the only label.
- Uniform visual weight: no clear h1/h2/body/caption distinction. **(gate: hierarchy ratio)**
- Cramped: no 24px+ breathing room between sections. **(gate)**
- `border: 1px solid #e5e7eb` on every container. **(gate: outline-card count)**
- The outline-card default repeated (§1b). **(gate)**
- No named direction, no signature decision. **(gate: `surfaceLanguage`, `signatureDecision`)**
- Multiple competing CTA styles in one viewport.
- Icon-only buttons with no `aria-label` and no tooltip.
- Fake data in a demo meant to look finished — `Lorem ipsum`, `John Doe`, `$1,234.56`. **(gate)**
- A `confirm()`, `alert()` or `prompt()` anywhere in the diff. **(gate)**
- A native `<select>` anywhere in a shipped screen, styled or not: it opens the browser/OS menu, and no stylesheet reaches that menu. Date, time, colour and file inputs are a platform affordance and are allowed, provided the field around them is styled.
- Two different modals, or two toast styles, in one project.

## 6. The gate

```
node scripts/check-ui-record.mjs <ui-record.json> [--json] [--quiet]
node scripts/check-ui-record.mjs --rubric
```

Exit codes: `0` pass · `1` fail · `2` blocked by a stop condition · `3` usage or IO error.

**What it proves.** The record is complete and free of placeholders; the declared colours exist in
the real token file; the neutrals are tinted, not pure greys; every contrast pair is above its WCAG
floor **computed from the declared hex pairs**; every type size, space and radius is a member of the
declared scales; the type ceiling and the hierarchy ratio; the radius family; the font count and the
licensing flag; the surface language is one of the five and `outlineCardDefault` is `false`; the
signature decision has a kind and a statement that is not an adjective; each screen's screenshots
**exist, are valid PNGs, are the declared size at the declared dpr, and are not blank** (the gate
decodes the pixels); each component's states are declared **and each state's probe is found in the
real source**; each tap target is measured out of the real stylesheet and meets the floor; no raw
hex or colour function outside the token file; no off-scale `font-size`, `border-radius`, padding,
margin or gap; no `outline: none` without a `:focus-visible` in the same file; no
`confirm`/`alert`/`prompt`; no emoji in UI source; no lorem ipsum or fake names; no `filter: invert`;
the font-family count; the outline-card count against the budget; no container with both a border
and a shadow; every rubric item answered with an existing file or a countable number; the computed
items agree with the gate; `critique.ranAgainst` is one of the screenshots; at least three decisions
with rejected options.

**What it cannot prove.** Whether the focal point is the right one. Whether the hierarchy reads at a
squint. Whether the alignment is optically true. Whether the reference was read or browsed. Whether
the screenshot is of the page you think it is. Whether a measured tap target is the one the user
hits. Whether a font licence actually exists (the record asserts it). Whether the record was written
before the build or backwards from it. Whether anyone will want the result. That is the rubric —
answered by the designer, audited by a person. **A pass is not a verdict on taste, and this skill
never claims one.**

**Iterate, do not negotiate.** Fix the smallest failing thing and re-run. Never edit the record to
weaken a decision just to reach exit 0 — the JSON is the decision, not the target. If a threshold is
genuinely wrong for this product, change the declared value and say why in `decisions`; if the value
is a floor the gate owns (contrast, tap target, type floor), it is not negotiable.

The gate ships with its own proof: `node scripts/selftest.mjs` runs every fixture and prints the
exit code it produced - 11 cases as of 2026-12-11.

| Fixture | Exit | What it proves |
|---|---|---|
| `scripts/fixtures/pass` | 0 | a decided page passes |
| `scripts/fixtures/pass-choicefield` | 0 | a designed `role="combobox"` listbox is accepted |
| `templates/ui-record.json` | 1 | the shipped template is not a passing artifact |
| `scripts/fixtures/fail-default-output` | 1 | the generic page fails on 20+ named findings |
| `scripts/fixtures/fail-native-select` | 1 | a bare `<select>` fails `platform-controls`, naming the line |
| `scripts/fixtures/fail-contrast` | 1 | grey-on-grey is caught by computation, not by eye |
| `scripts/fixtures/fail-asserted-only` | 1 | a record that claims taste it does not have is refused |
| `scripts/fixtures/fail-blocked` | 2 | a stop condition reports blocked, never done |

The fixtures are proof, not templates. `scripts/fixtures/make-shots.mjs` builds their PNGs with no
image library and no browser, so the screenshot checks are exercised on real bytes.

## 7. The judgement rubric

`node scripts/check-ui-record.mjs --rubric` prints this. **gate** items are computed and your verdict
must agree with the gate's; **you** items are answered with a file that exists or a countable number.

| Item | Source | What must be true |
|---|---|---|
| `tokens-only` | gate | every colour, size and space resolves to a token |
| `one-surface-language` | you | one direction visible on every container; no outline-card repetition |
| `signature-decision` | you | cover the logo and the artifact is still identifiable |
| `cover-test` | you | could this screen be any product? if yes, it has no direction |
| `type-hierarchy` | gate | at most four sizes, ratio ≥ 1.5, readable at a squint |
| `contrast` | gate | 4.5 body, 3.0 large text and control boundaries |
| `state-coverage` | gate | every component owes its kind's states; page has empty/loading/error |
| `keyboard-order` | you | tab order follows reading order; every focusable shows a ring |
| `rhythm` | you | section breathing room ≥ 24px, one spacing scale |
| `mobile-390` | you | at 390px: no horizontal scroll, targets ≥ 44, nothing clipped |
| `one-primary-action` | you | exactly one primary action per view |
| `real-content` | gate | no lorem ipsum, no fake names |
| `platform-controls` | gate | no `confirm`/`alert`/`prompt`, no unstyled native control |
| `dark-mode` | you | re-derived, never inverted (`n/a` when the product has one theme) |

**Evidence rule.** Every answered item carries at least one of: `{kind:"file", path}` pointing at a
real file, or `{kind:"count", metric, value}` with a number attached (`4 distinct type sizes`,
`48px section gap`, `9 focusables with a ring`). "Looks clean", "modern feel", "reads well" are not
evidence: the gate rejects the words and so does the reviewer.

**Accepted fails.** A failed item is fixed, or recorded as `accepted-fail` with a reason — at most
**two**, and never for `one-surface-language`, `signature-decision` or `cover-test`. An accepted fail
appears in the report even when everything else passes. More than two is a failed review, not an
accepted risk.

## 8. Stop conditions

Stop, set `status: "blocked"`, name the condition in `stopConditionsHit` and `blockedReason`, and
report the work as **blocked, never as done**. The gate exits `2`. A `blocked` record with an empty
`blockedReason` is malformed, not blocked, and the gate exits `3` until you say why.

1. **S1 — two primary jobs.** Split the page or ask the owner which ships first. Do not average them.
2. **S2 — the tokens do not exist and the project forbids new files.** Cite the conflict; do not
   silently hardcode a palette.
3. **S3 — no browser or screenshot tool is available.** Do not claim a render you did not produce.
   Say what is blocked and hand over the record with the shots missing.
4. **S4 — the brand colour or logo is unknown.** Do not invent one and do not sample a colour from
   a screenshot.
5. **S5 — the font is unlicensed or not embeddable.** Never substitute silently; the design changes.
6. **S6 — the real page cannot be reached** (login, build broken, service down). A screenshot of a
   placeholder document is not a screenshot of the page.
7. **S7 — a state cannot exist yet** (no async layer, no error path in the API). Say which state is
   unrepresentable and why; do not fake it with static markup.
8. **S8 — a rubric failure changes the brief.** If the fix moves the primary job, stop and re-brief;
   do not silently redesign the message.

## 9. Kill the default

The rejection list in §5 names the tells; this table names the *structural* defaults — the ones a
model ships without deciding anything — and the check that refuses each one.

| The default an unassisted model ships | Caught by |
|---|---|
| White card + 1px `#e5e7eb` border + one radius on every object | gate: outline-card count vs budget, plus the `outlineCardDefault` cross-check |
| Pure `#fff` background, pure `#000` text, five near-identical greys | gate: tinted-neutral rule + three semantic neutral roles |
| Eight type sizes because each component "looked better" alone | gate: type ceiling + hierarchy ratio + off-scale `font-size` scan |
| `13px` and `18px` spacing that "looked right" | gate: spacing-scale membership |
| A button with only a default state, a table with only a happy path | gate: state matrix + probe search + the empty/loading/error requirement |
| A source file with no screenshot, or a flat PNG standing in for one | gate: the shot must exist, be the declared size, and decode to more than a blank field |
| A record written after the build, claiming whatever it sees | gate: six computed items must agree, and the surface language claim is checked against the CSS |
| "Looks clean" as the review verdict | gate: vibe-word rejection on every borrow, decision, reason and evidence line |

## 10. Definition of done

- [ ] `node scripts/check-ui-record.mjs <record>` exits `0`, and `gate-report.txt` holds that stdout.
- [ ] Both screenshots exist at `1440×900` and `390×844`, are attached inline in the reply, and the
      gate parsed them (dimensions and colour count appear in the report).
- [ ] All fourteen rubric items are answered; no item is `fail`; at most two `accepted-fail`, each
      with a reason, and none of the three core items.
- [ ] The computed items agree with the gate — meaning the record was written against the real
      source, not against an intention.
- [ ] `tokens.css` is the token file the record names, every declared colour is in it, and the next
      screen in this product can read `system.*` without re-picking a scale.
- [ ] No stop condition was hit. If one was, the record says `blocked` and the reply says blocked.

## 11. Fast fixes for a page that already looks cheap

In order of impact per line changed:

1. **Kill the outline card.** Pick one direction from §1b and apply it everywhere; deleting twelve
   1px borders and letting surface tone do the work is the single fastest visual upgrade.
2. Set a consistent spacing scale and apply it — most "cheap" is inconsistent rhythm.
3. Reduce the number of font sizes to four, and raise body to 16px.
4. Replace five greys with three semantic roles, and tint the neutrals.
5. Remove all shadows from bordered cards; keep one elevation level for overlays only.
6. Increase section padding to 24–32 and body line-height to 1.5.
7. Unify radius to one value per element type.
8. Add a real focus ring and a disabled state.
9. Left-align body copy and cap the measure at 65ch.

## 12. Scope discipline

"Make it look better" means **restyle**, not rebuild. Do not change routes, data flow or component
APIs while restyling. If the structure is the problem (nested cards, no hierarchy, wrong information
density), say so explicitly, propose the structural change, and do it as a separate step after the
visual pass — mixing both makes review and rollback impossible.

## Numbers that are not facts

The token values, the `4.5:1`/`3:1` floors and the type ratio are arithmetic and stable. Four other
numbers are starting points, not law, and this skill states their basis so nobody repeats them as a
measurement:

- **44px touch target** — this skill's floor. WCAG 2.5.5 (AAA) is 44×44 CSS px, WCAG 2.5.8 (AA) is
  24×24, Apple HIG says 44pt and Material says 48dp. A platform that specifies its own minimum
  overrides this one via `system.tapTargetMinPx`, and the gate never accepts below 44.
- **`1440×900` and `390×844`** — the two viewports this gate reviews at. They are a review size, not
  a device census; a product with a documented target device should add that viewport and shoot it.
- **`120/200/320ms` motion** — the defaults in `motion-and-video`, not a measurement of your product.
- **`300dpi`, bleed and platform presets** — owned by `creative-designer` for other mediums. This
  skill makes no print claim.

Anything else that came from a remembered convention rather than this file's arithmetic is
`unverified` and must be recorded as such in the record's `decisions`, not presented as a fact.

## Sink retention

The design record and its screenshots are read by later runs. The record lives in the project tree with its shots beside it, or its run is pinned with an empty `.keep` file in the run directory; a record left in the sink alone is removed by the successor sweep 24 hours after the run's newest file.
