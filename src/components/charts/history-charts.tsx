"use client";
import { useId, useMemo, useState, type ReactNode } from "react";
import type { GroupingDimension, Snapshot } from "@/domain/analytics/snapshot";
import { AsOfDate, ChartFrame, HeadlineValue, MetricValue } from "@/components/financial/primitives";
import { formatDate, formatMoney } from "@/components/financial/format";
import { compositionPlotSeries, type PlotSeries } from "./composition-series";
import { HistoryPlot } from "./plot";
import { compositionData, groupings, measures, trendData, visiblePoints,
  type CompositionSeries, type Measure, type Range, type ValueSeries } from "./model";

function Coverage({ point }: { point: Snapshot }) {
  const missing = point.coverage.missingInvestmentIds.length > 0;
  return <div className="metric-context"><p>{missing ? "Incomplete valuation coverage" : "Complete valuation coverage"}
    {" · "}{point.coverage.valuedCount} of {point.coverage.selectedCount} investments valued</p>
    {missing && point.totals.status === "available" && <p>Investments with missing valuations contribute zero to this total.</p>}
    <details><summary>Constituent valuation dates</summary><ul>
      {point.constituents.map(({ investment, valuation }) => <li key={investment.id}>{investment.name}:{" "}
        {valuation.status === "available" ? <><time dateTime={valuation.value.markAsOfDate}>{formatDate(valuation.value.markAsOfDate)}</time>
          {valuation.value.ageDays > 0 && " · " + valuation.value.ageDays + " days old"}</> : "Valuation missing"}</li>)}
    </ul></details></div>;
}
function Inspector({ points, endDate, title, summary, series, controls, onPoint }: {
  points: ValueSeries["points"]; endDate: string; title: string;
  summary: (point: Snapshot) => ReactNode; series: React.ComponentProps<typeof HistoryPlot>["series"];
  controls?: ReactNode; onPoint?: (point: Snapshot) => ReactNode;
}) {
  const [date, setDate] = useState<string | null>(null);
  const id = useId();
  if (date !== null && !points.some((point) => point.asOfDate === date)) {
    setDate(points.at(-1)?.asOfDate ?? null);
  }
  const index = Math.max(0, date && points.some((point) => point.asOfDate === date)
    ? points.findIndex((point) => point.asOfDate === date) : points.length - 1);
  const point = points[index];
  return <ChartFrame title={title} summary={point ? <>{summary(point)}<Coverage point={point} /></>
    : <><p>No valuation observations in this range.</p><AsOfDate date={endDate} label="Range ends" /></>}>
    {controls}
    {point && <>
      <HistoryPlot points={points} selected={index} onSelect={(next) => setDate(points[next].asOfDate)} series={series} />
      <label className="chart-date-control" htmlFor={id}>Inspect recorded date
        <select id={id} value={point.asOfDate} onChange={(event) => setDate(event.target.value)}>
          {points.map((item) => <option key={item.asOfDate} value={item.asOfDate}>{formatDate(item.asOfDate)}
            {item.coverage.missingInvestmentIds.length > 0 ? " · incomplete coverage" : ""}</option>)}
        </select>
      </label>
      <p className="metric-context">Hover or drag horizontally to inspect. Swipe vertically to scroll.
        {" "}Between valuations, gross value and NAV include cash movements after each investment’s last valuation. Debt changes at valuation dates.
        {points.length === 1 && " Only one observation is available."}</p>
      {points.some((item) => item.totals.status !== "available") &&
        <p className="chart-coverage-note">Gaps indicate incomplete totals. Choose a recorded date to inspect its coverage.</p>}
      {onPoint?.(point)}
    </>}
  </ChartFrame>;
}
function RangeControls({ range, onChange }: { range: Range; onChange: (range: Range) => void }) {
  return <div className="chart-ranges" role="group" aria-label="Time range">
    {(["3M", "1Y", "All"] as const).map((item) =>
      <button type="button" key={item} aria-pressed={range === item} onClick={() => onChange(item)}>{item}</button>)}
  </div>;
}
/** Accepts authoritative application valueSeries outputs for any reporting scope. */
export function ValueTrendChart({ series, allowMeasureSwitch = false }: { series: ValueSeries; allowMeasureSwitch?: boolean }) {
  const [range, setRange] = useState<Range>("All");
  const [measure, setMeasure] = useState<Measure>("navCents");
  const id = useId();
  const points = useMemo(() => visiblePoints(series.points, series.endDate, range), [series, range]);
  const lines = useMemo<PlotSeries[]>(() => [{ name: measures[measure], type: "line", step: "end", smooth: false,
    connectNulls: false, symbolSize: 7, showSymbol: true, lineStyle: { width: 2 },
    areaStyle: { opacity: 0.06 }, data: trendData(points, measure) }], [points, measure]);
  return <Inspector points={points} endDate={series.endDate} title="Value over time" series={lines}
    summary={(point) => <HeadlineValue label={measures[measure]} asOfDate={point.asOfDate}
      result={point.totals.status === "available" ? { status: "available", value: point.totals.value[measure] } : point.totals} />}
    controls={<div className="chart-controls"><RangeControls range={range} onChange={setRange} />
      {allowMeasureSwitch && <label htmlFor={id}>Measure<select id={id} value={measure} onChange={(event) => setMeasure(event.target.value as Measure)}>
        {Object.entries(measures).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}</div>} />;
}
/** Only additive compositionSeries outputs are offered; custom groups remain scope filters. */
export function CompositionChart({ seriesByGrouping }: {
  seriesByGrouping: Partial<Record<GroupingDimension, CompositionSeries>>;
}) {
  const supported = groupings.filter((group) => seriesByGrouping[group.value]);
  const [group, setGroup] = useState<GroupingDimension>(supported[0]?.value ?? "investment");
  const [range, setRange] = useState<Range>("All");
  const id = useId();
  const series = seriesByGrouping[group] ?? seriesByGrouping[supported[0]?.value];
  const points = useMemo(() => series ? visiblePoints(series.points, series.endDate, range) : [], [series, range]);
  const mapped = useMemo(() => compositionData(points, series?.points), [points, series]);
  const lines = useMemo(() => compositionPlotSeries(points, series?.points), [points, series]);
  if (!series) return <p>No composition series supplied.</p>;
  return <Inspector points={points} endDate={series.endDate} title="Composition over time" series={lines}
    summary={(point) => <HeadlineValue label="Total net investment value" asOfDate={point.asOfDate}
      result={point.totals.status === "available" ? { status: "available", value: point.totals.value.navCents } : point.totals} />}
    controls={<div className="chart-controls"><RangeControls range={range} onChange={setRange} />
      <label htmlFor={id}>Group by<select id={id} value={series.groupBy} onChange={(event) => setGroup(event.target.value as GroupingDimension)}>
        {supported.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select></label></div>}
    onPoint={(point) => {
      const selected = points.find((item) => item.asOfDate === point.asOfDate)!;
      return <>{mapped.negative && <p className="chart-coverage-note">Hatched areas subtract negative NAV from the stack. Solid areas add value. The dashed line shows total NAV; overlapping bands follow the numbered group order.</p>}
        <dl className="chart-segments">{mapped.segments.map((segment, index) => {
          const bucket = selected.breakdown.find((item) => item.key === segment.key);
          return <div key={segment.key}><dt><span className="chart-swatch" aria-hidden="true"
            data-negative={bucket?.totals.status === "available" && bucket.totals.value.navCents < 0n || undefined}
            style={{ backgroundColor: "var(--chart-series-" + (index % 8 + 1) + ")" }} />{index + 1}. {segment.label}</dt>
            <dd>{bucket ? <MetricValue result={bucket.totals.status === "available"
              ? { status: "available", value: bucket.totals.value.navCents } : bucket.totals} format={formatMoney} />
              : "Not in scope on this date"}
              {bucket?.totals.status === "available" && bucket.coverage.missingInvestmentIds.length > 0 &&
                <span className="metric-context"> · {bucket.coverage.valuedCount}/{bucket.coverage.selectedCount} valued</span>}</dd></div>;
        })}</dl></>;
    }} />;
}
