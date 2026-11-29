import { INSTANTANEOUS_WINDOW_SECONDS, type LoadShapeKind } from "@kaigara/shared-types";

/** One line under the Shape dropdown saying what each kind is for — Burst and Individual in
 *  particular look alike on the canvas (both occupy the fixed slot), but one is a paced rate and
 *  the other an exact count, and they compile to different k6 executors. */
const slot = `${INSTANTANEOUS_WINDOW_SECONDS} seconds`;
export const SHAPE_KIND_DESCRIPTIONS: Record<LoadShapeKind, string> = {
  ramp: "Rate changes linearly from one value to another over the load's duration.",
  constant: "One steady rate per second, held for the load's duration.",
  spike: `${slot} at a given rate per second, evenly paced (≈ rate × ${INSTANTANEOUS_WINDOW_SECONDS} requests).`,
  sine: "One full wave around a base rate over the load's duration.",
  bell: "One hump from 0 up to a peak rate and back to 0 over the load's duration.",
  individual: `Guaranteed N requests, as fast as possible, max ${slot}.`,
};
