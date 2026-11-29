import type { ReactNode } from "react";
import type { LatencyStats, RunAnalysis } from "@kaigara/shared-types";
import { BoxPlot, BoxPlotLegend, type BoxPlotRow } from "@/components/charts/BoxPlot";
import { HelpTerm } from "@/components/ui/HelpTerm";
import { NoticeList, type Notice } from "@/components/ui/NoticeList";
import { SectionLabel } from "@/components/ui/Panel";
import { formatClock, formatCount, formatDateTime, formatMs, formatPercent, formatRate } from "./analysisFormat";
import { TERM_HELP, type Term as TermKey } from "./analysisTerms";

function Heading({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 border-b border-border pb-0.5">
      <span className="text-[11px] font-semibold tracking-wide text-ink-muted uppercase">{children}</span>
      {note && <span className="text-[11px] text-ink-muted">{note}</span>}
    </div>
  );
}

function Term({ term, children }: { term: TermKey; children: ReactNode }) {
  return <HelpTerm help={TERM_HELP[term]}>{children}</HelpTerm>;
}

const DOT = { pass: "bg-status-pass", fail: "bg-status-fail", warn: "bg-status-warn" } as const;
const TONE = { fail: "text-status-fail", warn: "text-status-warn" } as const;

/** One line of the request breakdown: label, count, and what share of what it is. */
function CountRow({
  term,
  label,
  count,
  share,
  dot,
  tone,
  indent = false,
  strong = false,
}: {
  term: TermKey;
  label: string;
  count: number;
  share: string;
  dot?: keyof typeof DOT;
  tone?: keyof typeof TONE;
  indent?: boolean;
  strong?: boolean;
}) {
  return (
    <div className="contents" data-testid={`count-${term}`}>
      <span className={`flex items-center gap-1.5 ${indent ? "pl-4" : ""} ${strong ? "font-medium text-ink" : "text-ink"}`}>
        {dot ? <span className={`h-2 w-2 flex-none rounded-full ${DOT[dot]}`} /> : <span className="w-2 flex-none" />}
        <Term term={term}>{label}</Term>
      </span>
      <span className={`text-right font-mono tabular-nums ${tone ? TONE[tone] : "text-ink"} ${strong ? "font-semibold" : ""}`}>{formatCount(count)}</span>
      <span className={`text-right ${tone ? TONE[tone] : "text-ink-muted"}`}>{share}</span>
    </div>
  );
}

/** Scheduled → sent (succeeded + failed) + dropped, as one stacked bar and the table behind it. */
function RequestBreakdown({ requests, failed, dropped }: { requests: number; failed: number; dropped: number }) {
  const scheduled = requests + dropped;
  const succeeded = requests - failed;
  const segments = [
    { key: "succeeded", value: succeeded, className: DOT.pass },
    { key: "failed", value: failed, className: DOT.fail },
    { key: "dropped", value: dropped, className: DOT.warn },
  ].filter((segment) => segment.value > 0);
  const ofScheduled = (count: number) => `${formatPercent(scheduled === 0 ? 0 : count / scheduled)} of scheduled`;
  const ofSent = (count: number) => `${formatPercent(requests === 0 ? 0 : count / requests)} of sent`;

  return (
    <section className="space-y-1.5">
      <Heading>Requests</Heading>
      <div
        className="flex h-3 w-full gap-px overflow-hidden rounded-sm bg-field"
        role="img"
        aria-label={`${formatCount(scheduled)} scheduled: ${formatCount(succeeded)} succeeded, ${formatCount(failed)} failed, ${formatCount(dropped)} dropped`}
      >
        {segments.map((segment) => (
          <div key={segment.key} className={segment.className} style={{ flexGrow: segment.value, flexBasis: 0, minWidth: 2 }} />
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-0.5 text-[12px]">
        <CountRow term="scheduled" label="Scheduled" count={scheduled} share="100%" strong />
        <CountRow term="sent" label="Sent" count={requests} share={ofScheduled(requests)} />
        <CountRow term="succeeded" label="Succeeded" count={succeeded} share={ofSent(succeeded)} dot="pass" indent />
        <CountRow term="failed" label="Failed" count={failed} share={ofSent(failed)} dot="fail" indent tone={failed > 0 ? "fail" : undefined} />
        <CountRow term="dropped" label="Dropped" count={dropped} share={ofScheduled(dropped)} dot="warn" tone={dropped > 0 ? "warn" : undefined} />
      </div>
    </section>
  );
}

function Throughput({ analysis }: { analysis: RunAnalysis }) {
  const { totals } = analysis;
  return (
    <section className="space-y-1">
      <Heading note="of sent requests">Throughput</Heading>
      <div className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 text-[12px]">
        <Term term="meanThroughput">Mean</Term>
        <span className="text-right font-mono font-semibold text-ink tabular-nums">{formatRate(totals.requestsPerSecond)} req/s</span>
        <span className="text-ink-muted">over {formatClock(totals.activeSeconds)} active</span>
        <Term term="peakThroughput">Peak</Term>
        <span className="text-right font-mono font-semibold text-ink tabular-nums">{formatRate(analysis.peakRequestsPerSecond)} req/s</span>
        <span className="text-ink-muted">busiest second</span>
      </div>
    </section>
  );
}

const DETAIL_TERMS: { term: TermKey | null; key: keyof LatencyStats; label: string }[] = [
  { term: null, key: "min", label: "min" },
  { term: "mean", key: "mean", label: "mean" },
  { term: "p50", key: "p50", label: "median (p50)" },
  { term: null, key: "max", label: "max" },
  { term: "p25", key: "p25", label: "p25" },
  { term: "p75", key: "p75", label: "p75" },
  { term: "p95", key: "p95", label: "p95" },
  { term: "p99", key: "p99", label: "p99" },
];

function LatencyDetail({ name, stats }: { name: ReactNode; stats: LatencyStats }) {
  return (
    <div className="rounded-md bg-field px-2 py-1.5">
      <div className="text-[11px] text-ink-muted">{name}</div>
      <dl className="mt-0.5 grid grid-cols-4 gap-x-2 gap-y-1">
        {DETAIL_TERMS.map(({ term, key, label }) => (
          <div key={key}>
            <dt className="text-[11px] text-ink-muted">{term ? <Term term={term}>{label}</Term> : label}</dt>
            <dd className="font-mono text-[12px] text-ink tabular-nums">{formatMs(stats[key])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const axisTick = (ms: number) => (ms >= 1000 ? `${ms / 1000}s` : String(ms));

function describeStats(name: string, stats: LatencyStats): string {
  return `${name}: p25 ${formatMs(stats.p25)}, median ${formatMs(stats.p50)}, p75 ${formatMs(stats.p75)}, p95 ${formatMs(stats.p95)}, p99 ${formatMs(stats.p99)}, from ${formatMs(stats.min)} to ${formatMs(stats.max)}`;
}

/** The selection's latency as a box plot, plus one per Load when the selection spans several, on
 *  one shared axis so the Loads compare at a glance. */
function Latency({ analysis, scopeName }: { analysis: RunAnalysis; scopeName: string }) {
  const refs = new Map(analysis.loads.map((load) => [load.loadId, load]));
  const perLoad = analysis.byLoad.filter((row) => row.requests > 0);
  const rows: (BoxPlotRow & { name: ReactNode; stats: LatencyStats })[] = [
    {
      key: "__all",
      label: <span className="font-medium">{scopeName}</span>,
      name: scopeName,
      stats: analysis.totals.latency,
      description: describeStats(scopeName, analysis.totals.latency),
    },
    ...(perLoad.length > 1
      ? perLoad.map((row) => {
          const ref = refs.get(row.loadId);
          const label = ref?.label ?? row.loadId;
          const name = (
            <span className="inline-flex items-center gap-1.5">
              {ref?.trackColor && <span className="h-2 w-2 flex-none rounded-full" style={{ background: ref.trackColor }} />}
              {label}
            </span>
          );
          return { key: row.loadId, label: name, name, stats: row.latency, description: describeStats(label, row.latency) };
        })
      : []),
  ];

  return (
    <section className="space-y-1.5">
      <Heading note="of sent requests · ms, log scale">Latency</Heading>
      <BoxPlotLegend describe={(entry, label) => <Term term={entry}>{label}</Term>} />
      <BoxPlot
        rows={rows}
        formatTick={axisTick}
        renderDetail={(row) => <LatencyDetail name={row.name} stats={row.stats} />}
      />
      {rows.length > 1 && <p className="text-[11px] text-ink-muted">Hover a row for its exact numbers.</p>}
    </section>
  );
}

/** Caveats on the numbers below — a live snapshot, dropped requests, a capped log, a failed
 *  refresh — at the top of the panel they qualify, scoped to the same selection. */
function RunNotices({ analysis, error }: { analysis: RunAnalysis; error: string | null }) {
  const { dropped } = analysis.totals;
  const notices: Notice[] = [];
  if (error) notices.push({ key: "error", tone: "fail", text: `Could not update the analysis: ${error}` });
  if (analysis.live) {
    notices.push({ key: "live", tone: "warn", text: "This run is still in progress — every number is a snapshot of the requests so far. Refresh to update." });
  }
  if (dropped > 0) {
    notices.push({
      key: "dropped",
      tone: "warn",
      text: (
        <>
          {formatCount(dropped)} request{dropped === 1 ? " was" : "s were"} dropped{analysis.filter ? " in the selected Loads" : ""}: scheduled, but
          never sent, because the load generator had no free worker at that moment. See “Dropped requests” below for which Loads and when.
        </>
      ),
    });
  }
  if (analysis.truncated) {
    notices.push({ key: "truncated", tone: "warn", text: "The run's request log reached its safety cap; its oldest requests are not included." });
  }
  return <NoticeList notices={notices} />;
}

/**
 * The top-right pane, beside the Load inspector: the headline numbers of **the current
 * selection** — the Loads and tracks picked on the timeline, or the whole run when nothing (or
 * everything) is picked, the same scope as the charts and tables below.
 *
 * Laid out as an account rather than a wall of tiles, because the numbers only make sense against
 * each other: every request the timeline scheduled was either sent or dropped, and every sent one
 * either succeeded or failed — so `Scheduled = Sent + Dropped` and `Sent = Succeeded + Failed`, with
 * each share saying what it is a share *of*. Latency, a distribution, is a box plot rather than
 * three disconnected percentiles. Every term of art explains itself on hover (`analysisTerms.ts`).
 */
export function RunTotals({ analysis, error = null }: { analysis: RunAnalysis; error?: string | null }) {
  const { totals } = analysis;
  const loadCount = analysis.loads.length;
  const scopeName = analysis.filter
    ? `${analysis.filter.length} of ${loadCount} loads selected`
    : `Whole run · all ${loadCount} load${loadCount === 1 ? "" : "s"}`;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3">
      <header className="flex-none">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <SectionLabel>Totals</SectionLabel>
          <span className={`text-[12px] font-medium ${analysis.filter ? "text-accent" : "text-ink"}`}>{scopeName}</span>
        </div>
        <div className="mt-0.5 text-[11px] text-ink-muted" title={analysis.runId}>
          Started {formatDateTime(analysis.createdAt)}
          {analysis.endedAt && ` · ended ${formatDateTime(analysis.endedAt)}`} · planned {formatClock(analysis.plannedSeconds)}
        </div>
      </header>

      <RunNotices analysis={analysis} error={error} />

      {totals.requests === 0 && totals.dropped === 0 ? (
        <div className="text-[12px] text-ink-muted">No requests recorded{analysis.filter ? " for the selected loads" : ""}.</div>
      ) : (
        // Counts beside latency when the pane is wide enough, stacked when it is not — the pane is
        // short, and a single wide column would push the box plots below the fold.
        <div className="grid grid-cols-[repeat(auto-fit,minmax(17rem,1fr))] items-start gap-x-6 gap-y-3">
          <div className="space-y-3">
            <RequestBreakdown requests={totals.requests} failed={totals.failed} dropped={totals.dropped} />
            {totals.requests > 0 && <Throughput analysis={analysis} />}
          </div>
          {totals.requests > 0 ? (
            <Latency analysis={analysis} scopeName={analysis.filter ? "Selected loads" : "Whole run"} />
          ) : (
            <div className="text-[12px] text-ink-muted">Nothing was sent, so there is no throughput or latency to show.</div>
          )}
        </div>
      )}
    </div>
  );
}
