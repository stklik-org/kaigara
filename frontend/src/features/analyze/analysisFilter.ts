import type { AnalysisLoadRef } from "@kaigara/shared-types";

/**
 * The Analyze screen's filter is one set of selected `loadId`s, built on the read-only timeline:
 * clicking a Load toggles it, clicking a track head toggles all of that Track's Loads. Selecting
 * nothing and selecting everything mean the same thing, the whole run, so neither sends a
 * filter. The backend narrows by `loadId` only (`GET /api/runs/:id/analysis?loadId=`).
 */

/** The `loadId`s to send: `null` for the whole run (nothing, or every Load, selected), otherwise
 *  the selected ones in run order. */
export function resolveLoadIds(loads: readonly AnalysisLoadRef[], selected: ReadonlySet<string>): string[] | null {
  const chosen = loads.filter((load) => selected.has(load.loadId)).map((load) => load.loadId);
  return chosen.length === 0 || chosen.length === loads.length ? null : chosen;
}

/** `set` with `value` added if absent, removed if present — a new Set, never mutated in place. */
export function toggled<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

/** A track-head click: selects every one of `trackLoadIds` unless they are all selected already,
 *  in which case it deselects them. */
export function toggledTrack(selected: ReadonlySet<string>, trackLoadIds: readonly string[]): Set<string> {
  const next = new Set(selected);
  const allSelected = trackLoadIds.length > 0 && trackLoadIds.every((id) => next.has(id));
  for (const id of trackLoadIds) {
    if (allSelected) next.delete(id);
    else next.add(id);
  }
  return next;
}

/** How much of a Track the selection covers — its head's highlight. */
export function trackSelectionOf(selected: ReadonlySet<string>, trackLoadIds: readonly string[]): "all" | "some" | "none" {
  const count = trackLoadIds.filter((id) => selected.has(id)).length;
  if (count === 0) return "none";
  return count === trackLoadIds.length ? "all" : "some";
}
