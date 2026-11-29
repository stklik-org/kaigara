import { useMemo, useState } from "react";
import type { RequestOperation } from "@kaigara/shared-types";
import { REQUEST_TEMPLATES, catalogIssues } from "../catalog/catalog";
import { useScenarioStore } from "../store/scenarioStore";
import { findLoad } from "../timeline/findLoad";
import type { CatalogTarget, RequestTemplate } from "../catalog/types";
import { draftForTemplate, type CatalogDraft } from "./catalogDraft";
import { MethodBadge } from "./MethodBadge";
import { OPERATION_COLOR } from "./operationStyle";
import { PanelLabel } from "./fields";
import { HelpTerm } from "@/components/ui/HelpTerm";
import { initBindings } from "../catalog/resolve";
import { engineGaps } from "../catalog/toRequestSpec";

/**
 * The catalogue — the payload editor's main panel, and the only way to add a request.
 *
 * Its contents are the JSON files under `catalog/request-templates/`, so this component contains
 * no knowledge of AAS endpoints at all: it filters, searches and renders whatever the folder holds.
 *
 * A request belongs to a Load, so with nothing selected on the timeline there is nowhere to put
 * one. The head still renders — one slim line of title, filter pills and search — but the cards
 * give way to a prompt, rather than offering 25 buttons that would each have to refuse.
 *
 * Cards are kept small on purpose (badge + title, path, a two-line summary): a pattern's parameters
 * are what the dialog that opens on click is for, so they are not repeated on the card.
 */

// No "All" pill: each filter is off ("all") until a pill is picked, and clicking the picked pill
// again turns it back off.
const OPERATIONS: RequestOperation[] = ["create", "read", "update", "delete", "query"];
const TARGETS: { value: CatalogTarget; label: string }[] = [
  { value: "aas", label: "AAS" },
  { value: "submodel", label: "Submodel" },
];

/** Pill-row filter — the catalogue's Operation/Target rows, and reused as-is by the Run screen's
 *  status-code filter (`RequestResponseView`) so "look similar to the catalogue filter" is
 *  literally the same component, not a lookalike. `counts` adds a live count per pill (the status
 *  filter wants one; the catalogue, kept to one slim line, does not); `label` is likewise optional.
 *  With `deselectedValue`, clicking the active pill again switches the filter off (to that value)
 *  instead of doing nothing — the catalogue's way of saying "all" without an "All" pill. */
export function FilterPills<T extends string>({
  label,
  value,
  options,
  counts,
  deselectedValue,
  onChange,
}: {
  label?: string;
  deselectedValue?: T;
  value: T;
  options: { value: T; label: string }[];
  counts?: Record<string, number>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1" role="group" aria-label={label}>
      {label && <div className="flex-none text-[10px] tracking-wide text-ink-muted uppercase">{label}</div>}
      <div className="flex min-w-0 flex-wrap gap-0.5">
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active && deselectedValue !== undefined ? deselectedValue : option.value)}
              title={active && deselectedValue !== undefined ? (label ? `Clear the ${label} filter` : "Clear filter") : undefined}
              className={`rounded-full border px-1.5 text-[10.5px] leading-[1.5] transition-colors ${
                active
                  ? "border-accent bg-accent text-white"
                  : "border-border-strong text-ink-muted hover:text-ink"
              }`}
            >
              {option.label}
              {counts && (
                <span className={`ml-1 text-[9.5px] ${active ? "opacity-75" : "opacity-60"}`}>{counts[option.value] ?? 0}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function matches(template: RequestTemplate, operation: RequestOperation | "all", target: CatalogTarget | "all", query: string): boolean {
  if (operation !== "all" && template.operation !== operation) return false;
  if (target !== "all" && template.target !== target && template.target !== "both") return false;
  if (query) {
    const haystack = `${template.title} ${template.summary} ${template.endpoint?.path ?? ""}`.toLowerCase();
    if (!haystack.includes(query.toLowerCase())) return false;
  }
  return true;
}

export function CataloguePanel({ onPick }: { onPick: (draft: CatalogDraft) => void }) {
  const [operation, setOperation] = useState<RequestOperation | "all">("all");
  const [target, setTarget] = useState<CatalogTarget | "all">("all");
  const [query, setQuery] = useState("");

  const timeline = useScenarioStore((s) => s.timeline);
  const selectedLoadId = useScenarioStore((s) => s.selectedLoadId);
  const pendingLoad = useScenarioStore((s) => s.pendingLoad);
  const selectedLoad = useMemo(
    () => findLoad(timeline, selectedLoadId, pendingLoad),
    [timeline, selectedLoadId, pendingLoad],
  );

  const issues = useMemo(catalogIssues, []);
  const shown = REQUEST_TEMPLATES.filter((template) => matches(template, operation, target, query));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* One line: title, the two filters, search. Overflowing pills are clipped rather than
          wrapped, so the filter never grows past a single row. */}
      <div className="flex h-8 flex-none items-center gap-3 overflow-hidden border-b border-border px-2">
        <div className="flex-none [&>div]:mb-0">
          <PanelLabel color="var(--color-accent)">Request catalogue</PanelLabel>
        </div>
        <FilterPills<RequestOperation | "all">
          label="Operation"
          value={operation}
          deselectedValue="all"
          onChange={setOperation}
          options={OPERATIONS.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))}
        />
        <FilterPills<CatalogTarget | "all"> label="Target" value={target} deselectedValue="all" onChange={setTarget} options={TARGETS} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="search…"
          aria-label="Search request patterns"
          className="ml-auto w-28 min-w-16 flex-shrink rounded border border-field-border bg-field px-1.5 py-0 text-[11.5px] text-ink outline-none focus:border-accent"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!selectedLoad && (
          <div className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center">
            <div className="text-[13px] text-ink-muted">Select a load on the timeline to add requests to it.</div>
            <div className="text-[11px] text-ink-muted">
              Every request belongs to one load, so there is nowhere to put one yet.
            </div>
          </div>
        )}

        {selectedLoad && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-1.5">
            {shown.map((template) => (
              <button
                key={template.id}
                type="button"
                onClick={() => onPick(draftForTemplate(template))}
                title={template.addDisabled ? `${template.title} — ${template.addDisabledReason}` : `Add ${template.title}\n${template.summary}`}
                aria-description={template.execution === "authoring" ? authoringExplanation(template) : undefined}
                className={`group relative flex flex-col gap-0.5 overflow-hidden rounded-md border border-border bg-surface py-1 pr-1.5 pl-2.5 text-left transition-colors hover:border-accent ${
                  template.addDisabled ? "opacity-50 saturate-50 hover:opacity-75" : ""
                }`}
              >
                <span
                  aria-hidden
                  className="absolute inset-y-0 left-0 w-[3px]"
                  style={{ background: OPERATION_COLOR[template.operation] }}
                />
                <div className="flex min-w-0 items-center gap-1.5">
                  <MethodBadge template={template} />
                  <span className="min-w-0 truncate text-[12px] font-semibold text-ink">{template.title}</span>
                  {template.execution === "authoring" && <AuthoringBadge template={template} />}
                </div>
                <div className="truncate font-mono text-[10px] text-ink-muted">
                  {template.kind === "composite" ? `${template.steps?.length ?? 0} steps` : template.endpoint?.path}
                </div>
                <div className="line-clamp-2 text-[10.5px] leading-snug text-ink-muted">{template.summary}</div>
              </button>
            ))}
          </div>
        )}
        {selectedLoad && shown.length === 0 && (
          <div className="p-6 text-center text-[12px] text-ink-muted">Nothing matches this filter.</div>
        )}
      </div>

      {issues.length > 0 && (
        <div className="flex-none border-t border-border bg-status-fail-bg px-2 py-1 text-[11px] text-status-fail">
          {issues.length} catalogue reference {issues.length === 1 ? "error" : "errors"}: {issues[0]}
        </div>
      )}
    </div>
  );
}

/** What an "authoring" card's engine run does instead, in the card's own terms — the first line of
 *  `engineGaps()` for its default parameters ("Issues GET … instead of …", or for a sequence, that
 *  it is not compiled), so the tooltip and the dialog can never disagree. */
function authoringFallback(template: RequestTemplate): string {
  return engineGaps(template, initBindings(template))[0] ?? "";
}

/** The badge's explanation as one plain sentence run — what the card's `aria-description` carries,
 *  since the hover popover inside a `<button>` cannot take keyboard focus. */
function authoringExplanation(template: RequestTemplate): string {
  return (
    "Authoring only: this pattern is recorded in the scenario exactly as configured, but the engine cannot send " +
    `this endpoint yet. ${authoringFallback(template)} Open the card to see everything it does differently.`
  );
}

function AuthoringBadge({ template }: { template: RequestTemplate }) {
  return (
    <HelpTerm
      underline={false}
      focusable={false}
      className="ml-auto flex-none rounded-full border border-status-warn bg-status-warn-bg px-1 text-[9px] text-status-warn"
      help={
        <>
          <span className="font-semibold">Authoring only.</span> Kaigara records this request pattern in the scenario exactly as
          you configure it, but the engine cannot send this endpoint yet.
          <span className="mt-1 block">{authoringFallback(template)}</span>
          <span className="mt-1 block text-ink-muted">Open the card to see everything it does differently.</span>
        </>
      }
    >
      authoring
    </HelpTerm>
  );
}
