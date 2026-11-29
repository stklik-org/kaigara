import {
  collectLoadTimelineIssues,
  hasErrors,
  isInstantiableIdtaTemplate,
  parseLoadTimeline,
  type LoadTimeline,
  type LoadTimelineData,
  type ValidationIssue,
} from "@kaigara/shared-types";
import { adoptTemplates, type Adoption, type PickIssue } from "@/features/compose/catalog/adoptTemplates";
import { loadIdtaTemplates } from "@/features/compose/catalog/templateIndex";
import type { ChatClient, ChatMessage } from "./chatClient";
import { AssistError, parseReply, timelineDataFrom } from "./replyParsing";
import { scenarioRepairPrompt } from "./scenarioPrompt";

/**
 * The completion loop both assist flows share (`generateScenario`, `editTimeline`): ask, validate,
 * and at most **one** repair round-trip.
 *
 * Two gates, in order of how bad a failure is:
 *  1. The metamodel (`loadTimelineValidation`) — a reply that fails it cannot be used at all.
 *  2. The catalogue picks (`adoptTemplates`) — every request should carry a `templateId`/`bindings`
 *     that lower back to what it executes, or the editor cannot reopen it. A reply that fails only
 *     this gate is still usable: whatever the model got wrong is mapped deterministically instead.
 *
 * Either kind of problem triggers the single repair round (so the model gets its chance to do the
 * bindings itself), and both are reported in it. If the repaired reply breaks the metamodel while
 * the first one was sound, the first one is used — mapped — rather than failing outright.
 */

/** The IDTA template index, for validating "families" and sizing their payloads. Best effort: a
 *  failed load only means those picks cannot be checked against real names. */
export async function idtaFamilies(): Promise<string[]> {
  try {
    // Only the templates the engine can instantiate — the "IDTA template" payload offers no others.
    return (await loadIdtaTemplates()).map((template) => template.family).filter(isInstantiableIdtaTemplate);
  } catch {
    return [];
  }
}

type Candidate =
  | { ok: true; adoption: Adoption }
  | { ok: false; issues: ValidationIssue[] };

function evaluate(reply: string, trusted: LoadTimeline | undefined): Candidate {
  const parsed = timelineDataFrom(parseReply(reply));
  const issues = collectLoadTimelineIssues(parsed);
  if (hasErrors(issues)) return { ok: false, issues };
  return { ok: true, adoption: adoptTemplates(parseLoadTimeline(parsed as LoadTimelineData), trusted) };
}

function repairPrompt(schemaIssues: ValidationIssue[], pickIssues: PickIssue[]): string {
  const parts: string[] = [];
  if (schemaIssues.length > 0) parts.push(scenarioRepairPrompt(schemaIssues));
  if (pickIssues.length > 0) {
    const lines = pickIssues
      .slice(0, 30)
      .map((issue) => `- ${issue.path}: ${issue.message}`)
      .join("\n");
    parts.push(
      `These requests' "templateId"/"bindings" do not match the catalogue or do not describe what the request executes:\n${lines}\n\n` +
        `Fix them following the CATALOGUE rules (keep every other part of the document as it is). Return the corrected LoadTimeline JSON object. Output only the JSON.`,
    );
  }
  return parts.join("\n\n");
}

export async function completeTimeline(
  client: ChatClient,
  messages: ChatMessage[],
  {
    trusted,
    failure,
  }: {
    /** The document the model was asked to edit, whose untouched requests are the user's own. */
    trusted?: LoadTimeline;
    /** The user-facing sentence for "even the repair was invalid"; the issue summary is appended. */
    failure: (summary: string) => string;
  },
): Promise<LoadTimeline> {
  const firstReply = await client.complete({ messages });
  const first = evaluate(firstReply, trusted);
  if (first.ok && first.adoption.issues.length === 0) return first.adoption.timeline;

  const repairReply = await client.complete({
    messages: [
      ...messages,
      { role: "assistant", content: firstReply },
      { role: "user", content: repairPrompt(first.ok ? [] : first.issues, first.ok ? first.adoption.issues : []) },
    ],
  });

  let second: Candidate;
  try {
    second = evaluate(repairReply, trusted);
  } catch (error) {
    // A repair reply that is not even JSON: fall back to a usable first reply if there is one.
    if (first.ok) return first.adoption.timeline;
    throw error;
  }
  if (second.ok) return second.adoption.timeline;
  if (first.ok) return first.adoption.timeline;

  const summary = second.issues
    .filter((issue) => issue.severity === "error")
    .slice(0, 3)
    .map((issue) => `${issue.path || "<root>"}: ${issue.message}`)
    .join("; ");
  throw new AssistError(failure(summary));
}
