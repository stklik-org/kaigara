import { useEffect, useState } from "react";
import type { Load, RequestSpec } from "@kaigara/shared-types";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { requestTemplate } from "../compose/catalog/catalog";
import { resolveRequest, sampleOf, strategyDef } from "../compose/catalog/resolve";
import { engineGaps } from "../compose/catalog/toRequestSpec";
import { MethodBadge } from "../compose/panels/MethodBadge";
import { NoLoadSelected, PanelLabel } from "../compose/panels/fields";
import { ParameterDialog } from "../compose/panels/ParameterDialog";
import { OPERATION_COLOR, OPERATION_METHOD } from "../compose/panels/operationStyle";

/**
 * Read-only sibling of Compose's `CompositionPanel` — same rows (method badge, resolved path,
 * parameter chips, weight/share), no inputs and no Edit/Duplicate/Remove: a run in progress
 * already executed a compiled plan, and this only shows what that plan was built from.
 *
 * Clicking a row opens that request's configuration in Compose's `ParameterDialog`, read-only — the
 * same view it was authored in, plus the spec exactly as it executed. Rendered on both the Run and
 * the Analyze screen (through `LoadInspector`).
 */
export function RunCompositionPanel({ load }: { load: Load | undefined }) {
  const [shown, setShown] = useState<RequestSpec | null>(null);

  if (!load) {
    return (
      <div className="p-2">
        <PanelLabel color="var(--color-accent)">Request composition</PanelLabel>
        <NoLoadSelected />
      </div>
    );
  }

  const specs = load.requests.requests;
  const totalWeight = specs.reduce((sum, spec) => sum + spec.weight, 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-none items-center gap-2 px-2 pt-2">
        <PanelLabel color="var(--color-accent)">Request composition</PanelLabel>
        <span className="ml-auto pb-1.5 text-[11px] text-ink-muted">{specs.length}</span>
      </div>

      {specs.length > 0 && (
        <div className="flex-none px-2 pb-1.5">
          <div className="flex h-2 overflow-hidden rounded-sm bg-field" title="Share of this load's requests">
            {specs.map((spec) => (
              <span
                key={spec.id}
                style={{
                  width: `${totalWeight ? (spec.weight / totalWeight) * 100 : 0}%`,
                  background: OPERATION_COLOR[spec.operation],
                }}
              />
            ))}
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {specs.length === 0 && <div className="p-4 text-center text-[12px] text-ink-muted">This load sends no requests.</div>}

        {specs.map((spec) => {
          const template = spec.templateId ? requestTemplate(spec.templateId) : undefined;
          const share = totalWeight ? Math.round((spec.weight / totalWeight) * 100) : 0;
          const resolved = template ? resolveRequest(template, spec.bindings ?? {}) : null;
          const gaps = template ? engineGaps(template, spec.bindings ?? {}) : [];

          return (
            <button
              key={spec.id}
              type="button"
              onClick={() => setShown(spec)}
              aria-label={`Show the configuration of ${template?.title ?? `${spec.operation} ${spec.target}`}`}
              title="Show the configuration this request ran with"
              className="grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-1.5 border-b border-border px-2 py-1.5 text-left transition-colors hover:bg-surface-sunken focus-visible:bg-surface-sunken focus-visible:outline-none"
            >
              {template ? (
                <MethodBadge template={template} />
              ) : (
                <span className="inline-flex flex-none items-center rounded border border-border-strong bg-surface-sunken px-1.5 py-0.5 text-[10px] font-bold text-ink-muted">
                  {OPERATION_METHOD[spec.operation]}
                </span>
              )}

              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="truncate text-[12px] font-semibold text-ink">
                    {template?.title ?? `${spec.operation} ${spec.target}`}
                  </span>
                  {resolved && (
                    <span className="truncate font-mono text-[10px] text-ink-muted" title={resolved.path}>
                      {resolved.path}
                    </span>
                  )}
                </div>

                {template ? (
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {(template.parameters ?? []).map((parameter) => {
                      const binding = spec.bindings?.[parameter.id];
                      const strategy = strategyDef(parameter, binding?.strategy);
                      const negative = (strategy?.expect?.[0] ?? 0) >= 400;
                      return (
                        <span
                          key={parameter.id}
                          title={`${parameter.label}: ${sampleOf(parameter, binding)}`}
                          className={`max-w-full truncate rounded-full border px-1.5 text-[9.5px] ${
                            negative
                              ? "border-status-warn bg-status-warn-bg text-status-warn"
                              : "border-border-strong text-ink-muted"
                          }`}
                        >
                          {parameter.label}: {strategy?.label}
                        </span>
                      );
                    })}
                    {resolved && resolved.expect.length > 0 && (
                      <span className="rounded-full border border-border-strong px-1.5 text-[9.5px] text-ink-muted">
                        expect {resolved.expect.join("/")}
                      </span>
                    )}
                    {gaps.length > 0 && (
                      <span
                        title={gaps.join("\n")}
                        className="rounded-full border border-status-warn bg-status-warn-bg px-1.5 text-[9.5px] text-status-warn"
                      >
                        approximated ×{gaps.length}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="mt-0.5 flex items-center gap-1">
                    <span
                      className="rounded-full px-1.5 text-[9.5px] font-semibold text-white"
                      style={{ background: OPERATION_COLOR[spec.operation] }}
                    >
                      {spec.operation} {spec.target}
                    </span>
                    <span className="rounded-full border border-border-strong px-1.5 text-[9.5px] text-ink-muted">
                      {spec.generator.label}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                <span>{spec.weight}</span>
                <span className="w-8 text-right font-mono text-[10px]">{share}%</span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex flex-none items-center gap-2 border-t border-border px-2 py-1 text-[11px] text-ink-muted">
        <span>Σ weight {totalWeight}</span>
      </div>

      {shown && <RequestConfigurationDialog spec={shown} share={totalWeight ? Math.round((shown.weight / totalWeight) * 100) : 0} onClose={() => setShown(null)} />}
    </div>
  );
}

/** The read-only configuration of one request that ran: Compose's dialog when the request came from
 *  a catalogue card, otherwise (hand-written, or older than the catalogue) the spec itself. */
function RequestConfigurationDialog({ spec, share, onClose }: { spec: RequestSpec; share: number; onClose: () => void }) {
  const template = spec.templateId ? requestTemplate(spec.templateId) : undefined;
  if (template) {
    return (
      <ParameterDialog
        readOnly
        spec={spec}
        share={share}
        draft={{ templateId: template.id, weight: spec.weight, bindings: spec.bindings ?? {}, editingRequestId: spec.id }}
        onClose={onClose}
      />
    );
  }
  return <PlainSpecDialog spec={spec} share={share} onClose={onClose} />;
}

function PlainSpecDialog({ spec, share, onClose }: { spec: RequestSpec; share: number; onClose: () => void }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="presentation" onClick={onClose}>
      <Panel
        role="dialog"
        aria-modal="true"
        aria-label={`${spec.operation} ${spec.target} (read-only)`}
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden p-0"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center gap-2 border-b border-border px-4 py-3">
          <span
            className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
            style={{ background: OPERATION_COLOR[spec.operation] }}
          >
            {spec.operation} {spec.target}
          </span>
          <span className="ml-auto rounded-full border border-border-strong bg-surface-sunken px-2 py-0.5 text-[11px] text-ink-muted">
            read-only · as configured for this run
          </span>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="mb-2 text-[12px] text-ink-muted">
            This request was not made from a catalogue card, so there is no configuration to show beyond the spec itself.
          </div>
          <pre
            aria-label="Request spec as executed"
            className="overflow-auto rounded border border-border bg-surface-sunken p-2 font-mono text-[11px] leading-relaxed whitespace-pre text-ink"
          >
            {JSON.stringify(spec.toJSON(), null, 2)}
          </pre>
        </div>
        <footer className="flex items-center gap-2 border-t border-border px-4 py-3">
          <div className="min-w-0 flex-1 truncate text-[11px] text-ink-muted">
            Weight {spec.weight} · {share}% of this load's requests
          </div>
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        </footer>
      </Panel>
    </div>
  );
}
