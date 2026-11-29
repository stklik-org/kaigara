import type { RunView } from "@kaigara/shared-types";
import type { Notice } from "@/components/ui/NoticeList";

/** What the live execution panel has to qualify its numbers with: an archived run that could not
 *  be reopened, the compiler's composition warnings (every one of them, not just the first), and
 *  dropped requests — reported as observed, not interpreted; Analyze breaks them down by Load and
 *  time. */
export function runNotices(run: Pick<RunView, "warnings"> | null, dropped: number, archiveOpenError: string | null): Notice[] {
  if (!run) return [];
  const notices: Notice[] = [];
  if (archiveOpenError) notices.push({ key: "archive", tone: "fail", text: archiveOpenError });
  if (run.warnings.length === 1) {
    notices.push({ key: "warnings", tone: "warn", text: `1 composition warning — ${run.warnings[0].message}` });
  } else if (run.warnings.length > 1) {
    notices.push({
      key: "warnings",
      tone: "warn",
      text: (
        <>
          {run.warnings.length} composition warnings:
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {run.warnings.map((warning, i) => (
              <li key={i}>{warning.message}</li>
            ))}
          </ul>
        </>
      ),
    });
  }
  if (dropped > 0) {
    notices.push({
      key: "dropped",
      tone: "warn",
      text: `${dropped.toLocaleString("en-US")} request${dropped === 1 ? " was" : "s were"} dropped: scheduled, but never sent, because the load generator had no free worker at that moment. Analyze shows which Loads and when.`,
    });
  }
  return notices;
}
