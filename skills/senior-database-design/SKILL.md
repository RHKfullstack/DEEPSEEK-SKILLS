---
name: senior-database-design
description: Use when creating a table, reviewing a model or migration for design, or when a slow query traces to the wrong index. Ships a decision record and 22 cross-checks that refuse an index with no query, a default length and a soft-delete marker inside a unique key.
---

# Senior Database Design

`senior-data-migration-safety` answers **"is this change safe to apply"**. This skill answers a different
question: **"is this schema right"**. A migration can be perfectly safe and still add a column that costs a
rewrite next quarter.

The schema outlives the code. Code is refactored in hours; a table with the wrong key type is migrated over a
weekend with a maintenance window. So the review is of the **artifacts**, not of the description: the DDL as it
will run, and a decision record whose rows a script resolves against that DDL.

## The deliverable is three files, not a paragraph

| Artifact | Path | Produced by |
|---|---|---|
| Scoped DDL snapshot | `docs/schema/<YYYY-MM-DD>-<slug>-schema.sql` | the engine's own dump, or the migration's final `CREATE TABLE` statements |
| Decision record | `docs/schema/<YYYY-MM-DD>-<slug>-decision-record.md` | you, from `templates/SCHEMA-DECISION-RECORD.md` |
| Gate result | exit code + failing check ids pasted into the record's findings table and the reply | `scripts/check-schema.ps1` |

`<slug>` names the change, not the database. The record is a durable decision document, so it belongs in the
repository (`docs/schema/` or the project's existing decision directory), never in the run sink. A table list in
a chat message is not an artifact; neither is a migration that "obviously" applies the design.

**Kill the default - No query, no index. No bound, no text column. No row, no decision.**

A `CREATE TABLE` on its own is not a deliverable. Every non-primary index names a query id whose SQL actually
touches the table, a numeric `card`, and `rows=` from a plan that was run. Every text column names the measured
bound and where it came from. Every `*_id` names the foreign key or the mechanism that replaces it. Every stored
copy names its source of truth and the transaction that maintains it. Every table names the row count at which
it breaks and what changes then. The gate refuses a record that is missing a row, a record that disagrees with
the DDL, and an `ACCEPT` verdict while any check fails.

The lazy schema - `id INT`, `price FLOAT`, `status TINYINT(1)`, `varchar(255)`, an index list, "indexes added
to improve performance" - produces **10 failing checks and 14 findings** (run `fixtures/fail-defaults.*` to see
it). There is no paragraph form of a nine-table record that a script cross-checks against the DDL.

## Step 0 - Scope the change and name the engine

Write one sentence into `SCOPE`: which change, which tables, which read paths. The record covers those tables
and no others; a full-database dump is not a scope, it is an escape from review.

`ENGINE` is `mysql`, `mariadb` or `postgres`. The gate parses MySQL-family and PostgreSQL DDL. Any other engine
is **S5**: stop and return the part of the record that is answerable, labelled `UNAVAILABLE`, rather than
pretending the default SQL is portable.

The engine chooses the commands and the fallbacks in every step below; it does not choose the rules.

## Step 1 - Read the schema as it is

```sql
-- MySQL: engine, charset, collation, keys, generated columns
SHOW CREATE TABLE orders;
SHOW INDEX FROM orders;
-- PostgreSQL
\d+ orders
```

```powershell
# snapshot the scoped tables, not the database
mysqldump --no-data --skip-add-drop-table --no-tablespaces app_db tenants customers orders > docs/schema/2026-12-10-checkout-schema.sql
pg_dump --schema-only --no-owner --no-privileges --table=tenants --table=customers app_db > docs/schema/2026-12-10-checkout-schema.sql
```

The snapshot is the gate's second input and must contain every table the inventory names and nothing else.
If the DDL cannot be obtained, that is **S1** - stop. Do not reconstruct a schema from a migration file, an
ORM model, or a chat description; the reconstruction is the thing being reviewed.

**EVIDENCE: `docs/schema/<YYYY-MM-DD>-<slug>-schema.sql`, produced by the command above, and the gate
reading it.**

## Step 2 - Keys

| Decision | Rule | Refused by |
|---|---|---|
| Primary key | every table has exactly one; the DDL and the inventory must agree on the columns and their order | C05 |
| Type | `BIGINT UNSIGNED` identity by default; `INT` overflows at 2,147,483,647 and is refused for a table projected past it | C06, C20 |
| Deviation | a UUID, ULID or natural key is a decision: write `pk_deviation` (the trade, then why it wins) | C06 |
| Random UUID as clustered key | InnoDB orders rows by the primary key, so a random v4 inserts into random pages and fragments the index. Use v7/ULID, or keep the random id as a **secondary unique** column beside a bigint key | C06 |
| Natural key from user data | email and username change; a `user_id` does not. If the domain insists, the record says how a change is re-pointed | C06 |
| Composite key on a join table | the first column is the one **every** query constrains (usually the tenant); the reverse lookup `WHERE b_id = ?` needs its own index. "Most selective first" is not the rule - for an equality pair either order can be used, so selectivity decides nothing and costs one access direction | C06, C18 |

Every table has a primary key. A table without one cannot be indexed by row identity, cannot be replicated
efficiently, and cannot be updated safely in one statement.

## Step 3 - Column types

**Money.** `DECIMAL(p,s)` chosen from the currency's exponent and the largest amount the business can carry,
plus a `CHAR(3)` ISO 4217 currency beside it - or a `BIGINT` in minor units with the exponent in the record's
`why`. `FLOAT`/`DOUBLE` for money is refused: `0.1 + 0.2 != 0.3` is not a rounding preference, it is a wrong
balance. Two currencies in one column without a currency column is refused. Money stored as text is refused.

**Time.** Store UTC. MySQL `TIMESTAMP` converts with the session timezone and its range ends in 2038; use
`DATETIME` written as UTC when the row must outlive that, or accept `TIMESTAMP` deliberately and say so.
PostgreSQL `timestamptz` stores the instant. Every date/time column's record row states the storage zone in
`why` - a `DATETIME` written with local time is a defect that surfaces once a year, in the next region. Refused
by C10 when the `why` never says UTC.

**Text.** `VARCHAR(n)` sized to a **measured or specified maximum**, with `bound_src` naming where it came from:
`spec:<path>`, `validation:<rule>` or `observed:<n>`. `VARCHAR(255)` with `bound = 255` and no source is
refused: 255 is a default, not a decision. `TEXT` only for genuinely unbounded content, and the record still
names the cap that keeps it honest. MySQL `utf8mb4` (the 3-byte `utf8` alias is refused by C21); case-insensitive
uniqueness of an email comes from the collation or a normalised column, not from `LOWER()` in every query.

**Nulls.** `NOT NULL` with a default where a value always exists. A nullable column is a decision: for a
foreign key, say what the `NULL` row shape means. A nullable boolean is refused (C12): three-valued flags
produce rows nobody can classify. A unique index that includes a nullable column enforces nothing on the
`NULL` rows - see Step 6.

**Status.** A lifecycle is an `ENUM` (MySQL), a `VARCHAR` with a `CHECK ... IN (...)`, or a foreign key to a
lookup table - never a boolean and never a bare `TINYINT` (C11). Note that MySQL before 8.0.16 parses and
ignores `CHECK`: check `SELECT @@version`; on an older server use `ENUM` or a lookup table, because a
constraint the server does not enforce is decoration.

**JSON.** Only for a genuinely schemaless payload. It cannot be indexed directly (generated column or
functional index), and it hides the schema from every reviewer. If a value inside the JSON is filtered on, it
is a column.

## Step 4 - The query register comes before the indexes

Indexes are a cache of a query plan, so the queries come first. Take them from the code that will run, not from
imagination: the ORM/repository methods of the feature, the slow log, or the report that motivated the change.

One row per query in the record's query table: `id` (`Q1`, `Q2`, ...), the table it reads, the SQL, a rate
(`120/min`, `3/s`, `1/day` - never "often"), the typical row count returned, and the plan. Run the plan:

```sql
EXPLAIN ANALYZE SELECT ...;                 -- PostgreSQL; use the real parameters
EXPLAIN FORMAT=JSON SELECT ...;             -- MySQL 8
```

Copy the access type and `rows=` into the record. A full scan is allowed only with an explicit
`(accepted: why)` note: a 200-row lookup table is scanned on purpose.

**EVIDENCE: `docs/schema/<YYYY-MM-DD>-<slug>-decision-record.md` section 4, filled from the queries the
feature will run, plus the plan rows pasted from the command above.**

## Step 5 - Indexes from query patterns

1. **Column order is the query's shape**: equality columns first, then range, then the sort column. In a
   multi-tenant table, `tenant_id` is the first column of every composite index, or the tenant query scans
   everyone's rows.
2. **Every non-primary index names a query id that exists and whose SQL touches the table** (C17). An index
   with no query is deleted, not documented.
3. **Redundant prefixes are refused** (C18): if `(tenant_id)` and `(tenant_id, created_at)` both exist, the
   longer index serves every query the shorter one can. So do two indexes on the same column list.
4. **Low cardinality is refused or accepted explicitly** (C18): an index whose distinct keys are 2 or fewer is
   rarely chosen by the optimiser. Seed candidate fixtures: `fixtures/fail-index-shape.*`.
5. **Covering only when it pays**: adding the two columns the query reads avoids the row lookup on a hot path;
   adding every column turns the index into a second table and doubles the write cost.
6. **Every index is a write cost.** Six indexes on one table means six maintenance writes per insert. The
   record's `card` and plan are how you justify each one; unused-index measurement belongs to
   `senior-performance-audit`, and a `count_star = 0` since server start is not proof of disuse - check a
   representative window and the replicas.

## Step 6 - Constraints belong in the database

**Foreign keys.** Every `*_id` is a foreign key or a named substitute (C16). `ON DELETE RESTRICT` by default;
`CASCADE` only for a child that cannot exist alone (order lines, not orders). A nullable foreign key states
what a `NULL` means. "The ORM loads it" is not an integrity mechanism: the ORM does not run on the replica,
in the report, or in the manual fix. The record's `none`/`external:` row has to name the mechanism that does.

**Uniqueness.** Business uniqueness is a constraint, not a check-then-insert race (C13). Every unique index in
the DDL appears in the record, and a business identifier (`email`, `username`, `sku`, `handle`, `external_id`,
`idempotency_key`, `slug`) has a unique index or a `not-unique-by-design` row with the dedupe policy (C15).

**Soft delete x unique - the classic post-launch bug.** A nullable `deleted_at` placed inside the unique key
does **not** constrain live rows: a unique index treats `NULL` as distinct, so two live rows with the same
`(tenant_id, email)` both insert. (Reproduced with SQLite 3.53.4 in this plugin's audit; MySQL and PostgreSQL
implement the same standard semantics.) The gate refuses that shape (C14). The correct forms:

```sql
-- 1. NOT NULL discriminator, portable to MySQL and PostgreSQL (preferred)
deleted_at  DATETIME        NULL,
deleted_key BIGINT UNSIGNED NOT NULL DEFAULT 0,          -- 0 live, the row id once deleted
UNIQUE KEY ux_customers_live_email (tenant_id, email, deleted_key),

-- 2. PostgreSQL partial unique index (the gate parses this form)
CREATE UNIQUE INDEX ux_customers_live_email ON customers (tenant_id, email) WHERE deleted_at IS NULL;

-- 3. NOT NULL sentinel timestamp in the key: workable, but two deletes of the same email in the same
--    second collide, so 1 or 2 is usually better.
```

**Invariants.** Ranges, non-negative money, and supported currency lists are `CHECK` constraints (or `ENUM`s)
listed in record section 8 with the DDL fragment that enforces them - the gate checks the fragment exists
(C11). MySQL before 8.0.16 does not enforce `CHECK`; the record names the fallback.

## Step 7 - Normalise, and make every denormalisation deliberate

The default is third normal form: one fact in one place. Denormalise only when a measured read path justifies
it (a join that cannot meet the latency budget, a report that scans millions of rows), and then the record
names three things: the copy, the source of truth (`table.column`), and the writer that maintains both
(`transaction:<path>#<method>`, `trigger:<name>`, `job:<name>`).

Counts, sums, balances and cached flags are the classic stale value: `orders.line_count` with no writer is
wrong the first time someone deletes a line outside the service. The gate refuses the copy without its source
and writer (C19). A comma-separated list or an EAV table is not a schema for values you will filter on; that is
the same defect one level down.

## Step 8 - How the schema fails at scale

Every table in the inventory carries `rows_now`, `rows_36mo`, `rows_basis`, `break_at` and `response` (C20).
The numbers come from a real count (`SELECT COUNT(*)`, or the planner's estimate with `EXPLAIN`), the owner's
estimate, or a stated model - never from taste. `break_at` is the row count at which this design stops
working as designed, and `response` is what changes then: an index, a partition key, an archive rule, a shard
key, a summary table, or `none` when the table genuinely stays small.

The gate refuses a table projected past its own breaking point with `response: none`, and refuses an `INT`
column on a table projected past 2,147,483,647 rows. The point is not the exact number; it is that "it will be
fine" is not a row.

## Step 9 - Run the gate, then write the verdict

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-schema.ps1 `
  -Record docs/schema/2026-12-10-checkout-decision-record.md `
  -Ddl    docs/schema/2026-12-10-checkout-schema.sql
```

The gate is 5.1-compatible and ASCII, so `pwsh -File scripts/check-schema.ps1 ...` (PowerShell 7) runs the
same script. Use whichever shell the project's CI uses; do not port the checks to another tool.

Exit `0`: every check passed. Exit `1`: one or more checks failed, each printed with its id and the exact
cell. Exit `2`: an input is missing or unreadable (C01) - fix the path, not the gate. A record missing one of
the nine tables below fails C03: fix the record, not the gate.

Then fill `VERDICT`:

| Verdict | When | What the record must contain |
|---|---|---|
| `ACCEPT` | gate exit 0 | no findings rows |
| `REVISE` | gate exit 1 and the fix is inside this change: a column, an index, a constraint, a missing row | one findings row per failing check id, with the change and an owner |
| `REJECT` | gate exit 1 and the design cannot be fixed here (wrong key type on a sharded table, a tenancy decision missing) | one findings row per failing check id, with the escalation and an owner |

`REJECT` is a valid, useful answer. "Proceed, but consider" is not: it is the output that lets a blocking
finding ship. The gate will not accept `ACCEPT` while it is failing, and it will not accept `REVISE` with no
blocking finding - the verdict and the findings are checked against each other (C22).

**EVIDENCE: `scripts/check-schema.ps1` run on `docs/schema/<YYYY-MM-DD>-<slug>-decision-record.md` and
`docs/schema/<YYYY-MM-DD>-<slug>-schema.sql`; the exact output and exit code go into the reply and
`docs/schema/<YYYY-MM-DD>-<slug>-decision-record.md` section 9, one row per failing id.**

## The record's nine tables

One row per decision, filled from `templates/SCHEMA-DECISION-RECORD.md`. Nothing here is prose.

| Section | Holds | The gate resolves it against |
|---|---|---|
| 1. Table inventory | purpose, key, key type, growth, breaking point, response | the DDL's table set and primary keys (C04, C05, C06, C20) |
| 2. Column types | every column, exact type, nullability, text bound and its source, the decision | the DDL's columns and types (C07, C08, C09, C10, C11, C12) |
| 3. Uniqueness | every unique index, plus the rules deliberately not enforced | the DDL's unique indexes (C13, C14, C15) |
| 4. Queries | the SQL, the rate, the row count, the plan | every index's query id must resolve here (C17) |
| 5. Indexes | every non-primary index, its columns, query id, cardinality, plan | the DDL's indexes (C17, C18) |
| 6. Relationships | every `*_id`, its FK or substitute, delete rule, NULL meaning | the DDL's foreign keys (C16) |
| 7. Denormalised values | the copy, its source, its writer | the DDL's columns (C19) |
| 8. Invariants | the rule and the DDL fragment that enforces it | the fragment must appear in the DDL (C11) |
| 9. Findings | one row per failing check id | must cover every check the gate failed (C22) |

## Stop conditions

Stop, and say which one fired, rather than guessing. A guessed schema is worse than no schema because it is
formatted like a decision.

| Id | Trigger | Action |
|---|---|---|
| S1 | the DDL cannot be obtained | stop; ask for the dump command in Step 1; never reconstruct |
| S2 | no real query list exists | stop the index design; ask for the slow log, the repository methods, or the report; do not invent queries to justify indexes |
| S3 | no row count or growth number exists | stop at Step 8 and return the rest as partial; the owner supplies the number or the record says `model:<assumption>` |
| S4 | money with no currency decision, or two currencies in one column | stop; the currency model is a product decision, recorded before the column exists |
| S5 | engine outside MySQL/MariaDB/PostgreSQL | stop; fill what is answerable, label the rest `UNAVAILABLE`; do not run the gate on a dialect it cannot parse |
| S6 | a record cell is `TODO`, `TBD`, `unknown` or a placeholder | stop; the gate refuses residue (C02); fill it or invoke the right stop condition |
| S7 | a failing check cannot be fixed inside this change | `REJECT`, list it in findings, escalate; never edit the gate, the fixture or the DDL to make it green |
| S8 | the question is authorization, tenant isolation policy, or PII classification | stop and hand off to `senior-app-security`; record the column, not the policy |
| S9 | the request is "review the whole database" with no change | stop; split into changes with a scope each; a schema-wide record has no breaking point and no verdict |

## Sibling hand-offs

| Skill | Owns | This skill |
|---|---|---|
| `senior-data-migration-safety` | applying the change: expand/contract order, locks, backfills, reversibility, rollback | decides the target shape; hands over the DDL and record |
| `senior-app-security` | who may read or write rows, tenant isolation policy, PII classes, authorization | provides `tenant_id`, keys and constraints; does not decide access |
| `senior-performance-audit` | slow-query profiling, plan analysis at scale, index-usage measurement over traffic | supplies the query register and the plan rows; does not run the profiling |
| `senior-work-audit` | auditing an existing estate across many files | reviews one change's schema decisions |
| `senior-code-review` | the model, the repository, the delete path, the code that writes the rows | reviews the table those paths write |
| `senior-test-adequacy` | whether the tests prove the migration and the backfill | does not judge test coverage |
| `senior-release-gate` | whether the change ships | answers "is this schema right"; release readiness is theirs |
| `stack-php-mysql`, `stack-index` | the concrete commands for the stack and the engine | names the check, not the wrapper |
| `organizer` | where artifacts live and what may be deleted | places the record and DDL in the repo's decision directory |
| `project-quality-chain` | the done/ship evidence block | supplies the gate output that block quotes |

## Failure modes - and who refuses them

| Symptom | Why it is wrong | Refused by |
|---|---|---|
| `CHAR(36)` UUID primary key | random inserts fragment the clustered index and double the index size | C06 |
| `FLOAT`/`DOUBLE` money | the demo passes and the reconciliation fails | C09 |
| local time in a `DATETIME` | works in one timezone, wrong in the second | C10 |
| `VARCHAR(255)` everywhere | hides the real constraint and lets a 254-character value into a 40-character field | C10 |
| nullable `deleted_at` inside a unique key | `NULL`s are distinct, so live duplicates insert | C14 |
| `*_id` with no foreign key "for performance" | the cost is correct data versus a join check; orphans arrive months later | C16 |
| one index per column, or a prefix of another index | the composite or the longer index serves every query, and each index is another write | C18 |
| `status TINYINT(1)` / boolean status | a two-valued column cannot carry a lifecycle that grows | C11 |
| nullable "unique" email | MySQL allows unlimited `NULL`s; the duplicate arrives by the hundred | C14 |
| `order_count` with no writer | a stored copy is a stale value with a schedule | C19 |
| `INT` id on an event table | overflows at 2,147,483,647 rows, usually at the worst time | C20 |
| index dropped because `count_star = 0` | that number is cumulative since server start and local to one server; not proof of disuse | hand-off to `senior-performance-audit` |

## Definition of done

- `docs/schema/<date>-<slug>-schema.sql` exists, contains exactly the scoped tables, and came from a dump or
  the migration, not from prose.
- `docs/schema/<date>-<slug>-decision-record.md` exists with all nine sections filled - every column, every
  index, every `*_id`, every stored copy, every table's growth.
- `scripts/check-schema.ps1 -Record ... -Ddl ...` exits `0`; or exits `1` with every failing check id listed in
  the findings table and the verdict `REVISE` or `REJECT`.
- The verdict and the gate agree (C22); no `ACCEPT` over a failure.
- The reply quotes the exit code and the failing ids, so the reader can rerun the same command.

If the schema is good but the record is empty, the work is not done: nobody can tell the two apart.
