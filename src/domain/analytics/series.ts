import { assertPeriod } from "./cash-flow";
import { assertGroupingDimension, calculateSnapshot, groupSnapshot,
  type GroupingDimension, type SnapshotScope, type SnapshotSources } from "./snapshot";

/** Sample selected marks and movements after the first valuation, including pre-range inputs. */
export function calculateValueSeries(
  sources: SnapshotSources, startDate: string, endDate: string, scope: SnapshotScope = {},
) {
  assertPeriod(startDate, endDate);
  const selected = calculateSnapshot(sources, endDate, scope);
  const includedIds = new Set(selected.constituents.map((item) => item.investment.id));
  const firstMarks = new Map<string, string>();
  const dates = new Set<string>();
  for (const mark of sources.marks) {
    if (!includedIds.has(mark.investmentId) || mark.asOfDate > endDate) continue;
    const first = firstMarks.get(mark.investmentId);
    if (!first || mark.asOfDate < first) firstMarks.set(mark.investmentId, mark.asOfDate);
    if (mark.asOfDate >= startDate) dates.add(mark.asOfDate);
  }
  for (const { effectiveDate, movements } of sources.actions ?? []) {
    if (effectiveDate < startDate || effectiveDate > endDate) continue;
    if (movements.some(({ investmentId }) => {
      const first = firstMarks.get(investmentId);
      return first && first < effectiveDate;
    })) dates.add(effectiveDate);
  }
  const points = [...dates].sort().map((date) => date === endDate ? selected : calculateSnapshot(sources, date, scope));
  return { startDate, endDate, points };
}

/** All segments and headline totals come from the same snapshot at each date. */
export function calculateCompositionSeries(
  sources: SnapshotSources, startDate: string, endDate: string, groupBy: GroupingDimension, scope: SnapshotScope = {},
) {
  assertGroupingDimension(groupBy);
  return groupValueSeries(calculateValueSeries(sources, startDate, endDate, scope), groupBy);
}

export function groupValueSeries(series: ReturnType<typeof calculateValueSeries>, groupBy: GroupingDimension) {
  return { ...series, groupBy, points: series.points.map((snapshot) => ({
    ...snapshot, breakdown: groupSnapshot(snapshot, groupBy),
  })) };
}
