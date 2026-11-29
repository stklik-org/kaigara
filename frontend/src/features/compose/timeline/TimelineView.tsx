import { useEffect, useMemo, useRef, type MouseEvent } from "react";
import type { TimelineRow } from "@xzdarcy/timeline-engine";
import { useScenarioStore } from "../store/scenarioStore";
import { applyTimelineRows, coverLoads, toTimelineRows } from "./timelineAdapters";
import { createLoad, defaultKindForTrack } from "./modelFactories";
import { useMMSSDraft } from "./useMMSSDraft";
import { TrackLabelSidebar } from "./TrackLabelSidebar";
import { ExchangeCaptureField } from "./ExchangeCaptureField";
import { TimelineCanvas, type ScrollMetrics } from "./TimelineCanvas";
import { SCALE_SECONDS } from "./timelineConstants";
import { HelpTerm } from "@/components/ui/HelpTerm";

export type { ScrollMetrics };

/** Grid that dragging, resizing and the Total length field all snap to. */
const SNAP_SECONDS = 5;
/** Floor for "Total length" — a timeline shorter than a single major tick (one minute) isn't a
 *  meaningful thing to compose against. */
const MIN_TOTAL_SECONDS = SCALE_SECONDS;

/** The toolbar's "Total length" field, bound to `LoadTimeline.totalDurationSeconds`. Commits on
 *  blur/Enter, snapped to the drag grid and clamped to one tick minimum. Dragging or adding a Load
 *  past this value grows it back automatically (see `coverLoads`). */
function TotalLengthField() {
  const totalDurationSeconds = useScenarioStore((s) => s.timeline.totalDurationSeconds);
  const setTotalDuration = useScenarioStore((s) => s.setTotalDuration);
  const draft = useMMSSDraft(totalDurationSeconds, setTotalDuration, (seconds) =>
    Math.max(MIN_TOTAL_SECONDS, Math.round(seconds / SNAP_SECONDS) * SNAP_SECONDS),
  );

  return (
    <label className="flex items-center gap-1.5 text-[12px] text-ink-muted">
      <span>Total scenario length</span>
      <input
        {...draft}
        className="w-16 rounded border border-border-strong bg-transparent px-1.5 py-0.5 text-center font-mono text-ink outline-none focus:border-accent"
        title="Total timeline length (m:ss) — Loads placed past this grow it automatically"
      />
    </label>
  );
}

/** Whether a keystroke belongs to something other than the canvas: a field being typed in (a
 *  Backspace there edits text, it must never delete a Load) or an open dialog, which owns Escape. */
function keyBelongsElsewhere(event: KeyboardEvent): boolean {
  // Alt is the arrow keys' fine step (below), so it is only "someone else's" on every other key.
  const isArrow = event.key === "ArrowLeft" || event.key === "ArrowRight";
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || (event.altKey && !isArrow)) return true;
  const target = event.target as HTMLElement | null;
  if (target?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true'], .monaco-editor")) {
    return true;
  }
  return document.querySelector("[role='dialog']") !== null;
}

/** How far the arrow keys shift a Load: plain arrows by the drag grid, Alt for fine placement
 *  between grid lines, Shift for half a minute (half a major tick). */
const NUDGE_FINE_SECONDS = 1;
const NUDGE_COARSE_SECONDS = 30;

/** The canvas's keyboard shortcuts. Escape clears the selection — which, through `selectLoad`,
 *  also throws away an unsaved draft. Every one but paste acts on the selected Load. */
const TIMELINE_SHORTCUTS: { keys: string; does: string }[] = [
  { keys: "Backspace / Delete", does: "remove the selected Load" },
  { keys: "Esc", does: "deselect (an unsaved Load is discarded)" },
  { keys: "C", does: "copy the selected Load" },
  { keys: "P", does: "paste after the selected Load (or after the original)" },
  { keys: "D", does: "duplicate the selected Load" },
  { keys: "← / →", does: `shift the selected Load ${SNAP_SECONDS}s left / right` },
  { keys: "Alt + ← / →", does: `shift it ${NUDGE_FINE_SECONDS}s left / right` },
  { keys: "Shift + ← / →", does: `shift it ${NUDGE_COARSE_SECONDS}s left / right` },
];

function useTimelineKeys() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (keyBelongsElsewhere(event)) return;
      const store = useScenarioStore.getState();
      const hasSelection = store.selectedLoadId !== null;
      const action = (() => {
        switch (event.key) {
          case "Backspace":
          case "Delete":
            return hasSelection ? store.removeSelectedLoad : null;
          case "Escape":
            return hasSelection ? () => store.selectLoad(null) : null;
          case "c":
          case "C":
            return hasSelection ? store.copySelectedLoad : null;
          case "d":
          case "D":
            return hasSelection ? store.duplicateSelectedLoad : null;
          case "p":
          case "P":
            return store.clipboard ? store.pasteLoad : null;
          case "ArrowLeft":
          case "ArrowRight": {
            const direction = event.key === "ArrowLeft" ? -1 : 1;
            const step = event.altKey ? NUDGE_FINE_SECONDS : event.shiftKey ? NUDGE_COARSE_SECONDS : SNAP_SECONDS;
            return hasSelection ? () => store.nudgeSelectedLoad(direction, step) : null;
          }
          default:
            return null;
        }
      })();
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

/** Every row carries its track's index as a class, so the row under the pointer can be mapped back
 *  to a Track — the library renders rows virtualised and without any id of their own. */
const ROW_INDEX_CLASS = "kaigara-track-row-";
const DROP_TARGET_CLASS = "kaigara-drop-target";

function rowAt(x: number, y: number): { element: HTMLElement; index: number } | null {
  const element = document.elementFromPoint?.(x, y)?.closest<HTMLElement>(".timeline-editor-edit-row");
  const indexClass = element && [...element.classList].find((name) => name.startsWith(ROW_INDEX_CLASS));
  if (!element || !indexClass) return null;
  return { element, index: Number(indexClass.slice(ROW_INDEX_CLASS.length)) };
}

/** Dragging a Load onto another track. The library only ever moves a Load sideways within its own
 *  row, so this follows the pointer while it does: the row under it is outlined while the drag
 *  lasts, and on release — after the library has written the new start time through `onChange` —
 *  the Load is moved to that row's Track. The outline is a class toggled on the row element rather
 *  than React state, so the drag never re-renders the canvas mid-gesture. */
function useCrossTrackDrag() {
  const moveLoadToTrack = useScenarioStore((s) => s.moveLoadToTrack);
  const drag = useRef<{ fromTrackId: string; target: { element: HTMLElement; index: number } | null } | null>(null);
  const listener = useRef<((event: PointerEvent) => void) | null>(null);

  const stop = () => {
    if (listener.current) window.removeEventListener("pointermove", listener.current);
    listener.current = null;
    drag.current?.target?.element.classList.remove(DROP_TARGET_CLASS);
    const ended = drag.current;
    drag.current = null;
    return ended;
  };

  useEffect(() => () => void stop(), []);

  return {
    onActionMoveStart: ({ row }: { row: TimelineRow }) => {
      stop();
      drag.current = { fromTrackId: row.id, target: null };
      listener.current = (event: PointerEvent) => {
        const current = drag.current;
        if (!current) return;
        const hit = rowAt(event.clientX, event.clientY);
        const tracks = useScenarioStore.getState().timeline.tracks;
        const target = hit && tracks[hit.index] && tracks[hit.index].id !== current.fromTrackId ? hit : null;
        if (target?.element === current.target?.element) return;
        current.target?.element.classList.remove(DROP_TARGET_CLASS);
        target?.element.classList.add(DROP_TARGET_CLASS);
        current.target = target;
      };
      window.addEventListener("pointermove", listener.current);
    },
    onActionMoveEnd: ({ action }: { action: { id: string } }) => {
      const ended = stop();
      const toTrack = ended?.target ? useScenarioStore.getState().timeline.tracks[ended.target.index] : undefined;
      if (toTrack) moveLoadToTrack(action.id, toTrack.id);
    },
  };
}

/** A "Shortcuts" term in the toolbar whose hover lists {@link TIMELINE_SHORTCUTS} and the drag. */
function ShortcutsHint() {
  return (
    <span className="text-[12px] text-ink-muted">
      <HelpTerm
        help={
          <ul className="space-y-0.5">
            {TIMELINE_SHORTCUTS.map(({ keys, does }) => (
              <li key={keys}>
                <kbd className="font-mono">{keys}</kbd> — {does}
              </li>
            ))}
            <li>Drag a Load up or down onto another track to move it there.</li>
          </ul>
        }
      >
        Shortcuts
      </HelpTerm>
    </span>
  );
}

/** Compose's mode of the shared {@link TimelineCanvas}: the editable one. Loads drag, resize and
 *  snap; clicking empty row background stages a new Load; the head column is the full
 *  {@link TrackLabelSidebar} (rename, recolour, reorder, delete, add). Horizontal scroll is
 *  reported up so the Expected Requests overlay below can stay pixel-aligned.
 *
 *  A staged (unsaved) Load lives only while it stays selected: selecting another Load or empty
 *  time discards it unless it was saved or given a request first (see `selectLoad`). */
export function TimelineView({ onScrollMetricsChange }: { onScrollMetricsChange: (metrics: ScrollMetrics) => void }) {
  const timeline = useScenarioStore((s) => s.timeline);
  const pendingLoad = useScenarioStore((s) => s.pendingLoad);
  const setTimeline = useScenarioStore((s) => s.setTimeline);
  const selectLoad = useScenarioStore((s) => s.selectLoad);
  const selectedLoadId = useScenarioStore((s) => s.selectedLoadId);
  const stageLoad = useScenarioStore((s) => s.stageLoad);
  useTimelineKeys();
  const crossTrackDrag = useCrossTrackDrag();

  const editorData = useMemo(
    () =>
      toTimelineRows(timeline.tracks, selectedLoadId, pendingLoad).map((row, index) => ({
        ...row,
        classNames: [`${ROW_INDEX_CLASS}${index}`],
      })),
    [timeline.tracks, selectedLoadId, pendingLoad],
  );

  function handleChange(rows: TimelineRow[]) {
    // Drag/resize writes straight back to the store's LoadTimeline; coverLoads then grows
    // totalDurationSeconds if a Load was pulled past the current end, so the model can't silently
    // fall out of step with the canvas.
    setTimeline(coverLoads(timeline.with({ tracks: applyTimelineRows(timeline.tracks, rows) })));
  }

  function handleClickRow(e: MouseEvent, { row, time }: { row: TimelineRow; time: number }) {
    // The library's row click handler doesn't stop propagation, so clicking (or dragging) an
    // existing action bubbles up here too — without this guard every select/drag would also add a
    // brand-new Load underneath it. Only genuinely empty row background should add one.
    if ((e.target as HTMLElement).closest(".timeline-editor-action")) return;

    const load = createLoad(defaultKindForTrack(row.id), Math.round(time / SNAP_SECONDS) * SNAP_SECONDS);
    stageLoad(row.id, load);
  }

  return (
    <TimelineCanvas
      editorData={editorData}
      totalDurationSeconds={timeline.totalDurationSeconds}
      heads={<TrackLabelSidebar tracks={timeline.tracks} />}
      toolbar={
        <>
          <TotalLengthField />
          <ExchangeCaptureField />
          <ShortcutsHint />
        </>
      }
      onScrollMetricsChange={onScrollMetricsChange}
      interaction={{
        gridSnap: true,
        dragLine: true,
        autoScroll: true,
        onChange: handleChange,
        onClickAction: (_e, { action }) => selectLoad(action.id),
        onClickRow: handleClickRow,
        ...crossTrackDrag,
        onClickTimeArea: () => {
          selectLoad(null);
          return true;
        },
      }}
    />
  );
}
