import type { ServerConnection } from "@kaigara/shared-types";

/** Which server connection a run targets, switchable in the header of Compose and Run instead of a
 *  round trip to the Connect screen (see `useActiveConnection`). A native `<select>` rather than a
 *  custom dropdown: this is a single-choice list of names, which is exactly what it's for.
 *
 *  `fallbackLabel` names a value that is not (or no longer) in the list — the Run screen showing a
 *  run against a connection that has since been deleted, known only by its base URL. */
export function TargetConnectionSelect({
  connections,
  value,
  disabled = false,
  onActivate,
  title = "Which server connection a run against this scenario targets",
  fallbackLabel,
}: {
  connections: ServerConnection[];
  value: string | null;
  disabled?: boolean;
  onActivate: (id: string) => void;
  title?: string;
  fallbackLabel?: string;
}) {
  const known = value !== null && connections.some((connection) => connection.id === value);
  const showFallback = !known && fallbackLabel !== undefined;

  return (
    <label className="flex items-center gap-1.5 text-xs text-ink-muted">
      Server
      <select
        value={showFallback ? "__fallback" : known ? (value ?? "") : ""}
        disabled={disabled || connections.length === 0}
        onChange={(event) => onActivate(event.target.value)}
        title={title}
        aria-label="Target connection"
        className="max-w-[10rem] truncate rounded-md border border-border-strong bg-surface px-1.5 py-1 text-xs text-ink outline-none focus:border-accent disabled:opacity-60"
      >
        {showFallback && (
          <option value="__fallback" disabled>
            {fallbackLabel}
          </option>
        )}
        {connections.length === 0 && !showFallback && <option value="">No connections</option>}
        {!known && !showFallback && connections.length > 0 && <option value="">Select a target…</option>}
        {connections.map((connection) => (
          <option key={connection.id} value={connection.id}>
            {connection.name}
          </option>
        ))}
      </select>
    </label>
  );
}
