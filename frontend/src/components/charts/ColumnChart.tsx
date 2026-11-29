import { useState } from "react";
import { formatTick, niceCeil } from "./scale";

/** What a column means, not a categorical hue: the histogram is one measure (`accent`), and the
 *  status-code chart colours each code by what it is — 2xx `pass`, 4xx/5xx `fail`, everything else
 *  `neutral` — always alongside its printed label, never colour alone. */
export type ColumnTone = "accent" | "pass" | "fail" | "neutral";

const TONE_CLASS: Record<ColumnTone, string> = {
  accent: "bg-accent",
  pass: "bg-status-pass",
  fail: "bg-status-fail",
  neutral: "bg-ink-muted",
};

export interface Column {
  key: string;
  /** Printed under the column. */
  label: string;
  value: number;
  tone: ColumnTone;
  /** Tooltip text; defaults to "label: value". */
  detail?: string;
}

/**
 * Vertical columns from one baseline, as HTML rather than SVG so a column keeps a real ≤24px width
 * and a 4px rounded data-end at any container width (a stretched viewBox would distort both).
 * Neighbouring columns are separated by surface gaps, not outlines. The y-axis is 0 / half / a
 * clean maximum, and hovering a column shows its exact value, with the full slot as hit target.
 */
export function ColumnChart({ columns, unit, className = "h-[150px]" }: { columns: Column[]; unit: string; className?: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const max = niceCeil(Math.max(0, ...columns.map((column) => column.value)));
  const ticks = [max, max / 2, 0];

  return (
    <div>
      <div className={`flex items-stretch gap-1.5 ${className}`}>
        <div className="flex w-9 flex-none flex-col justify-between text-right font-mono text-[10px] leading-none text-ink-muted tabular-nums">
          {ticks.map((tick, i) => (
            <span key={i}>{formatTick(tick)}</span>
          ))}
        </div>
        <div className="relative flex min-w-0 flex-1 items-end gap-0.5 border-b border-border-strong">
          {[0, 0.5].map((fraction) => (
            <div key={fraction} className="pointer-events-none absolute inset-x-0 border-t border-border" style={{ top: `${fraction * 100}%` }} />
          ))}
          {columns.map((column) => (
            <div
              key={column.key}
              className="relative flex h-full min-w-0 flex-1 items-end justify-center"
              onPointerEnter={() => setHover(column.key)}
              onPointerLeave={() => setHover((current) => (current === column.key ? null : current))}
              aria-label={column.detail ?? `${column.label}: ${column.value} ${unit}`}
              role="img"
            >
              <div
                className={`w-full max-w-6 rounded-t ${TONE_CLASS[column.tone]} ${hover && hover !== column.key ? "opacity-50" : ""}`}
                style={{ height: column.value > 0 ? `max(2px, ${(column.value / max) * 100}%)` : 0 }}
              />
              {hover === column.key && (
                <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded border border-border-strong bg-surface px-2 py-1 text-[11px] text-ink shadow-md">
                  {column.detail ?? `${column.label}: ${column.value.toLocaleString("en-US")} ${unit}`}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="ml-[2.625rem] flex gap-0.5">
        {columns.map((column) => (
          <span key={column.key} className="min-w-0 flex-1 truncate text-center font-mono text-[10px] text-ink-muted" title={column.label}>
            {column.label}
          </span>
        ))}
      </div>
    </div>
  );
}
