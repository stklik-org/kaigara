import { useState } from "react";
import type { RunArchiveEntry } from "@kaigara/shared-types";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Panel } from "@/components/ui/Panel";
import { serverKey } from "./serverKey";

const STATUS_TONE: Record<string, BadgeTone> = {
  completed: "pass",
  stopped: "warn",
  failed: "fail",
};

function formatCalledAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/**
 * "Open previous execution"'s picker — every run `GET /api/runs/archive` can still find, across
 * every backend restart. A plain list rather than a table: the fields per entry vary (a run that
 * never started has no status or totals yet), and a list degrades to "just the scenario name and
 * when" instead of a row full of blanks.
 */
export function ArchivePickerDialog({
  entries,
  loading,
  error,
  serverNames,
  onSelect,
  onDelete,
  onClose,
}: {
  entries: RunArchiveEntry[] | null;
  /** Saved connections' names by normalised base URL (see `serverKey`) — a row shows its target's
   *  name, with the URL on hover, and falls back to the bare URL for a server no longer saved. */
  serverNames?: ReadonlyMap<string, string>;
  loading: boolean;
  error: string | null;
  onSelect: (entry: RunArchiveEntry) => void;
  /** Deletes the run on the server; resolves once it is gone (and dropped from `entries`). */
  onDelete?: (entry: RunArchiveEntry) => Promise<void>;
  onClose: () => void;
}) {
  // At most one row asks "Sure?" at a time — opening another row's confirm closes the first.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="presentation" onClick={onClose}>
      <Panel
        role="dialog"
        aria-modal="true"
        aria-label="Open previous execution"
        className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden p-0"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="text-sm font-semibold text-ink">Open previous execution</div>
          <button type="button" onClick={onClose} title="Close" aria-label="Close" className="text-ink-muted hover:text-ink">
            ✕
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {loading && <div className="p-4 text-center text-[12px] text-ink-muted">Loading archived runs…</div>}
          {error && <div className="p-4 text-center text-[12px] text-status-fail">{error}</div>}
          {!loading && !error && entries?.length === 0 && (
            <div className="p-4 text-center text-[12px] text-ink-muted">
              No archived runs found. They live under <span className="font-mono">k6-logs/</span> (or wherever
              <span className="font-mono"> KAIGARA_LOG_DIR</span> points) and appear here once a run has at least compiled.
            </div>
          )}
          {!loading &&
            !error &&
            entries?.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center gap-1 rounded-md border border-transparent pr-2 hover:border-border-strong hover:bg-field"
              >
                <button
                  type="button"
                  onClick={() => onSelect(entry)}
                  className="flex min-w-0 flex-1 flex-col gap-1 px-3 py-2 text-left"
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-semibold text-ink">{entry.scenarioName}</span>
                    {entry.status && <Badge tone={STATUS_TONE[entry.status] ?? "neutral"}>{entry.status}</Badge>}
                    <span className="ml-auto flex-none text-[11px] text-ink-muted">{formatCalledAt(entry.calledAt)}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px] text-ink-muted">
                    <span className="truncate" title={entry.targetBaseUrl}>
                      {serverNames?.get(serverKey(entry.targetBaseUrl)) ?? entry.targetBaseUrl}
                    </span>
                    {entry.requests != null && (
                      <span className="flex-none">
                        · {entry.requests} req{entry.failed ? `, ${entry.failed} failed` : ""}
                      </span>
                    )}
                  </div>
                </button>
                {onDelete && (
                  <DeleteControl
                    label={entry.scenarioName}
                    confirming={confirmingId === entry.id}
                    onConfirmingChange={(next) => setConfirmingId(next ? entry.id : null)}
                    onDelete={() => onDelete(entry)}
                  />
                )}
              </div>
            ))}
        </div>
      </Panel>
    </div>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path
        d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * A row's red trash can, which turns into an inline "Sure? Delete Cancel" confirm — two clicks to
 * delete. The confirm is laid out right-aligned with Cancel last, so Cancel lands exactly where the
 * trash can was (and is larger): a double click on the trash can opens the confirm and then cancels
 * it, never deletes.
 */
function DeleteControl({
  label,
  confirming,
  onConfirmingChange,
  onDelete,
}: {
  label: string;
  confirming: boolean;
  onConfirmingChange: (confirming: boolean) => void;
  onDelete: () => Promise<void>;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function setConfirming(next: boolean) {
    setError(null);
    onConfirmingChange(next);
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        title="Delete this execution from the server"
        aria-label={`Delete ${label}`}
        className="flex h-7 w-7 flex-none items-center justify-center rounded-md text-status-fail hover:bg-status-fail-bg"
      >
        <TrashIcon />
      </button>
    );
  }

  return (
    <div className="flex flex-none flex-col items-end gap-1">
      <div className="flex items-center gap-2 text-[12px]">
        <span className="font-medium text-ink">Sure?</span>
        <button
          type="button"
          disabled={deleting}
          onClick={() => {
            setDeleting(true);
            setError(null);
            onDelete().then(
              () => setDeleting(false),
              (cause: unknown) => {
                setDeleting(false);
                setError((cause as Error).message);
              },
            );
          }}
          className="h-7 rounded-md border border-status-fail bg-status-fail px-2 font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {deleting ? "Deleting…" : "Delete"}
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={() => setConfirming(false)}
          className="h-7 min-w-7 rounded-md border border-border-strong bg-surface px-2 font-medium text-ink hover:bg-surface-sunken disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
      {error && <div className="max-w-56 text-right text-[11px] text-status-fail">{error}</div>}
    </div>
  );
}
