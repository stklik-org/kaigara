import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ResourceVerdict, RunResourceEstimate } from "@kaigara/shared-types";
import { Badge, type BadgeTone } from "@/components/ui/Badge";

const VERDICT: Record<ResourceVerdict, { tone: BadgeTone; label: string }> = {
  ok: { tone: "pass", label: "Fits" },
  tight: { tone: "warn", label: "Tight" },
  overloaded: { tone: "fail", label: "Overloaded" },
};

const WIDTH = 336;

function formatBytes(bytes: number): string {
  if (bytes >= 2 ** 30) return `${(bytes / 2 ** 30).toFixed(bytes >= 10 * 2 ** 30 ? 0 : 1)} GB`;
  if (bytes >= 2 ** 20) return `${Math.round(bytes / 2 ** 20)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const count = (value: number) => Math.round(value).toLocaleString("en");

function formatOffset(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** A capacity bar: what other work already uses (grey) and what this run adds (coloured), out of
 *  the machine's total. Overflow past the end is drawn as a full bar in the fail colour. */
function UsageBar({ used, adds, total, label }: { used: number; adds: number; total: number; label: string }) {
  const usedPct = Math.min(100, (100 * used) / Math.max(total, 1e-9));
  const addsPct = Math.min(100 - usedPct, (100 * adds) / Math.max(total, 1e-9));
  const over = used + adds > total;
  return (
    <div
      className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-surface-sunken"
      role="img"
      aria-label={label}
    >
      <div className="h-full bg-ink-muted/40" style={{ width: `${usedPct}%` }} />
      <div className={`h-full ${over ? "bg-status-fail" : "bg-accent"}`} style={{ width: `${addsPct}%` }} />
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </>
  );
}

function EstimateBody({ estimate }: { estimate: RunResourceEstimate }) {
  const { machine, workers, cpu, memory } = estimate;
  const verdict = VERDICT[estimate.verdict];
  const memoryInUse = machine.totalMemoryBytes - machine.freeMemoryBytes;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">Estimated load on this machine</span>
        <Badge tone={verdict.tone}>{verdict.label}</Badge>
      </div>
      <div className="text-ink-muted">
        {machine.cpuModel} · {machine.logicalCores} cores · {formatBytes(machine.totalMemoryBytes)} RAM ·{" "}
        {machine.busyCores !== undefined ? `${machine.busyCores.toFixed(1)} cores busy now` : `load ${machine.loadAverage1m.toFixed(1)}`}
      </div>

      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1.5 tabular-nums">
        <Row label="Peak rate">
          {count(estimate.peakRequestsPerSecond)} req/s at {formatOffset(estimate.peakAtSeconds)}
        </Row>
        <Row label="Workers (VUs)">
          {count(workers.planned)}
          {workers.limitedBy ? (
            <span className="text-status-warn">
              {" "}
              of {count(workers.needed)} needed — capped by {workers.limitedBy === "ports" ? "ephemeral ports" : "memory"}
            </span>
          ) : (
            <span className="text-ink-muted"> · drop-free up to {estimate.timeoutSeconds} s latency</span>
          )}
        </Row>
        <Row label="CPU">
          ~{cpu.cores.toFixed(cpu.cores < 10 ? 1 : 0)} cores · {cpu.percentOfMachine}% · {cpu.freeCores} free
          <UsageBar
            used={machine.logicalCores - cpu.freeCores}
            adds={cpu.cores}
            total={machine.logicalCores}
            label={`Other work uses ${(machine.logicalCores - cpu.freeCores).toFixed(1)} of ${machine.logicalCores} cores; this run adds ${cpu.cores.toFixed(1)}`}
          />
        </Row>
        <Row label="Memory">
          ~{formatBytes(memory.bytes)} · {memory.percentOfMachine}% of RAM
          <UsageBar
            used={memoryInUse}
            adds={memory.bytes}
            total={machine.totalMemoryBytes}
            label={`${formatBytes(memoryInUse)} of ${formatBytes(machine.totalMemoryBytes)} in use; this run adds ${formatBytes(memory.bytes)}`}
          />
        </Row>
        <Row label="Disk">
          {formatBytes(estimate.disk.bytesPerSecondAtPeak)}/s at peak · {formatBytes(estimate.disk.totalBytes)} total
        </Row>
        <Row label="Start-up">~{estimate.startupSeconds} s before the first request</Row>
      </dl>

      {estimate.notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-4 text-status-warn">
          {estimate.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      <p className="border-t border-border pt-1.5 text-[11px] text-ink-muted">
        Workers are sized so one is free for every request even if each takes the full {estimate.timeoutSeconds} s timeout
        {workers.limitedBy ? ` (here only up to ${workers.dropFreeUpToLatencySeconds} s)` : ""} — dropped requests then mean the
        server was slower than that, not that Kaigara ran short. {estimate.calibration}
      </p>
    </div>
  );
}

/**
 * Hover (and keyboard-focus) help for the Run button: what this run is expected to cost the machine
 * the load generator runs on. The estimate is fetched on first open and kept until `cacheKey`
 * changes (a timeline edit, another target) — opening it again does not re-plan.
 *
 * Wraps its child in a `<span>` rather than listening on the button itself: a disabled button
 * fires no pointer events, and "why can't I run this yet" is exactly when the numbers help.
 * The popover is portalled and `position: fixed`, like `HelpTerm`, so the header never clips it.
 */
export function RunEstimateHover({
  children,
  load,
  cacheKey,
}: {
  children: ReactNode;
  /** Fetches the estimate; `null` when there is nothing to estimate yet (no timeline or target). */
  load: (() => Promise<RunResourceEstimate>) | null;
  cacheKey: unknown;
}) {
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [estimate, setEstimate] = useState<RunResourceEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requested = useRef(false);

  useEffect(() => {
    setEstimate(null);
    setError(null);
    requested.current = false;
  }, [cacheKey]);

  const open = () => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.max(8, Math.min(rect.right - WIDTH, window.innerWidth - WIDTH - 8));
    setPosition({ left, top: rect.bottom + 6 });
    if (!load || requested.current) return;
    requested.current = true;
    setLoading(true);
    load()
      .then(
        (result) => {
          setEstimate(result);
          setError(null);
        },
        (cause: unknown) => {
          setError((cause as Error).message);
          requested.current = false;
        },
      )
      .finally(() => setLoading(false));
  };
  const close = () => setPosition(null);

  let body: ReactNode;
  if (!load) body = <span className="text-ink-muted">Compose a timeline and activate a target to see what this run will cost this machine.</span>;
  else if (estimate) body = <EstimateBody estimate={estimate} />;
  else if (error) body = <span className="text-status-fail">Could not estimate: {error}</span>;
  else body = <span className="text-ink-muted">{loading ? "Estimating CPU and memory for this machine…" : "Estimating…"}</span>;

  return (
    <>
      <span
        ref={ref}
        className="inline-flex"
        aria-describedby={id}
        onPointerEnter={open}
        onPointerLeave={close}
        onFocus={open}
        onBlur={close}
      >
        {children}
      </span>
      {createPortal(
        <div
          id={id}
          role="tooltip"
          hidden={position === null}
          style={position ? { ...position, width: WIDTH } : undefined}
          className="pointer-events-none fixed z-50 rounded-md border border-border-strong bg-surface px-3 py-2.5 text-left text-[12px] leading-snug text-ink shadow-lg"
        >
          {body}
        </div>,
        document.body,
      )}
    </>
  );
}
