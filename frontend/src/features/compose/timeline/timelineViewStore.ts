import { create } from "zustand";
import { readNumberInRange, writeString } from "@/lib/storage";
import {
  SCALE_WIDTH_DEFAULT,
  SCALE_WIDTH_MAX,
  SCALE_WIDTH_MIN,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
} from "./timelineConstants";

const SCALE_WIDTH_KEY = "kaigara.timeline.scaleWidth";
const SIDEBAR_WIDTH_KEY = "kaigara.timeline.sidebarWidth";
const LEGACY_SIDEBAR_WIDTH_KEY = "kaigara.compose.sidebarWidth";

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

interface TimelineViewState {
  /** Px per major tick — the zoom level. */
  scaleWidth: number;
  /** Width of the track-head column, px. */
  sidebarWidth: number;
  setScaleWidth: (scaleWidth: number) => void;
  setSidebarWidth: (sidebarWidth: number) => void;
}

/**
 * How the timeline canvas is *viewed* — zoom and head-column width — shared by Compose, Run and
 * Analyze rather than owned per screen, so moving from one stage to the next keeps the canvas
 * exactly as it was: same zoom, same column, same pixel for the same second. Presentation only;
 * nothing here is part of the scenario document. Persisted per browser.
 */
export const useTimelineViewStore = create<TimelineViewState>((set) => ({
  scaleWidth: readNumberInRange(SCALE_WIDTH_KEY, SCALE_WIDTH_MIN, SCALE_WIDTH_MAX) ?? SCALE_WIDTH_DEFAULT,
  sidebarWidth:
    readNumberInRange(SIDEBAR_WIDTH_KEY, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX) ??
    // Where Compose kept it before the width was shared, so an existing preference carries over.
    readNumberInRange(LEGACY_SIDEBAR_WIDTH_KEY, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX) ??
    SIDEBAR_WIDTH_DEFAULT,
  setScaleWidth: (scaleWidth) => {
    const next = clamp(scaleWidth, SCALE_WIDTH_MIN, SCALE_WIDTH_MAX);
    writeString(SCALE_WIDTH_KEY, String(next));
    set({ scaleWidth: next });
  },
  setSidebarWidth: (sidebarWidth) => {
    const next = clamp(sidebarWidth, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX);
    writeString(SIDEBAR_WIDTH_KEY, String(Math.round(next)));
    set({ sidebarWidth: next });
  },
}));
