import type { ReactNode } from "react";

const TONE = {
  warn: "border-status-warn/40 bg-status-warn-bg text-status-warn",
  fail: "border-status-fail/40 bg-status-fail-bg text-status-fail",
} as const;

export interface Notice {
  key: string;
  tone: keyof typeof TONE;
  text: ReactNode;
}

/**
 * Caveats on the numbers in a side panel — dropped requests, composition warnings, a live
 * snapshot, a failed refresh — as tinted boxes at the top of the panel they qualify (Run's live
 * execution, Analyze's totals), rather than full-width strips above the whole page.
 *
 * `contain: inline-size` plus `overflow-wrap: anywhere`: a long notice (k6 script names are one
 * unbreakable 80-character word) wraps to the pane's width instead of widening the pane, which
 * sizes itself from its content's natural width.
 */
export function NoticeList({ notices }: { notices: Notice[] }) {
  if (notices.length === 0) return null;
  return (
    <ul className="flex-none space-y-1.5 [contain:inline-size]">
      {notices.map((notice) => (
        <li
          key={notice.key}
          role={notice.tone === "fail" ? "alert" : "status"}
          className={`rounded-md border px-2.5 py-1.5 text-[12px] leading-snug [overflow-wrap:anywhere] ${TONE[notice.tone]}`}
        >
          {notice.text}
        </li>
      ))}
    </ul>
  );
}
