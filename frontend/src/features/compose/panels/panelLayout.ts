/** Layout constants shared by the info-row panels of Compose, Run and Analyze. */

/** The Load shape and Request composition columns open at the same width and share bounds, so the
 *  two inspectors read as a pair; the third column (Compose's catalogue, Run's live execution,
 *  Analyze's totals for the selection) is the flex column that takes the rest. */
export const INSPECTOR_COLUMN = { minWidth: 220, defaultFraction: 0.25, maxWidth: 640 } as const;

/** Width of the label column of an `InlineField` row — wide enough for "Amplitude rate/sec". */
export const INLINE_LABEL_CLASS = "w-[6.5rem] flex-none truncate text-[11px] text-ink-muted";
