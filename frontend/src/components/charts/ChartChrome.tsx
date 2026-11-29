import { SERIES_STYLES, type SeriesColor } from "./chartStyles";

/** Legend for a multi-series chart: a colour dot per series, under the plot — plus, optionally, a
 *  square swatch naming a shaded band (`TimeSeriesChart`'s `band`), so a dot never stands for an
 *  area and a swatch never for a line. */
export function ChartLegend({ entries, band }: { entries: { label: string; color: SeriesColor }[]; band?: string }) {
  return (
    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
      {entries.map((entry) => (
        <span key={entry.label} className="flex items-center gap-1 text-ink-muted">
          <span className={`h-2 w-2 rounded-full ${SERIES_STYLES[entry.color].dot}`} />
          {entry.label}
        </span>
      ))}
      {band && (
        <span className="flex items-center gap-1 text-ink-muted">
          <span className="h-2.5 w-2.5 rounded-[2px] bg-status-warn-bg ring-1 ring-status-warn" />
          {band}
        </span>
      )}
    </div>
  );
}
