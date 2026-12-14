# Metrics

This document is the canonical definition of Equinox's financial measures. The actions and valuation fields referenced here are defined in [the data model](data-model.md).

## Value measures

For an investment at an as-of date:

- **Gross value** is the selected mark’s gross value plus incoming movements minus outgoing movements after that mark through the reporting date.
- **Investment debt** is debt directly linked to that investment.
- **Net investment value (NAV)** = gross value - investment debt.

Negative gross value and NAV are valid. Linked debt remains nonnegative. A snapshot at calendar date D selects each investment's latest persisted mark with as-of date <= D. Each mark replaces prior adjustments and includes all same-day transactions for that investment. Apply each transfer leg against its own investment’s mark. Carry debt unchanged until a new mark supplies the updated balance. Adjustments affect all snapshot-based measures, including period endpoints and terminal NAV, without changing recorded marks or cash-flow classification. Never use a future mark or interpolate. Carry-forward is allowed, including for closed investments; closing does not synthesize a zero valuation. Preserve the actual mark date and derive age in calendar days relative to D. Values shown for any investment or aggregate must communicate the requested effective date and make constituent mark dates available.

A selected investment with no qualifying mark has missing valuation coverage. Overview portfolio totals count each such investment as zero for gross value, debt and NAV. The default applies at the reporting date, both period endpoints, the inception terminal date and each historical observation. The constituent stays missing and no valuation record is created. A recorded zero has an actual mark ID and date and counts as valued. Investment detail and source reconciliation require qualifying marks for valuation-dependent results. An empty selection has zero totals and complete coverage.

**Household net worth** is a broader concept: all household assets minus all household liabilities. Equinox's investment NAV can contribute to household net worth, but the two terms are not interchangeable. Unless non-investment assets and liabilities are modeled, the product must not label aggregate investment NAV as household net worth.

## Cash-flow measures

Use the selected reporting boundary to classify external cash flow. For household reporting, that boundary is the complete universe of tracked investments rather than all assets and liabilities the household owns. A movement from untracked household cash into a tracked investment is therefore a contribution to the tracked-investment universe.

- **Contributions** are positive amounts supplied from outside the household's tracked-investment reporting boundary.
- **Distributions** are positive amounts leaving the household's tracked-investment reporting boundary. Withdrawals and distributions share this metric treatment in the MVP.
- **Net invested capital** = cumulative contributions - cumulative distributions.

Internal transfers are visible as investment-level movements but net to zero at the household or any aggregate containing both sides. When a selected portfolio contains only the source, its transfer leg is a boundary-relative outflow; when it contains only the destination, its leg is a boundary-relative inflow. Those boundary-relative flows enter that portfolio's contributions or distributions, P&L, MOIC, and XIRR inputs as applicable. The paired transfer remains zero across the complete household tracked-investment boundary. Valuation marks never enter cash-flow totals.

## Profit and multiple

For a period from startDate through endDate, beginning NAV is the snapshot at startDate and ending NAV is the snapshot at endDate. Period cash flows satisfy startDate < effectiveDate <= endDate. The same convention applies to P&L, NAV changes, and external-flow/performance decomposition. A same-day period contains no flows; a reversed range is invalid. Where qualifying marks are required, missing endpoint coverage makes the dependent metric incomplete.

- **P&L** = ending NAV + distributions during the period - contributions during the period - beginning NAV.
- **Inception-to-date P&L**, where beginning NAV is zero, = current NAV + cumulative distributions - cumulative contributions.
- **MOIC** = (current NAV + cumulative distributions) / cumulative contributions.

MOIC is undefined when cumulative contributions are zero; the interface should show an unavailable state rather than infinity or zero. The initial definition is inception-to-date. Period-specific MOIC and treatment of unusual negative contribution histories require explicit decisions before support.

## Money-weighted return (XIRR)

XIRR is the annualized discount rate `r` that makes the net present value of dated investor-perspective cash flows zero:

```text
sum(C_i / (1 + r)^((date_i - date_0) / 365)) = 0
```

Use these investor-perspective signs:

- contributions are negative;
- distributions are positive; and
- the signed ending NAV is the terminal entry on the measurement date. It can be negative because of signed gross value, linked debt, or both.

For a portfolio, combine all qualifying dated cash flows from included investments, cancel transfers only when both legs are inside the portfolio boundary, include a boundary-relative inflow or outflow when only one leg is inside, append aggregate ending NAV, and solve once. Never average or value-weight investment-level IRRs.

Equinox uses an Excel-style XIRR policy: find one annualized rate from a fixed 10% guess using the xirr library in TypeScript/Node. Inputs without opposite signs and calculations that do not converge to a valid result are explicitly unavailable. Multiple mathematical roots may exist; the app accepts the converged root without enumerating or reporting ambiguity. The returned-rate limits and numerical checks are specified below; display rounding belongs to presentation.

## Time-weighted return

Time-weighted return (TWR) is outside the current MVP. Do not implement TWR or approximations. Return analytics use XIRR / money-weighted return.

## Change decomposition

For a period:

```text
change in NAV = net external cash flow + investment performance effect
```

where:

```text
net external cash flow = contributions - distributions
investment performance effect = ending NAV - beginning NAV - net external cash flow
```

Internal transfers cancel when both sides fall inside the reporting boundary. A transfer with only one leg inside the boundary contributes to that selection's net flow, preventing the movement from being misclassified as investment performance. This decomposition should be presented alongside value deltas so users can distinguish added or removed capital from investment results.

## Aggregation rules

- Sum additive measures such as gross value, debt, NAV, contributions, distributions, net invested capital, and P&L over the selected underlying records.
- Recompute ratios and returns from aggregated inputs. Do not average child MOIC or XIRR values.
- Respect the selected reporting boundary when determining whether a transfer is internal.
- Retain closed investments when their history falls within the requested period.
- Expose unavailable results explicitly when inputs cannot support a valid calculation.

## Precision and currency

MVP financial inputs and stored monetary values are USD with exact cent precision; binary floating point must not be used to store money. Additive calculations retain bigint cents from exact decimal inputs through all sums and differences, including totals beyond a single stored column's capacity. Never convert money to binary floating point for summation. Ratios and return solvers may use floating point after exact inputs are normalized; the implemented numerical tolerances are specified in [the return policy](#inception-return-query-and-numerical-policy), while display rounding belongs to presentation. Snapshot outputs expose bigint cents; an HTTP/JSON adapter must encode cents as exact decimal integer strings because JSON does not serialize bigint. Financial dates are daily calendar dates, independent of operational timestamps. See [architecture](architecture.md#data-integrity) for storage conventions.

Multi-currency support and foreign exchange are outside the MVP. Metric labels and examples must not imply that values in different currencies can be safely summed.

## Shared reporting-boundary contracts

Classify one logical transfer against the selected investment-ID set using the domain function classifyTransfer:

| Included investments | Classification | External effect |
| --- | --- | --- |
| Source and destination | internal | Zero |
| Destination only | contribution | Inflow |
| Source only | distribution | Outflow |
| Neither | excluded | None |

P&L, MOIC, XIRR, and delta attribution must consume this classification rather than each implementing transfer-boundary logic. Valuation marks never enter this classification or cash-flow inputs. Period consumers use isInPeriod for the start-exclusive/end-inclusive convention above.

## Snapshot scopes and additive breakdowns

The application snapshot query accepts a household, requested calendar date, and optional investment-ID, owner-ID, custom-group-ID, and classification-ID filters. Values within a filter are OR matches; different filters intersect (AND). An absent filter imposes no restriction; an empty supplied filter matches nothing. Owner filters match any associated owner and include each matching investment once. Classifications and memberships use their current canonical identities/labels, including for historical snapshots; classification history is not modeled.

Additive breakdowns support investment, asset class, account type, tax status, liquidity, institution, and owner-set. Each selected investment contributes to exactly one bucket per dimension. Classification buckets use stable IDs, not labels; missing classifications use an explicit Unclassified bucket. Renaming a label does not change bucket identity.

For ownership, sort stable owner IDs to form one deterministic owner-set bucket; display the associated names in that same order (for example Owner A + Owner B). Joint investments appear once, with no invented percentages and no duplicate full value in each owner's bucket. Ownership percentages are not modeled.

Custom groups may overlap and select scopes by membership. Matching several groups still includes an investment once. Custom groups are not an additive breakdown dimension: separate overlapping group totals must not be presented as composition segments expected to sum to the household. Such a breakdown requires a future exclusivity/allocation model.

Each bucket applies the same missing-valuation policy as the aggregate and retains its own coverage counts. Where qualifying marks are required, a bucket with missing marks is incomplete while fully valued buckets retain available totals. When the aggregate is available, every supported additive breakdown reconciles gross value, debt and NAV to it.

## Presentation-neutral result states

The shared MetricResult<T> contract is defined in src/domain/analytics/contracts.ts:

| Status | Payload | Meaning |
| --- | --- | --- |
| available | value | Valid result; zero and negative values remain ordinary values |
| incomplete | reason: missing_valuation, missingInvestmentIds | Required valuation coverage is absent; no numeric result |
| unavailable | reason: zero_contributions | MOIC denominator is zero |
| unavailable | reason: no_sign_change | XIRR inputs lack opposite signs |
| unavailable | reason: no_root | No acceptable converged library result; does not prove that no mathematical root exists |

Snapshot, cash-flow, and return queries share these result states. Never encode an unavailable result as zero, infinity, NaN, or an unexplained null.

The authoritative calculateSnapshot path returns requested asOfDate, constituent investment metadata and valuation results, aggregate totals and independent coverage (selectedCount, valuedCount, missingInvestmentIds). Available constituents include markId, markAsOfDate, ageDays, grossValueCents, debtCents, and navCents. Staleness is derived at query time and never persisted.

## Cash-flow and change query outputs

`classifyCashFlows` in `src/domain/analytics/cash-flow.ts` converts complete canonical logical actions into dated boundary-relative contributions/distributions using the shared `classifyTransfer` contract. Both transfer legs must be supplied before scope selection. Incomplete action shapes or disagreeing amounts fail rather than yielding partial totals. Canonical reads must include all actions and complete linked movements through the requested end/as-of date; repository failures reject the query instead of returning numeric results.

The application `period` query returns beginning/ending snapshots, dated flows, exact cash-flow totals, and a `MetricResult<PeriodChange>`. Available change results include beginning NAV, ending NAV, NAV change, net external cash flow, investment performance effect, and P&L (equal to the performance effect). Where qualifying marks are required, incomplete change results contain no numeric value and identify the union of investments missing either endpoint; each snapshot retains its own coverage metadata. Cash-flow totals remain available independently of valuation coverage. An empty scope returns zero totals; a same-day period has zero flows and, when valued, zero change.

The `inception` query includes all recorded actions with effectiveDate <= asOfDate. It returns cumulative contributions/distributions, net invested capital, the as-of snapshot, and a separate P&L result. Inception P&L assumes a zero opening NAV and complete recorded capital history; it cannot reconstruct capital omitted from canonical records. Missing ending marks leave cumulative capital totals available. P&L is incomplete where qualifying marks are required. Closed investments are retained; closure alone never substitutes a terminal zero mark. Partial realization, distributions exceeding contributions, and negative NAV remain ordinary exact-cent results.

The returns query reuses these dated flows for MOIC/XIRR. Cash-flow calculations and persistence do not format money or store mutable aggregate results.

## Inception return query and numerical policy

The application `returns(householdId, asOfDate, scope)` query reads fresh canonical sources and delegates to `calculateReturns` in `src/domain/analytics/returns.ts`. It reuses `calculateInception` for scope selection, complete logical-action classification, cumulative totals, and the terminal snapshot. The output retains those exact-cent inputs and valuation dates alongside separate `moic` and `xirr` results. Where qualifying marks are required, missing terminal valuation coverage makes both returns incomplete. Overview uses the same zero-default terminal NAV for both returns. Zero contributions makes MOIC unavailable. Empty scopes have unavailable returns.

MOIC adds signed aggregate NAV and cumulative distributions in bigint cents, then divides by aggregate contributions as a floating-point ratio. Negative multiples are valid. XIRR signs the boundary-relative dated flows from the investor perspective and appends signed aggregate NAV on the requested measurement date, including when the selected terminal marks are older. Same-date cash flows and terminal NAV are netted exactly in bigint cents; zero date totals are removed before numerical conversion. Both signs on distinct dates are required. A zero stream or a stream confined to one date has no identifiable annualized return (`no_sign_change`).

`solveXirr` in `src/domain/analytics/xirr.ts` converts the exactly netted dated cent amounts to numerical cent units only at the library boundary, with UTC-midnight Date inputs. It uses [xirr 1.1.0](https://github.com/RayDeCampo/nodejs-xirr), whose annualized Newton-Raphson solve uses actual calendar days and a fixed 365-day year. This library evaluates sparse dated transactions directly instead of expanding the history into a daily polynomial.

The fixed initial annual guess is `0.1` (10%), relative step tolerance `1e-10`, and iteration limit 100. The library returns one root from that guess; there is no custom root isolation, derivative recursion, initial-guess retry search or multiple-root detection. This is an Excel-style selection policy, not a promise of bit-for-bit Excel parity. Exact zero and negative rates remain ordinary available values when convergence succeeds.

Returned rates must be finite and within inclusive `-0.9999 <= r <= 1,000,000` (-99.99% to 100,000,000%). These limits validate the result; they are not enforced search brackets. The adapter independently evaluates the dated NPV equation and requires a finite residual no larger than `1e-8` times the sum of absolute discounted flows. A library exception, non-convergence, non-finite/out-of-range rate or failed residual check returns `no_root`. That reason means no acceptable result was obtained; a mathematical root may still exist. Results are deterministic for the same canonical inputs and policy, unrounded, and recalculated rather than persisted.

Returns are inception-to-date from complete recorded capital history, with no persisted or cached source-of-truth fields. Corrections or deletions of actions and marks change the next calculation naturally. The same query supports the existing owner, classification, investment and custom-group filters and retains closed investments. It never averages child rates or multiples.

## Historical value and composition queries

The application exposes `valueSeries(householdId, startDate, endDate, scope)` and `compositionSeries(householdId, startDate, endDate, groupBy, scope)`. Both read canonical snapshot sources once through `endDate`, retaining older marks for carry-forward. Domain calculations live in `src/domain/analytics/series.ts` and reuse `calculateSnapshot` and `groupSnapshot`. Every point exposes all three exact-cent measures (`grossValueCents`, `debtCents`, `navCents`); callers choose the measure to render without financial recomputation.

Historical sampling uses the sorted, deduplicated union of persisted valuation dates and movement dates after the affected investment’s first mark for investments selected by the existing snapshot scope. The date range is inclusive: `startDate <= observationDate <= endDate`. An observation shared by several investments creates one point. Unselected investments' dates never create points. Marks and movements before `startDate` remain available for valuation alignment at later observations; future marks never participate. There is no interpolation, daily resampling, or synthetic endpoint. A same-day range returns that day's observation if present. A range with no selected observations, including an empty scope, returns `points: []`; this means no observations in the range, not a zero-valued portfolio. Call the snapshot query separately when a boundary value is needed.

Value points are full snapshot outputs, including `asOfDate`, totals, coverage and constituents with actual mark dates and age in calendar days. Overview charts retain numeric aggregate values at observations with incomplete coverage. Where qualifying marks are required, incomplete points have no numeric total. Closed investments remain selected and older marks carry forward according to the same policy as headline snapshots.

Composition points extend those same snapshots with `breakdown` and the response identifies `groupBy`. Supported dimensions are investment, asset class, account type, tax status, liquidity, institution and owner-set. Each complete point's segment gross value, debt and NAV sum exactly to that point's aggregate totals. Incomplete buckets retain their coverage; complete buckets can be inspected without implying a complete aggregate. Joint owners form one deterministic owner-set bucket. Current canonical classification and membership metadata applies to all historical points; historical classification changes are not modeled.

Overlapping custom groups remain scope filters, and each matching investment participates once. Unsupported additive dimensions (including custom groups) are rejected; application composition queries report `invalid_grouping` before accessing persistence. Invalid dates and reversed ranges report `invalid_date`.

For range cash-flow and performance context, callers use the existing `period` query and its authoritative start-exclusive/end-inclusive flows and endpoint snapshots. Those endpoints need not be valuation observation dates and do not create additional historical series points. MOIC/XIRR remain available through the separate inception return query. Series contain no formatting, chart configuration, persisted aggregates or cached source-of-truth values; corrections and deletions naturally change the next result.

## Analytics validation

[Product regression validation](product-validation.md#analytics-regressions) maps the synthetic domain/application/PostgreSQL suites that verify these definitions. Exact fixture values and independent expected results live beside the tests; they are not additional metric definitions.
