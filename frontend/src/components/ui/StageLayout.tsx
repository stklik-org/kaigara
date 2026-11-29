import type { ReactNode } from "react";
import { ResizableRows, type ResizableRow } from "@/components/ui/ResizableRows";

/** One storage key for every stage, so the panes keep their size as you move Compose → Run →
 *  Analyze: the timeline sits at the same height on all three. */
const STAGE_PANE_SIZES_KEY = "kaigara.stage.paneSizes";

const TOP_MIN_HEIGHT = 150;
const TOP_DEFAULT_HEIGHT = 320;
const TOP_MAX_HEIGHT = 720;
const MIDDLE_MIN_HEIGHT = 156;
const BOTTOM_MIN_HEIGHT = 190;
const BOTTOM_DEFAULT_HEIGHT = 260;
const BOTTOM_MAX_HEIGHT = 640;

/**
 * The three-pane layout Compose, Run and Analyze share, top to bottom:
 *
 * - **top** — the selected Load's shape and request composition (editable on Compose, read-only
 *   on Run and Analyze), plus a third column per stage: the request catalogue (Compose), live
 *   execution (Run), the selection's totals (Analyze);
 * - **middle** — the timeline (`TimelineCanvas`), the `flex` pane that takes the leftover height;
 * - **bottom** — what the stage is *about*: expected request curves (Compose), the request/response
 *   log (Run), the charts and breakdowns of the selected Loads (Analyze).
 *
 * Panes are separated by draggable dividers and sized once for all three screens. `top` may be
 * omitted (Compose's Code view, whose editor is then the middle pane); `middleKey` names the middle
 * pane so that view's editor does not inherit the timeline's stored height.
 */
export function StageLayout({
  top,
  middle,
  middleKey = "timeline",
  bottom,
  bottomCollapsedHeight,
  bottomLabel = "Resize bottom panel",
}: {
  top?: ReactNode;
  middle: (height: number) => ReactNode;
  middleKey?: string;
  bottom: (height: number) => ReactNode;
  /** Pins the bottom pane to a thin strip (and freezes its divider). */
  bottomCollapsedHeight?: number;
  bottomLabel?: string;
}) {
  const rows: ResizableRow[] = [
    ...(top !== undefined
      ? [
          {
            key: "top",
            minHeight: TOP_MIN_HEIGHT,
            defaultHeight: TOP_DEFAULT_HEIGHT,
            maxHeight: TOP_MAX_HEIGHT,
            render: () => <div className="h-full border-b border-border bg-surface">{top}</div>,
          },
        ]
      : []),
    {
      key: middleKey,
      flex: true,
      minHeight: MIDDLE_MIN_HEIGHT,
      handleLabel: "Resize timeline panel",
      render: (height) => <div className="h-full border-y border-border bg-surface">{middle(height)}</div>,
    },
    {
      key: "bottom",
      minHeight: BOTTOM_MIN_HEIGHT,
      defaultHeight: BOTTOM_DEFAULT_HEIGHT,
      maxHeight: BOTTOM_MAX_HEIGHT,
      collapsedHeight: bottomCollapsedHeight,
      handleLabel: bottomLabel,
      render: (height) => <div className="h-full overflow-hidden border-t border-border bg-surface">{bottom(height)}</div>,
    },
  ];

  return <ResizableRows className="min-h-0 flex-1" storageKey={STAGE_PANE_SIZES_KEY} rows={rows} />;
}
