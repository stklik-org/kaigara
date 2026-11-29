import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Timeline, type TimelineEditor, type TimelineState } from "@xzdarcy/react-timeline-editor";
import type { TimelineRow } from "@xzdarcy/timeline-engine";
import "@xzdarcy/react-timeline-editor/dist/react-timeline-editor.css";
import "./timeline-theme.css";
import { renderAction } from "./ActionRenderer";
import { renderScale } from "./ScaleRenderer";
import { formatMMSS } from "./formatTime";
import { buildEffects } from "./timelineAdapters";
import { ROW_HEIGHT, SCALE_SECONDS, TIMELINE_START_LEFT, TIME_AREA_HEIGHT } from "./timelineConstants";
import { useTimelineViewStore } from "./timelineViewStore";
import { ZoomControl } from "./ZoomControl";

/** How far an arrow key nudges the track-head column, px. */
const SIDEBAR_KEYBOARD_STEP = 12;
/** The library virtualizes rows/actions via react-virtualized, whose actual scrolling DOM node
 *  lives at this selector — not part of any public API, so this is somewhat brittle across library
 *  upgrades, but it is the only way to mirror horizontal scroll onto Compose's overlay chart and
 *  vertical scroll onto the head column (there is no onScroll prop on either axis). */
const SCROLL_GRID_SELECTOR = ".timeline-editor-edit-area .ReactVirtualized__Grid";

const effects = buildEffects();

export interface ScrollMetrics {
  scrollLeft: number;
  viewportWidth: number;
  contentWidth: number;
}

/** The draggable seam between the track-head column and the grid. Overlaid on the boundary so it
 *  takes no layout width, which is what keeps the grid and Compose's overlay chart's plot starting
 *  at the same x. */
function SidebarResizeHandle({ width, onChange }: { width: number; onChange: (width: number) => void }) {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  function begin(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault();
    drag.current = { startX: e.clientX, startWidth: width };
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  }

  function move(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    onChange(drag.current.startWidth + (e.clientX - drag.current.startX));
  }

  function end(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize track name column"
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onChange(width + (e.key === "ArrowLeft" ? -1 : 1) * SIDEBAR_KEYBOARD_STEP);
      }}
      style={{ left: width }}
      className="group absolute inset-y-0 z-30 w-2 cursor-col-resize touch-none focus-visible:outline-none"
    >
      {/* Sits exactly on the seam (the head column's own border-r is the resting line); a 2px
          accent bar fades in on hover/focus. */}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-0.5 -translate-x-1/2 rounded-full bg-accent opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
    </div>
  );
}

/** What a screen may add to the library's `<Timeline>`: its interaction props (drag, click,
 *  snapping). Geometry — scale, zoom, row height, start inset, minimum length — is deliberately not
 *  in here: it is fixed by this component, which is the whole point of it. */
export type TimelineInteractionProps = Pick<
  TimelineEditor,
  | "onChange"
  | "onClickAction"
  | "onClickRow"
  | "onClickTimeArea"
  | "onActionMoveStart"
  | "onActionMoveEnd"
  | "gridSnap"
  | "dragLine"
  | "autoScroll"
  | "disableDrag"
>;

/**
 * The one timeline canvas every stage renders — Compose edits it, Run plays it, Analyze filters
 * by it — so the three cannot drift apart in size or look: the same toolbar row, the same
 * resizable track-head column, the same row height, time ruler, end-of-scenario marker and zoom
 * (the last two from {@link useTimelineViewStore}, shared across screens). What differs per screen
 * is only what it puts in the head column (`heads`), the toolbar's left side, and which
 * interaction props it hands the library.
 *
 * The library has no concept of a track label column, so `heads` is rendered beside it, kept in
 * sync purely by using the same `ROW_HEIGHT` for both, with the grid's vertical scroll mirrored
 * onto the head column imperatively — no state, no re-render.
 */
export function TimelineCanvas({
  editorData,
  totalDurationSeconds,
  heads,
  toolbar,
  cursorSeconds,
  onScrollMetricsChange,
  interaction,
}: {
  editorData: TimelineRow[];
  totalDurationSeconds: number;
  /** The head column's rows, one per track, `ROW_HEIGHT` each (plus anything after them). */
  heads: ReactNode;
  /** Rendered left of the zoom control, in the canvas's own toolbar row. */
  toolbar?: ReactNode;
  /** Shows the playhead at this time; omitted, there is no playhead. */
  cursorSeconds?: number;
  onScrollMetricsChange?: (metrics: ScrollMetrics) => void;
  interaction?: TimelineInteractionProps;
}) {
  const scaleWidth = useTimelineViewStore((s) => s.scaleWidth);
  const setScaleWidth = useTimelineViewStore((s) => s.setScaleWidth);
  const sidebarWidth = useTimelineViewStore((s) => s.sidebarWidth);
  const setSidebarWidth = useTimelineViewStore((s) => s.setSidebarWidth);
  const timelineRef = useRef<TimelineState>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const headsScrollRef = useRef<HTMLDivElement>(null);
  const lastMetricsRef = useRef<ScrollMetrics | null>(null);
  const metricsCallbackRef = useRef(onScrollMetricsChange);
  // Local mirror of the grid's horizontal scroll, only so the end-of-scenario marker can track it.
  const [scrollLeft, setScrollLeft] = useState(0);

  useEffect(() => {
    metricsCallbackRef.current = onScrollMetricsChange;
    if (lastMetricsRef.current) onScrollMetricsChange?.(lastMetricsRef.current);
  }, [onScrollMetricsChange]);

  useEffect(() => {
    if (cursorSeconds !== undefined) timelineRef.current?.setTime(cursorSeconds);
  }, [cursorSeconds]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    let gridEl: HTMLElement | null = null;
    let rafId = 0;

    function handleScroll() {
      if (!gridEl) return;
      const metrics: ScrollMetrics = {
        scrollLeft: gridEl.scrollLeft,
        viewportWidth: gridEl.clientWidth,
        contentWidth: gridEl.scrollWidth,
      };
      const previous = lastMetricsRef.current;
      if (
        !previous ||
        previous.scrollLeft !== metrics.scrollLeft ||
        previous.viewportWidth !== metrics.viewportWidth ||
        previous.contentWidth !== metrics.contentWidth
      ) {
        lastMetricsRef.current = metrics;
        setScrollLeft(metrics.scrollLeft);
        metricsCallbackRef.current?.(metrics);
      }
      // An imperative DOM write avoids a React state round-trip and keeps the two halves
      // pixel-locked.
      if (headsScrollRef.current) headsScrollRef.current.scrollTop = gridEl.scrollTop;
    }

    // The grid node is created by the library, so it may not exist on the first frame.
    function attach() {
      gridEl = wrapper!.querySelector(SCROLL_GRID_SELECTOR);
      if (!gridEl) {
        rafId = requestAnimationFrame(attach);
        return;
      }
      gridEl.addEventListener("scroll", handleScroll);
      handleScroll();
    }
    attach();

    return () => {
      cancelAnimationFrame(rafId);
      gridEl?.removeEventListener("scroll", handleScroll);
    };
  }, [scaleWidth, totalDurationSeconds, editorData.length]);

  // The library sizes its scrollable extent to the furthest action (plus headroom) but never below
  // `minScaleCount` ticks — so pinning that to the scenario's total length makes the rendered
  // timeline exactly as long as `totalDurationSeconds` whenever nothing hangs past it.
  // `maxScaleCount` is left unbounded so a Load can still be dragged out past the end on Compose.
  const minScaleCount = Math.max(1, Math.ceil(totalDurationSeconds / SCALE_SECONDS));

  // x (px, relative to the <Timeline> wrapper) of the totalDurationSeconds gridline, following the
  // library's own time→pixel mapping, minus how far the grid is scrolled. Hidden once it scrolls
  // off the left edge so it can't paint over the head column.
  const endMarkerLeft = TIMELINE_START_LEFT + (totalDurationSeconds / SCALE_SECONDS) * scaleWidth - scrollLeft;

  return (
    <div className="flex h-full w-full flex-col">
      {/* Fixed height, so a screen with nothing but the zoom control in it has the same toolbar
          row — and therefore the same canvas origin — as Compose with its fields. */}
      <div className="flex h-9 flex-none items-center justify-between gap-3 px-2">
        <div className="flex min-w-0 flex-1 items-center gap-5">{toolbar}</div>
        <ZoomControl scaleWidth={scaleWidth} onChange={setScaleWidth} />
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div className="flex flex-none flex-col border-r border-border bg-surface" style={{ width: sidebarWidth }}>
          {/* Mirrors .timeline-editor-time-area — same height, same border-bottom, so every head
              below is pixel-aligned with the library's own rows. */}
          <div className="flex-none border-b border-border bg-surface-sunken" style={{ height: TIME_AREA_HEIGHT }} />
          {/* overflow-y: hidden so the grid's scrollTop can be mirrored here without a second
              scrollbar. */}
          <div ref={headsScrollRef} className="flex-1 overflow-y-hidden">
            {heads}
          </div>
        </div>
        <SidebarResizeHandle width={sidebarWidth} onChange={setSidebarWidth} />
        <div ref={wrapperRef} className="relative min-w-0 flex-1 overflow-hidden">
          {endMarkerLeft >= 0 && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 z-20 border-l-2 border-dashed"
              style={{ left: endMarkerLeft, borderColor: "var(--color-ink-muted)" }}
            >
              <span
                className="absolute left-1 rounded px-1 py-px text-[9px] font-semibold whitespace-nowrap"
                style={{ top: TIME_AREA_HEIGHT + 3, background: "var(--color-ink-muted)", color: "var(--color-surface)" }}
              >
                End {formatMMSS(totalDurationSeconds)}
              </span>
            </div>
          )}
          <Timeline
            ref={timelineRef}
            editorData={editorData}
            effects={effects}
            scale={SCALE_SECONDS}
            scaleWidth={scaleWidth}
            minScaleCount={minScaleCount}
            startLeft={TIMELINE_START_LEFT}
            rowHeight={ROW_HEIGHT}
            hideCursor={cursorSeconds === undefined}
            getActionRender={renderAction}
            getScaleRender={renderScale}
            {...interaction}
          />
        </div>
      </div>
    </div>
  );
}
