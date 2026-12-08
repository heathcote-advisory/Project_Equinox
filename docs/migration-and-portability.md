# Migration contracts and canonical portability

This document owns local migration contracts, canonical export and the private operator runbook. Financial rules remain owned by [the data model](data-model.md) and [metrics](metrics.md); [architecture](architecture.md) owns dependency direction. Automated validation uses synthetic workbooks. An import target requires an existing configured household and owners; the normalized contracts themselves require no database. Database backups remain a separate [operational capability](backup-and-restore.md).

## Source-neutral migration boundary

`src/domain/migration/contracts.ts` defines normalized adapter records; `validateMigration` returns deterministic, presentation-neutral findings. It performs no database reads or writes. The spreadsheet adapter, atomic import/preflight, reconciliation and private CLI consume this boundary rather than introducing workbook concepts into canonical entities or analytics.

A dataset has a stable `datasetId`, `records`, declared `scopes`, and `expectations`. Every record, scope, and expectation carries an opaque `sourceKey` and `sourceKind`, optionally `safeReference`. Keys are unique across the entire dataset. Adapters must issue deterministic keys stable across repeated parsing of the same dataset, with no private labels, file paths, filenames, account identifiers or raw row contents embedded in them. Workbook positions/formulas may be tracked privately by an adapter but are not canonical record fields. Safe references are local diagnostic hints only; they never enter default findings/logs or analytics. Dataset IDs plus source keys provide provenance for later private manifests; no general audit/versioning subsystem is introduced.

Investment records carry a display name, owner keys, optional classification keys, custom-group keys and explicit lifecycle. Financial records carry investment source-key references until the executor resolves canonical IDs. External flows use positive magnitudes and contribution/withdrawal types; a transfer contains one amount and distinct source/destination keys. Valuations are separate observations with signed gross value and separately recorded nonnegative debt. Closed investments require a calendar close date on or after all actions and marks. There is one mark per investment/date.

`MigrationMapping` targets one existing household. Owner source keys must explicitly map to canonical owners in that household. `MigrationTarget` is a household-scoped catalog supplied by database preflight: it verifies referenced canonical owner/classification IDs. A classification maps to either a canonical ID in the correct dimension or a nonempty, already-trimmed normalized label. The executor creates/reuses that label by exact equality within household and dimension; no fuzzy matching or case-folding is implied. A supplied but unmapped classification is blocking; an absent optional classification stays unclassified. Custom groups follow the same explicit mapping rule and may overlap. Required owners are never created or guessed by the migration contract.

Money fields are decimal strings, never floating point; persisted inputs follow the exact-cent `numeric(18,2)` capacity and reject any rounding. Financial dates are valid `YYYY-MM-DD` calendar strings, with no timestamp coercion. The normalized TypeScript contract is an adapter output, not a parser for arbitrary JSON/rows: adapters must establish its structural shape and report ambiguous or unsupported raw records before handing it to validation. The validator also reports unsupported record kinds. It checks semantics and references without silently correcting input.

Findings have stable `code`, `severity: error`, optional `sourceKey`, and optional field name; no private input value or note is echoed. Codes cover invalid money/date/identity/expectation, duplicate source keys/marks, missing investments/scopes, unresolved owners/classifications, household mismatch, lifecycle conflicts, same-investment transfers, and unsupported records. Findings sort by key, code and field using locale-independent lexical ordering. Blocking findings prevent apply through the application migration service.

## Source expectations for reconciliation

Each expectation references an investment key or declared scope of investment keys, a measure, and either an as-of date or start/end calendar dates. Supported measures are gross value, debt, NAV, contributions, distributions, P&L, historical value, MOIC and XIRR. Historical value expectations represent individual date/value points; the source-definition tag can specify the source series definition. Money values are signed exact decimal strings where meaningful (gross value, NAV, P&L and historical gross value or NAV), with no single stored-column capacity restriction on aggregated totals. Debt, contribution and distribution expectations are nonnegative. MOIC/XIRR values are finite numbers with no comparison tolerance or display rounding applied here.

Source outputs are explicitly `available` with a typed value, `missing`, or `not_computable`, optionally with a reason. Zero is an available value, never a substitute for a missing output. `sourceDefinitionTag` identifies intentional definition differences; reconciliation owns comparison policy and consumes existing analytics, without reproducing spreadsheet formulas or adding TWR to canonical records.

## Canonical export format v1

The JSON bundle is `{ format: "equinox-canonical", version: 1, generatedAt, data }`. `generatedAt` is an operational UTC ISO timestamp with millisecond precision. All financial dates remain date-only strings. `data` contains:

| Field | Canonical content |
| --- | --- |
| `household` | ID, name and USD currency |
| `owners` | ID and name, including currently unused owners |
| `classifications` | ID, dimension and label, including unused lookup values; custom groups use dimension `customGroup` |
| `investments` | ID, name, status, close date, owner/group ID arrays and optional classification IDs by dimension |
| `actions` | ID, type, effective date, exact decimal amount and complete nested movements (stable movement ID, investment ID, role, direction, amount) |
| `marks` | ID, investment ID, as-of date, gross value and linked debt |

Actions and marks include optional canonical `source`, `sourceReference`, and `notes` where stored. Those fields can contain private text and require the same protection as financial amounts. Private migration reports/manifests are not exported. Transfers remain one logical action with equal source/out and destination/in movements; preserving movement IDs retains all canonical identities. No aggregate/return fields, authentication sessions/throttles/passwords, credentials, deployment configuration or workbook artifacts are included.

Entities sort by stable ID; classifications sort by dimension then ID. Nested owner/group IDs and movement IDs also sort. Object properties have a fixed order. Re-exporting unchanged canonical data with the same generated-at timestamp yields identical bytes. Operational timestamps normally differ between exports. Monetary strings round-trip exactly and never enter numeric JSON values; no timezone conversion occurs for economic dates.

`validateExportBundle` accepts unknown parsed JSON and rejects unsupported versions, malformed/extra fields, invalid timestamp/date/money encodings, duplicate identities, broken or wrong-dimension references, lifecycle conflicts, duplicate valuation dates and incomplete/disagreeing action legs. It validates format integrity without a database. Validation does not implement restore/import or verify an existing target database. `serializeExportBundle` validates before serialization.

The application-owned `ExportRepository` reads exactly one explicit existing household. Its PostgreSQL adapter reads only canonical tables using one repeatable-read, read-only transaction, including unused lookups and closed history. Missing households and failed reads fail the export rather than returning partial data. No analytics cache/store or schema migration is needed.

## Private local command

Configure the normal private `DATABASE_URL` in ignored `.env.local` or the shell. Run from the checkout root:

```sh
npm run data:export -- export <household-id> <absolute-private-file-path-outside-checkout>
npm run data:export -- validate <bundle-file-path>
```

Use an explicit canonical household UUID; the command never picks the first household or creates one. The destination's parent must exist and the file must not already exist. Export refuses destinations inside the current checkout, even ignored ones. It writes only after successful query/validation, creates the file exclusively with private POSIX permissions where supported, and removes its own file if writing fails. On Windows, keep the destination in a folder with private ACLs. Validation mode needs no database connection.

Terminal success output includes only destination and entity counts, or a validation-success message. Failures use a fixed diagnostic message without driver errors, private paths, labels, money or source contents. Export is a local command with no browser download interface.

**Real exports are private artifacts, comparable to the source workbook.** Store them outside every public checkout in a private, access-controlled location. Do not commit, attach to issues/PRs, snapshot or log them. Handle destination paths privately too. Automated tests and public examples use invented data only. An export is a user-data portability format; use the backup runbook for database recovery and take a current backup before a real import. The export command is independent of the local migration/reconciliation capabilities below. The private migration CLI and operating sequence are documented below.

## Local spreadsheet adapter

`src/migration/spreadsheet.ts` owns XLSX details. `parseWorkbook(absolutePath, workbookMapping)` uses the development-only ExcelJS library; no ordinary application/domain code imports it. The adapter does not calculate formulas, query the database, pair transfers heuristically, or invent marks. Only explicitly mapped rows are read. It returns `{ dataset, findings }`; any error makes `dataset` null so a partial workbook cannot be imported. Missing formula caches in optional source expectations produce warnings and explicit `not_computable` states while the financial dataset remains usable.

`readWorkbookMapping(absolutePath)` reads a local JSON configuration. `WorkbookMapping` names each sheet, an inclusive `firstRow`/`lastRow` range, a record kind, an explicit source-key cell, and field mappings. A field is `{ column: "A" }` or a literal `{ value: "active" }`. A column or literal mapping may declare a `separator` for owner/group/scope lists; no delimiter is guessed. Investment fields are `name`, `ownerKeys`, optional classification-dimension keys, optional `customGroupKeys`, `status`, and optional `closedOn`. Flows, transfers and marks use the normalized contract's field names. A valuation's debt must be mapped explicitly (including a literal zero when the source has no linked debt). A blank optional classification stays absent; a blank monetary value is never converted to zero. Field names must be supported by the mapped record kind; unknown or misspelled names fail with `invalid_mapping` before workbook parsing, so intended optional metadata cannot be silently omitted.

Expectation mappings provide `scopeKey`, `measure`, date timing, `expected`, optional `state`, `sourceDefinitionTag`, and `historicalComponent`. Missing source values remain `missing`; explicit states can be `missing` or `not_computable`. Available ratio/rate cells must be numeric decimal rates (for example 0.1 for 10%, with no text-percent guessing). Money accepts exact decimal text or finite numeric cells with no fractional-cent rounding. Values beyond the safe numeric cent boundary must be stored as decimal text. Currency symbols, separators, localized date strings, timestamps, booleans, rich-text/error cells and ambiguous values are rejected. Dates accept validated ISO calendar text, integral Excel serial dates in the workbook's 1900/1904 epoch, and date cells at UTC midnight. Fractional days and Excel's fictional serial day 60 are rejected for serial inputs.

Formula expectations use ExcelJS's dedicated cached-result getter, which preserves zero even when its cell-value object omits it. An absent or unusable result becomes `not_computable` with a `formula_value_unavailable` warning. Save/recalculate a private source workbook in its source application before migration when cached results matter; Equinox never supplies an Excel calculation engine. Unsupported workbooks fail with a fixed diagnostic, without contents or private paths. Findings contain only opaque source keys, stable codes and field names.

Public adapter examples live in `src/migration/testing/synthetic.xlsx`, `synthetic-data.json` and `synthetic-mapping.json`. [Migration regression coverage](product-validation.md#migration-regressions) includes both optional classification mapping and taxonomy-free legacy input.

Keep real workbooks, mappings, manifests, annotations and reports outside every public checkout in a private folder. If repository-local mapping storage is necessary, `/private-migration/` is ignored, but external private storage is preferred. Never attach private files or reports to GitHub. Default errors must not contain raw cells, financial values or workbook contents.

## Preflight and atomic import

`createMigrationService(MigrationRepository)` in `src/application/migration.ts` owns `preflight({ dataset, mapping })` and `apply({ dataset, mapping })`. `createPostgresMigrationRepository` implements its application-owned transaction/catalog port. Adapters and CLI composition call the service, never ad-hoc SQL. Configure the intended existing household UUID and explicit household owner IDs; imports do not create households or owners. Take a current [backup](backup-and-restore.md) before any real apply. The local CLI is documented below.

Preflight reads a household-scoped catalog without mutation, runs the normalized validator, and reports all supported conflicts in lexical source-key/code/field order. Its plan includes dataset/household IDs and counts for new/existing investments, new classification/group lookups, contributions, withdrawals, transfers, valuations and new closures. Exact normalized classification labels are reused within their dimension; multiple exact matches are blocking rather than selecting an arbitrary ID. Stable explicitly mapped lookup IDs take priority. Owners remain a many-to-many set with no percentages.

`ImportMapping.investments` maps each investment source key to a canonical investment ID or `null` (explicitly create). In a populated household every dataset investment must have this selection. No investment is matched by name. An existing investment must belong to the household, match its declared status/close date, and have **no canonical movements or valuation history**. Its metadata/owner/group associations are retained; importing historical records never overwrites existing metadata. Represent an approved existing endpoint as a normalized investment record with this mapping, so references and lifecycle checks use the same complete dataset. Unselected existing investments remain outside the migration.

Imported investment names follow the ordinary-entry rule: trim surrounding whitespace and require 1–200 characters. Preflight rejects invalid names before writes; normalization affects display names only and preserves opaque source identities.

New investments receive opaque stable UUIDs derived from household ID, dataset ID and source key; keep the dataset identity stable across repeated attempts. Existing IDs or existing history block a second apply, including investment-only datasets with explicit create selections. There is no supported resume, merge, overwrite, or re-import mode. Changing dataset/source identities deliberately denotes a different migration, so operators must preserve those identities and review the entire plan. This adds no persisted provenance/audit subsystem.

Apply re-reads the catalog and completes preflight inside one transaction before any write. It creates lookups and new investments/associations, external actions, paired transfers, observations, then valid new closures. It reuses the canonical persistence functions (their nested transactions are savepoints). Existing mapped closed investments permit only activity on/before closure. Database constraints remain the final structural backstop. Any write/commit failure rolls back the complete dataset and produces a fixed migration-safe error; read failures likewise omit driver details. Preflight findings never include private row contents.

Success returns an in-memory `ImportManifest` with dataset/household IDs, source-record-to-canonical-ID mappings, and actual planned write counts. It contains private identifiers and must remain local. No manifest file or source-key log is written automatically. PostgreSQL tests create a fresh migrated disposable database and exercise dry-run zero writes, mixed imports, pairing, negative NAV, closed history, lookup reuse, unresolved mappings, populated-target policy, repeat rejection and a real late constraint failure with full rollback.

## Reconciliation policy

`createReconciliationService(AnalyticsRepository).reconcile(dataset, manifest, rules)` consumes only source-neutral expectations/scopes and the private manifest. Its dataset ID must match the manifest. Reporting scope resolves through explicit source keys; missing/duplicate canonical identities are mapping mismatches, never an empty aggregate silently presented as zero. A declared household tracked-investment scope lists every intended investment key, including retained closed history. No workbook cells or formulas enter this layer.

Every comparison retains source key, scope key, canonical IDs, measure, calendar date/range, raw source state/value, raw Equinox state/value, a meaningful delta (`Equinox - source`), classification and optional explanation. Output is presentation-neutral and stays private. No analytics is persisted or altered.

Historical-value expectations require one as-of date, never a range. The adapter and normalized preflight reject historical ranges; direct reconciliation also rejects them before querying analytics.

Money and calendar alignment are exact. Monetary comparisons use arbitrary-size integer cents and have no tolerance, even for a one-cent difference. Ratio/rate comparisons accept `abs(Equinox - source) <= max(1e-8, 1e-8 * max(abs(Equinox), abs(source)))`. This combines a small raw absolute tolerance with scale-relative floating-point tolerance, allowing numerical solver variation without using display rounding; [Metrics](metrics.md#inception-return-query-and-numerical-policy) owns the solver's separate numerical policy. Raw compared values and deltas are always preserved. This tolerance is a reconciliation policy, not a change to either analytics or display precision.

As-of gross/debt/NAV use canonical snapshots; contributions, distributions and P&L use canonical inception queries. Period contributions/distributions/P&L use the existing `(startDate, endDate]` cash-flow and boundary-snapshot rules. Snapshot measures on a range compare its end date. MOIC/XIRR remain inception measures; period return expectations are explicitly non-comparable (`definition_mismatch`, `period_return_not_defined`), because canonical return analytics defines inception returns only. TWR is excluded.

Historical expectations are individual requested calendar points. `historicalComponent` selects `grossValue`, `debt`, or `nav` (default NAV) on `historicalValue` expectations only. Canonical snapshots align each requested date with latest-on-or-before marks, without adding series points, interpolating, selecting future marks, or substituting zeros. This also compares source daily points between Equinox observation dates using the existing snapshot semantics. Existing historical-series production remains observation-date based.

Statuses are `match`, `source_unavailable`, `equinox_unavailable`, `mapping_mismatch`, `definition_mismatch`, and `numeric_difference`. Available money mismatches identify mapping/source discrepancies; unexplained floating-point mismatches require numerical investigation. Missing/not-computable source states and incomplete/unavailable canonical states remain explicit. A source `not_computable` state with the same explicit reason as an unavailable canonical result matches that state; a source numeric zero never matches an unavailable return.

Local rules explicitly pair `sourceDefinitionTag` and measure with an explanation code/note; duplicate rules are rejected. A matching annotation classifies a known definition difference as `definition_mismatch` while preserving both raw results and any delta. It never changes a formula, edits a result, or turns a disagreement into equality. Synthetic tests independently specify exact and one-cent results, transfer cancellation, negative NAV, missing coverage, valid/unavailable returns, definition annotations and a single historical-date mismatch. Before querying analytics, the CLI verifies every manifest investment ID against its explicit target mapping or the stable household/dataset/source-key ID used by the importer, so swapped recovered identities fail closed. The CLI/report and real-migration operating sequence are documented below.

## Private migration CLI

Run from the checkout root with Node/npm and development dependencies installed. `npm run data:migrate --` composes the existing XLSX adapter, application preflight/atomic importer and analytics reconciliation. It has no web route or ordinary app behavior. Every file argument must be an absolute path; quote paths containing spaces. Adapter JSON follows [the spreadsheet mapping contract](#local-spreadsheet-adapter). Target mapping JSON follows `ImportMapping`; the public `src/migration/testing/synthetic-target-mapping.json` is an invented template whose household/owner UUIDs must be replaced locally. Unknown target-mapping fields fail rather than being ignored. Optional annotations are a JSON array of [reconciliation rules](#reconciliation-policy).

Database commands read **only the shell's `MIGRATION_DATABASE_URL`**. They never load `.env.local` or fall back to `DATABASE_URL` or `TEST_DATABASE_URL`. Set it explicitly for each intended target, using private local configuration; do not put a credential-bearing URL on the command line or in version control. Inspection requires no database. Household and owners must already exist; use authenticated first-run setup and Settings when starting with an empty target.

```sh
npm run data:migrate -- inspect --workbook /private/source.xlsx --adapter /private/adapter.json --output /private/inspection.json
npm run data:migrate -- preflight --workbook /private/source.xlsx --adapter /private/adapter.json --mapping /private/target.json --output /private/preflight.json
npm run data:migrate -- apply --workbook /private/source.xlsx --adapter /private/adapter.json --mapping /private/target.json --backup-confirmed --output /private/manifest.json
npm run data:migrate -- reconcile --workbook /private/source.xlsx --adapter /private/adapter.json --mapping /private/target.json --manifest /private/manifest.json --output /private/reconciliation.json
```

Windows paths such as `C:\PrivateEquinox\source.xlsx` are supported. Add `--annotations /private/annotations.json` to reconciliation when documented definition differences apply. There is no implicit apply or full-sequence command. `apply` and the operator's `--backup-confirmed` acknowledgement are both required for writes. The acknowledgement records an operator prerequisite, not an automated backup verification. Apply runs preflight, aborts on any blocking finding, and the existing importer repeats preflight within its atomic transaction.

Reports are required and created exclusively: the parent directory must already exist, and an existing destination is never overwritten. The CLI resolves parent-directory symlinks and rejects output in the checkout except `/private-migration/`, which Git explicitly ignores. Prefer an external, access-controlled private folder for **all** workbooks, mappings, annotations, inspection/preflight reports, manifests and reconciliation reports. Inputs can use public synthetic fixtures for rehearsal/testing; real inputs must follow the private convention. If using the ignored convenience directory, keep every real input/output there and verify Git ignores it. It supports all migration artifacts, not just mapping files. POSIX reports use mode 0600; on Windows, provision private folder ACLs yourself. The CLI does not create private directories or manage retention.

Inspection reports include normalized records and adapter findings. Preflight reports include counts and blocking findings plus adapter warnings. Successful apply produces the exact source-key manifest consumed by reconciliation. A blocked apply saves its preflight findings instead of a manifest. Reconciliation JSON retains raw source/Equinox values, deltas, statuses and annotations. All reports may contain real financial data and identities: never commit, snapshot, log, or attach them to GitHub. Terminal output includes only counts, opaque source keys and structured codes; CLI diagnostics omit file paths, credential URLs, raw rows, values and annotation notes. npm may echo the command arguments, so use opaque private filenames and avoid capturing the command line in shared logs.

Exit codes are 0 for successful inspection/preflight/apply or all-matching reconciliation, 1 for blocked/failed commands, and 2 for a completed reconciliation with comparisons requiring review (including known definition differences and unavailable results). Inspect the report rather than treating a nonzero reconciliation exit as a database-write failure. Adapter errors prevent all target operations. No expectations means zero comparisons; that success is not evidence of financial agreement. Preflight does not predict source-versus-analytics agreement before import.

The output file is reserved before connecting/applying so missing directories, existing files and ordinary permission failures prevent mutation. If writing/syncing the manifest fails **after commit**, the CLI reports `apply_committed_report_failed`, retains any incomplete file and does not claim rollback. Do not rerun apply: inspect the target and recover canonical investment IDs through the importer's stable household/dataset/source-key identities (and action/mark IDs through canonical history), or restore the pre-apply backup before a controlled retry. Database and file writes cannot share a transaction. Preserve original dataset/source identities through all retries. Commands known to fail before applying remove only their own incomplete report; a cleanup diagnostic asks the operator to remove it if necessary. If an apply transaction response fails, its commit outcome may be unknown even though PostgreSQL transactions remain atomic. The CLI retains the reserved private output and warns against reapplying. Inspect the target using stable dataset/source identities, recover the manifest if committed, or restore the verified backup before retrying; never infer rollback from a lost response.

### Source history and target taxonomy

The workbook is authoritative for the historical financial records being migrated. It need not represent Equinox's full domain: category/type/tag fields and owner columns are not prerequisites. Omit absent optional classification and custom-group fields from the adapter mapping and use `"classifications": {}` in the target mapping. Ignore an obsolete legacy grouping by leaving its column unmapped. Do not map it to a custom group merely to retain it, or infer classifications from investment names or free-form text. A supplied classification key without a target mapping is an error; deliberate omission is different.

Configure household/owners first through authenticated setup and Settings. Obtain their canonical IDs privately from the target database console using read-only queries:

```sql
SELECT id, name FROM households;
SELECT id, name, household_id FROM owners ORDER BY name;
```

Verify the intended household and each owner's household association. Put those IDs only in the private target mapping's `householdId` and `owners` fields. No real query results belong in GitHub or this repository.

When the workbook has no ownership column, split investment sections into explicit row ranges by configured owner set, with a literal mapping such as:

```json
{
  "sheet": "Example Holdings",
  "firstRow": 2,
  "lastRow": 2,
  "kind": "investment",
  "key": { "column": "A" },
  "fields": {
    "name": { "column": "B" },
    "ownerKeys": { "value": "owner-a|owner-b", "separator": "|" },
    "status": { "column": "D" },
    "closedOn": { "column": "E" }
  }
}
```

This synthetic example intentionally ignores column C (obsolete grouping). Resolve `owner-a` and `owner-b` explicitly in the target mapping; the two owners are associations, not allocation percentages. Inspect the resulting records after any source row insertion/reordering, because row ranges are positional. Source keys must remain stable.

Imported investments may remain unclassified. Later, create classification/custom-group values in Settings and assign them through investment Manage/Edit. Those normal workflows preserve financial history; do not rerun import to add taxonomy. Existing-ID import selections retain the existing investment's metadata and owner associations, so review those separately.

### Real migration operating sequence

1. Use the intended release revision with Node 24/npm 11 and `npm ci` (development dependencies are required by the local XLSX CLI). Before changing an existing target schema, take a recoverable backup. Apply committed schema migrations using the explicit target `DATABASE_URL` and `npm run db:migrate`; verify [hosted configuration and authentication](hosted-deployment.md) before real data. Prepare the target household/owners and private mapping as above. Keep the original workbook unchanged; recalculate/save cached formula values in its source application if needed. Confirm source keys and dataset identity are stable and contain no private labels or account identifiers.
2. Before production apply, ensure a current recoverable database backup exists using the [backup runbook](backup-and-restore.md). Verify its target and retention yourself; `--backup-confirmed` attests this operator step. The CLI does not verify backups or depend on NAS tooling.
3. Run inspect and preflight locally. Resolve every blocking finding and investigate adapter warnings. Keep JSON reports private. Review the explicit target household and all proposed creations/existing-ID selections.
4. Rehearse against a disposable/local database with the same schema and household/owner setup before the first real migration. The [local setup](../README.md#local-postgresql) commands provide PostgreSQL; use a separate empty database, migrate it, and initialize its household through the app without demo seeding. Explicitly set `MIGRATION_DATABASE_URL` to the rehearsal database and adapt canonical mapping IDs for that target. Apply and reconcile; investigate unexplained discrepancies and document intentional definition differences as annotations. Do not reuse a rehearsal manifest against another target.
5. Once preflight and reconciliation expectations are understood, explicitly configure the intended production target and its mapping, verify the backup, rerun preflight into a new report and run apply with `--backup-confirmed`. No automatic promotion or target fallback occurs.
6. Retain the resulting target manifest and rerun reconciliation against that target. Review every non-match, including unavailable results; annotations explain differences without hiding values or changing formulas. A second apply is unsupported and should fail safely.
7. Export the imported household using the [canonical export command](#private-local-command), then run its offline validation. Explicitly set `DATABASE_URL` to the same verified target: export does **not** read `MIGRATION_DATABASE_URL`. Choose a new absolute output path outside the checkout. The export preserves canonical history but cannot replace the recovery backup.
8. Retain the original source, mapping, successful manifest, reviewed reconciliation and validated export securely for as long as needed to explain/recover the migration. Archive the pre-apply backup outside the backup job's rolling-retention folder. Remove redundant working copies and incomplete artifacts when no longer needed; keep terminal captures, database-console results and backup/restore logs private too. Verify `git status --short` before every commit.

### Interpreting reconciliation and troubleshooting

Inspect raw values and states in the private JSON report; an exit code alone is insufficient. A complete source control set should include household and investment gross/debt/NAV, contributions/distributions, P&L, historical points and definitionally comparable returns. Zero comparisons is not migration acceptance. Review every non-match, and preserve the accepted explanation with the report.

| Finding/status | Operator action |
| --- | --- |
| `invalid_mapping`, `missing_sheet`, `unsupported_cell` | Check exact field names, sheet/range/column selections, literal values and list separators. Do not silently drop financial records to clear a finding. |
| `invalid_money`, `invalid_date` | Supply exact decimal money and unambiguous calendar dates; remove display currency/separator strings and timestamps. Correct the private source/mapping without rounding cents. |
| `formula_value_unavailable` | Recalculate/save the workbook in its source application or explicitly accept the unavailable source control; Equinox cannot calculate workbook formulas. |
| `target_missing`, `wrong_household`, `unresolved_owner` | Verify the explicit database, household and configured owner IDs. Rehearsal IDs are not production IDs. |
| `unresolved_classification`, `ambiguous_classification` | Explicitly resolve a supplied taxonomy key; use a canonical ID for ambiguous labels. Omit fields genuinely absent/obsolete in the source instead of inventing classifications. |
| `duplicate_source_key`, `duplicate_valuation`, `same_transfer_investment`, `invalid_lifecycle` | Correct the source mapping/history; ensure one mark per investment/date, distinct transfer endpoints and no activity after closure. |
| `explicit_investment_mapping_required`, `target_investment_missing` | Select an existing compatible empty-history investment ID or explicit `null` creation for every source investment in a populated target. Never match names heuristically. |
| `existing_history`, `investment_collision` | Stop and inspect prior applies/target history. Re-import/overwrite is unsupported; do not change dataset/source IDs to bypass the protection. |
| `migration_command_failed` | Check arguments, absolute private paths, new output filename, mapping shape, shell target configuration, connectivity and permissions. The generic diagnostic intentionally omits sensitive driver details. |
| `apply_committed_report_failed` | Database commit succeeded. Preserve the incomplete output and use the recovery guidance above; never blindly retry apply. |
| `match` | Comparable raw values agree within the documented policy, or the explicitly unavailable states agree. It does not certify source completeness. |
| `source_unavailable` | Source control is missing/not computable; obtain it or document why that comparison cannot be accepted numerically. |
| `equinox_unavailable` | Review valuation coverage or return eligibility; missing is not zero. |
| `mapping_mismatch`, `numeric_difference` | Investigate identities, dates, boundary inclusion, exact source amounts and return definitions. A one-cent money mismatch is not rounding tolerance. |
| `definition_mismatch` | Review the retained raw results and explanation. Approve an intentional definition difference explicitly; do not force canonical formulas to reproduce a source approximation. |

For example, the synthetic legacy control computes gross-value change as 94 - 160 = -66, while canonical P&L is NAV 85 + distributions 32 - contributions 160 = -43. A private annotation with `sourceDefinitionTag: "legacy-value-change"`, `measure: "pnl"` and `code: "ignores-external-flows"` identifies this intentional difference; reconciliation retains the +23 delta. Closed Cedar's 10 contribution and 12 final distribution one year later independently establish MOIC 1.2 and XIRR 0.2. These are invented controls, not examples derived from a private portfolio.

### Private artifact conventions

Prefer external, access-controlled storage. The ignored `/private-migration/` directory covers local migration inputs/reports; `*.private.xlsx` and `*.private.json` protect explicitly named private copies relocated elsewhere. Backup patterns remain ignored. These conventions do not make public-checkout storage appropriate for real exports: the canonical export command requires an external destination.

The automated privacy gate checks these documented ignore/tracked-path conventions. It does not classify arbitrary financial contents or certify repository history; never add real data under a generic filename. [Product validation](product-validation.md#migration-regressions) owns synthetic migration coverage. Production acceptance requires hosted authentication verification, recoverable backups and successful private rehearsal/reconciliation, as described in the operating sequence above.
