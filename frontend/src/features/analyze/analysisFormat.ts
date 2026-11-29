import type { AnalysisHistogramBin } from "@kaigara/shared-types";

/** Latency: one decimal under 10 ms, whole milliseconds under 10 s, seconds beyond. */
export function formatMs(ms: number): string {
  if (ms >= 10_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms >= 10) return `${Math.round(ms).toLocaleString("en-US")} ms`;
  return `${ms.toFixed(1)} ms`;
}

/** Throughput: one decimal under 100 req/s, whole numbers above. */
export function formatRate(perSecond: number): string {
  return perSecond >= 100 ? Math.round(perSecond).toLocaleString("en-US") : String(Math.round(perSecond * 10) / 10);
}

export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

export function formatPercent(ratio: number): string {
  if (ratio === 0) return "0%";
  const percent = ratio * 100;
  return percent < 0.1 ? "<0.1%" : `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
}

/** m:ss for a duration or an offset in seconds. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function edgeLabel(ms: number): string {
  return ms >= 1000 ? `${ms / 1000}s` : `${ms}`;
}

/** A histogram bin's axis label: "10–20" (ms), "1s–2s", or "≥30s" for the open-ended last bin. */
export function binLabel(bin: AnalysisHistogramBin): string {
  return bin.upperMs === null ? `≥${edgeLabel(bin.lowerMs)}` : `${edgeLabel(bin.lowerMs)}–${edgeLabel(bin.upperMs)}`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}
