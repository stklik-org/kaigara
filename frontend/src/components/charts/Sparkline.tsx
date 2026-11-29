import { CHART_WIDTH } from "./chartStyles";
import { polylinePoints, scaleLinear } from "./scale";
import { formatElapsed, timeAxis } from "./timeAxis";

const H = 90;
const PAD_TOP = 8;
const PAD_BOTTOM = 4;

/** `1234` -> `"1.2k"`, otherwise the rounded integer — keeps the y-axis gutter narrow regardless of
 *  how high req/s climbs. */
function formatTick(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : `${Math.round(value)}`;
}

/** Where the values sit on the run's clock: the first value's time and the spacing between values,
 *  both in seconds since the run started. `windowSeconds` makes it a rolling window: the axis
 *  always spans exactly that long, ending at the newest value (or at `windowSeconds` itself while
 *  the run is younger than that, so the line grows in from the left instead of stretching), and
 *  anything older is dropped. */
export interface SparklineTime {
  startSeconds: number;
  stepSeconds: number;
  windowSeconds?: number;
}

/**
 * A small trend line with a y-axis (0 / half / max, so a reader can tell what the line actually
 * means without hovering) and horizontal gridlines at those same three values. The domain is
 * pinned to `[0, max(values))` rather than `extent(values)` — a rate can't go negative, and always
 * anchoring the baseline at 0 is what makes the line's *height* meaningful at a glance instead of
 * auto-scaling every run's noise floor to fill the same box.
 *
 * Given `time`, it also gets an x-axis (`timeAxis`): labelled round run times — every minute in a
 * 5-minute window — as faint dashed gridlines with `m:ss` labels underneath, and unlabelled minor
 * ticks between them on the baseline, so a sliding live window still says *when* it shows.
 */
export function Sparkline({ values: allValues, time, className = "" }: { values: number[]; time?: SparklineTime; className?: string }) {
  const step = time?.stepSeconds ?? 1;
  const start = time?.startSeconds ?? 0;
  const timeOf = (i: number) => start + i * step;
  const last = timeOf(Math.max(allValues.length - 1, 0));

  let from: number;
  let to: number;
  let firstIndex = 0;
  if (time?.windowSeconds) {
    to = Math.max(last, time.windowSeconds);
    from = to - time.windowSeconds;
    while (firstIndex < allValues.length && timeOf(firstIndex) < from) firstIndex += 1;
  } else {
    from = start;
    to = start + Math.max(allValues.length - 1, 1) * step;
  }
  const values = allValues.slice(firstIndex);

  const max = Math.max(0, ...values, 1);
  const xTime = scaleLinear([from, to], [0, CHART_WIDTH]);
  const x = (i: number) => xTime(timeOf(firstIndex + i));
  const y = scaleLinear([0, max], [H - PAD_BOTTOM, PAD_TOP]);
  const ticks = [max, max / 2, 0];

  const axis = time && allValues.length > 0 ? timeAxis(from, to) : { major: [], minor: [] };
  const xPercent = (t: number) => ((t - from) / (to - from)) * 100;
  const xTicks = axis.major;

  return (
    <div className={`flex flex-col gap-0.5 ${className}`}>
      <div className="flex min-h-0 flex-1 items-stretch gap-1.5">
        <div className="flex w-7 flex-none flex-col justify-between py-0.5 text-right font-mono text-[9px] leading-none text-ink-muted tabular-nums">
          {ticks.map((tick, i) => (
            <span key={i}>{formatTick(tick)}</span>
          ))}
        </div>
        <svg viewBox={`0 0 ${CHART_WIDTH} ${H}`} preserveAspectRatio="none" className="min-w-0 flex-1">
          {ticks.map((tick, i) => (
            <line key={i} x1={0} x2={CHART_WIDTH} y1={y(tick)} y2={y(tick)} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          {xTicks.map((t) => {
            const px = (xPercent(t) / 100) * CHART_WIDTH;
            return (
              <line key={t} x1={px} x2={px} y1={PAD_TOP} y2={H - PAD_BOTTOM} className="stroke-border" strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
            );
          })}
          {axis.minor.map((t) => {
            const px = (xPercent(t) / 100) * CHART_WIDTH;
            return <line key={`minor-${t}`} x1={px} x2={px} y1={H - PAD_BOTTOM - 6} y2={H - PAD_BOTTOM} className="stroke-ink-muted" strokeWidth={1} vectorEffect="non-scaling-stroke" />;
          })}
          <polyline
            points={polylinePoints(values, x, y)}
            className="fill-none stroke-accent"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      {xTicks.length > 0 && (
        <div className="flex flex-none gap-1.5" aria-label="Elapsed run time">
          <div className="w-7 flex-none" />
          <div className="relative h-3 min-w-0 flex-1 font-mono text-[9px] leading-none text-ink-muted tabular-nums">
            {xTicks.map((t) => {
              const pct = xPercent(t);
              // Edge labels align inward so they never spill past the plot.
              const shift = pct < 8 ? "0%" : pct > 92 ? "-100%" : "-50%";
              return (
                <span key={t} className="absolute top-0 whitespace-nowrap" style={{ left: `${pct}%`, transform: `translateX(${shift})` }}>
                  {formatElapsed(t)}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
