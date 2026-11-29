import { useState, type ReactNode } from "react";
import type { RunArchiveEntry } from "@kaigara/shared-types";
import { useApi } from "@/lib/api/ApiContext";
import { ArchivePickerDialog } from "./ArchivePickerDialog";
import { serverKey } from "./serverKey";

/**
 * "Open previous execution" as one reusable piece — the button's handler plus the dialog it opens —
 * so the Run and Analyze screens offer the same picker over the same `GET /api/runs/archive` list
 * rather than two copies of its loading/error bookkeeping. The list is re-fetched on every open:
 * a run that finished since the last open should be there.
 */
export function useArchivePicker(onSelect: (entry: RunArchiveEntry) => void): {
  openPicker: () => void;
  pickerDialog: ReactNode;
} {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<RunArchiveEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverNames, setServerNames] = useState<ReadonlyMap<string, string>>(new Map());

  function openPicker() {
    setOpen(true);
    setLoading(true);
    setError(null);
    // Best effort: without the saved connections a row just shows its URL instead of a name.
    api.connections.list().then(
      (connections) => setServerNames(new Map(connections.map((connection) => [serverKey(connection.baseUrl), connection.name]))),
      () => setServerNames(new Map()),
    );
    api.runs.archiveList().then(
      (found) => {
        setEntries(found);
        setLoading(false);
      },
      (cause: unknown) => {
        setError((cause as Error).message);
        setLoading(false);
      },
    );
  }

  const pickerDialog = open ? (
    <ArchivePickerDialog
      entries={entries}
      loading={loading}
      error={error}
      serverNames={serverNames}
      onSelect={(entry) => {
        setOpen(false);
        onSelect(entry);
      }}
      onDelete={async (entry) => {
        await api.runs.archiveDelete(entry.id);
        setEntries((current) => current?.filter((candidate) => candidate.id !== entry.id) ?? null);
      }}
      onClose={() => setOpen(false)}
    />
  ) : null;

  return { openPicker, pickerDialog };
}
