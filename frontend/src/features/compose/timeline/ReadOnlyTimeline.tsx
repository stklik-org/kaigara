import { useMemo, type ReactNode } from "react";
import type { Track } from "@kaigara/shared-types";
import { TimelineCanvas } from "./TimelineCanvas";
import { toRunTimelineRows } from "./timelineAdapters";
import { ROW_HEIGHT } from "./timelineConstants";
import { trackColorLookup } from "./trackColors";

/** How much of a Track the selection covers, for its head's highlight. */
export type TrackSelection = "all" | "some" | "none";

const HEAD_STATE_CLASS: Record<TrackSelection, string> = {
  all: "bg-accent-bg",
  some: "bg-accent-bg/50",
  none: "",
};

/**
 * The **Run** and **Analyze** modes of the shared {@link TimelineCanvas} — same toolbar row, head
 * column, row height, ruler, end marker and (shared) zoom as Compose's editor, so the three screens
 * are one canvas in three modes: Compose edits it, Run plays it, Analyze filters by it.
 *
 * Nothing drags. Clicking a Load reports its id (`onSelectLoad`), and when `onSelectTrack` is given
 * the track heads become toggles too. Run uses neither for anything but its single detail
 * selection; Analyze uses both to build its filter. `selectedLoadIds` get the accent ring, and
 * with `dimUnselected` everything outside a non-empty selection is faded.
 *
 * `elapsedSeconds` drives the playhead and, with `live`, Run's past/active/future opacity (see
 * `toRunTimelineRows`). Analyze passes neither, so its canvas has no playhead at all.
 */
export function ReadOnlyTimeline({
  tracks,
  totalDurationSeconds,
  selectedLoadIds,
  onSelectLoad,
  onSelectTrack,
  trackSelection,
  trackDetail,
  elapsedSeconds,
  live = false,
  dimUnselected = false,
  toolbar,
}: {
  tracks: Track[];
  totalDurationSeconds: number;
  selectedLoadIds: ReadonlySet<string>;
  onSelectLoad?: (loadId: string) => void;
  /** Makes each track head a toggle. */
  onSelectTrack?: (trackId: string) => void;
  /** Highlights a head by how much of its Track is selected. */
  trackSelection?: (track: Track) => TrackSelection;
  /** The head's second line; defaults to "N loads", as on Compose. */
  trackDetail?: (track: Track) => string;
  /** Playhead position; omitted, no playhead is drawn. */
  elapsedSeconds?: number;
  live?: boolean;
  dimUnselected?: boolean;
  /** Rendered left of the zoom control, in the canvas's own toolbar row. */
  toolbar?: ReactNode;
}) {
  const editorData = useMemo(
    () => toRunTimelineRows(tracks, elapsedSeconds ?? 0, selectedLoadIds, live, { dimUnselected }),
    [tracks, elapsedSeconds, selectedLoadIds, live, dimUnselected],
  );
  const colorOf = trackColorLookup(tracks);

  const heads = tracks.map((track) => {
    const state = trackSelection?.(track) ?? "none";
    // At rest, the same box Compose's TrackLabelRow draws — swatch, a bordered-on-hover title, a
    // muted detail line — minus the editing controls this mode has no use for.
    const content = (
      <>
        <span className="h-3.5 w-3.5 flex-none rounded-sm border border-black/20" style={{ backgroundColor: colorOf(track.id) }} />
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate rounded-md border border-transparent px-1.5 py-px text-xs leading-tight font-medium text-ink">{track.label}</span>
          <span className="block truncate px-1.5 text-[11px] leading-tight text-ink-muted">
            {trackDetail ? trackDetail(track) : `${track.loads.length} load${track.loads.length === 1 ? "" : "s"}`}
          </span>
        </span>
      </>
    );
    const rowClass = `flex w-full items-center gap-1.5 border-b border-border px-3 ${HEAD_STATE_CLASS[state]}`;
    return onSelectTrack ? (
      <button
        key={track.id}
        type="button"
        style={{ height: ROW_HEIGHT }}
        className={`${rowClass} hover:bg-field`}
        aria-pressed={state === "all" ? true : state === "some" ? "mixed" : false}
        title={state === "all" ? `Deselect every load on ${track.label}` : `Select every load on ${track.label}`}
        onClick={() => onSelectTrack(track.id)}
      >
        {content}
      </button>
    ) : (
      <div key={track.id} style={{ height: ROW_HEIGHT }} className={rowClass}>
        {content}
      </div>
    );
  });

  return (
    <TimelineCanvas
      editorData={editorData}
      totalDurationSeconds={totalDurationSeconds}
      heads={heads}
      toolbar={toolbar}
      cursorSeconds={elapsedSeconds}
      interaction={{ disableDrag: true, onClickAction: (_e, { action }) => onSelectLoad?.(action.id) }}
    />
  );
}
