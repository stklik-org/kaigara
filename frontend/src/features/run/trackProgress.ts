import type { Track } from "@kaigara/shared-types";

/** A load counts as active while the playhead is inside it. The epsilon covers instantaneous
 *  shapes, whose model duration is 0 — without it they would never read as active at all. */
const INSTANT_EPSILON_SECONDS = 0.001;

/** The Run screen's track-head detail line: "active now", or how many of its Loads are done. */
export function trackProgressLabel(track: Track, elapsedSeconds: number): string {
  const activeNow = track.loads.some(
    (load) =>
      load.startSeconds <= elapsedSeconds &&
      elapsedSeconds < load.startSeconds + Math.max(load.durationSeconds, INSTANT_EPSILON_SECONDS),
  );
  if (activeNow) return "active now";

  const done = track.loads.filter((load) => load.startSeconds + load.durationSeconds <= elapsedSeconds).length;
  return `${done} of ${track.loads.length} done`;
}
