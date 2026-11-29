import type { ReactNode } from "react";
import type { AnalysisDropEntry, AnalysisErrorEntry, AnalysisLoadBreakdown, AnalysisLoadRef, AnalysisOperationBreakdown, AnalysisTotals } from "@kaigara/shared-types";
import { TERM_HELP } from "./analysisTerms";
import { formatClock, formatCount, formatMs, formatPercent, formatRate } from "./analysisFormat";

const TH = "px-2 py-1.5 font-medium whitespace-nowrap";
const TD_NUM = "px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap";

/** The numeric columns every breakdown shares, so a Load row and an operation row read alike. */
const METRIC_HEADERS = ["Requests", "Req/s", "Failed", "Err %", "Dropped", "p50", "p95", "p99", "Max"];

/** Hover text for every "Dropped" header — the term is new to most readers. */
export const DROPPED_EXPLANATION = TERM_HELP.dropped;

const HEADER_HELP: Record<string, string> = {
  Dropped: TERM_HELP.dropped,
  p50: TERM_HELP.p50,
  p95: TERM_HELP.p95,
  p99: TERM_HELP.p99,
  Requests: TERM_HELP.sent,
};

function MetricCells({ totals }: { totals: AnalysisTotals }) {
  return (
    <>
      <td className={TD_NUM}>{formatCount(totals.requests)}</td>
      <td className={TD_NUM}>{formatRate(totals.requestsPerSecond)}</td>
      <td className={`${TD_NUM} ${totals.failed > 0 ? "text-status-fail" : "text-ink-muted"}`}>{formatCount(totals.failed)}</td>
      <td className={`${TD_NUM} ${totals.failed > 0 ? "text-status-fail" : "text-ink-muted"}`}>{formatPercent(totals.errorRate)}</td>
      <td className={`${TD_NUM} ${totals.dropped > 0 ? "text-status-warn" : "text-ink-muted"}`}>{formatCount(totals.dropped)}</td>
      <td className={TD_NUM}>{formatMs(totals.latency.p50)}</td>
      <td className={TD_NUM}>{formatMs(totals.latency.p95)}</td>
      <td className={TD_NUM}>{formatMs(totals.latency.p99)}</td>
      <td className={`${TD_NUM} text-ink-muted`}>{formatMs(totals.latency.max)}</td>
    </>
  );
}

function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[12px]">
        <thead className="text-[10px] text-ink-muted uppercase">
          <tr className="border-b border-border">{head}</tr>
        </thead>
        <tbody className="text-ink">{children}</tbody>
      </table>
    </div>
  );
}

function MetricHeaders() {
  return (
    <>
      {METRIC_HEADERS.map((header) => (
        <th key={header} className={`${TH} text-right`} title={HEADER_HELP[header]}>
          {header}
        </th>
      ))}
    </>
  );
}

/**
 * One row per Load that issued requests within the filter. Clicking a row narrows the whole page to
 * that Load, and clicking it again widens back, the same toggle as its chip in the filter bar.
 * Req/s is over each Load's own active window, so a 30-second spike is not diluted by the rest of
 * the run.
 */
export function LoadBreakdownTable({
  rows,
  loads,
  selectedLoadIds,
  onToggleLoad,
}: {
  rows: AnalysisLoadBreakdown[];
  loads: readonly AnalysisLoadRef[];
  selectedLoadIds: ReadonlySet<string>;
  onToggleLoad: (loadId: string) => void;
}) {
  const refs = new Map(loads.map((load) => [load.loadId, load]));
  return (
    <Table
      head={
        <>
          <th className={`${TH} text-left`}>Load</th>
          <th className={`${TH} text-left`}>Shape</th>
          <th className={`${TH} text-right`}>Starts</th>
          <MetricHeaders />
        </>
      }
    >
      {rows.map((row) => {
        const ref = refs.get(row.loadId);
        const selected = selectedLoadIds.has(row.loadId);
        return (
          <tr
            key={row.loadId}
            onClick={() => onToggleLoad(row.loadId)}
            title={selected ? "Remove this Load from the filter" : "Narrow the analysis to this Load"}
            className={`cursor-pointer border-b border-border hover:bg-field ${selected ? "bg-accent-bg" : ""}`}
          >
            <td className="max-w-[18rem] px-2 py-1.5">
              <span className="flex items-center gap-1.5">
                {ref?.trackColor && <span className="h-2 w-2 flex-none rounded-full" style={{ background: ref.trackColor }} />}
                <span className="truncate" title={ref?.label ?? row.loadId}>
                  {ref?.label ?? row.loadId}
                </span>
              </span>
            </td>
            <td className="px-2 py-1.5 text-ink-muted">{ref?.shapeKind ?? "—"}</td>
            <td className={`${TD_NUM} text-ink-muted`}>{ref ? formatClock(ref.startSeconds) : "—"}</td>
            <MetricCells totals={row} />
          </tr>
        );
      })}
    </Table>
  );
}

/** One row per IDTA-01002 operation × target, busiest first. */
export function OperationBreakdownTable({ rows }: { rows: AnalysisOperationBreakdown[] }) {
  return (
    <Table
      head={
        <>
          <th className={`${TH} text-left`}>Operation</th>
          <MetricHeaders />
        </>
      }
    >
      {rows.map((row) => (
        <tr key={row.key} className="border-b border-border">
          <td className="px-2 py-1.5 whitespace-nowrap">
            {row.operation} <span className="text-ink-muted">{row.target}</span>
          </td>
          <MetricCells totals={row} />
        </tr>
      ))}
    </Table>
  );
}

/** Every distinct failure signature, most frequent first, with when it first and last occurred. */
export function ErrorTable({ errors }: { errors: AnalysisErrorEntry[] }) {
  return (
    <Table
      head={
        <>
          <th className={`${TH} text-left`}>Failure</th>
          <th className={`${TH} text-right`}>Count</th>
          <th className={`${TH} text-right`}>First</th>
          <th className={`${TH} text-right`}>Last</th>
        </>
      }
    >
      {errors.map((entry) => (
        <tr key={entry.message} className="border-b border-border">
          <td className="px-2 py-1.5 font-mono text-[11px]">{entry.message}</td>
          <td className={`${TD_NUM} text-status-fail`}>{formatCount(entry.count)}</td>
          <td className={`${TD_NUM} text-ink-muted`}>{formatClock(entry.firstOffsetMs / 1000)}</td>
          <td className={`${TD_NUM} text-ink-muted`}>{formatClock(entry.lastOffsetMs / 1000)}</td>
        </tr>
      ))}
    </Table>
  );
}

/**
 * Where and when the load generator dropped requests: one row per Load and request type, with the
 * window the drops fell in and how many distinct seconds had any — which tells a one-second burst
 * at a Load's start from drops sustained across it. Facts only; reading them is the engineer's job.
 */
export function DropTable({ drops, loads }: { drops: AnalysisDropEntry[]; loads: readonly AnalysisLoadRef[] }) {
  const refs = new Map(loads.map((load) => [load.loadId, load]));
  return (
    <Table
      head={
        <>
          <th className={`${TH} text-left`}>Load</th>
          <th className={`${TH} text-left`}>Operation</th>
          <th className={`${TH} text-right`} title={DROPPED_EXPLANATION}>
            Dropped
          </th>
          <th className={`${TH} text-right`}>First</th>
          <th className={`${TH} text-right`}>Last</th>
          <th className={`${TH} text-right`} title="Distinct seconds in which at least one request was dropped">
            Seconds
          </th>
        </>
      }
    >
      {drops.map((entry) => {
        const ref = refs.get(entry.loadId);
        return (
          <tr key={`${entry.loadId}:${entry.operation}:${entry.target}`} className="border-b border-border">
            <td className="max-w-[18rem] px-2 py-1.5">
              <span className="flex items-center gap-1.5">
                {ref?.trackColor && <span className="h-2 w-2 flex-none rounded-full" style={{ background: ref.trackColor }} />}
                <span className="truncate" title={ref?.label ?? entry.loadId}>
                  {ref?.label ?? entry.loadId}
                </span>
              </span>
            </td>
            <td className="px-2 py-1.5 whitespace-nowrap">
              {entry.operation} <span className="text-ink-muted">{entry.target}</span>
            </td>
            <td className={`${TD_NUM} text-status-warn`}>{formatCount(entry.count)}</td>
            <td className={`${TD_NUM} text-ink-muted`}>{formatClock(entry.firstOffsetMs / 1000)}</td>
            <td className={`${TD_NUM} text-ink-muted`}>{formatClock(entry.lastOffsetMs / 1000)}</td>
            <td className={`${TD_NUM} text-ink-muted`}>{formatCount(entry.seconds)}</td>
          </tr>
        );
      })}
    </Table>
  );
}
