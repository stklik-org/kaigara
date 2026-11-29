import { LoadTimeline, Scenario } from "@kaigara/shared-types";
import { createChatClient, type ChatMessage } from "./chatClient";
import { completeTimeline, idtaFamilies } from "./completeTimeline";
import { isLlmConfigReady, type LlmConfig } from "./llmConfig";
import { AssistError } from "./replyParsing";
import { scenarioSystemPrompt, scenarioUserPrompt } from "./scenarioPrompt";

/**
 * Description -> `Scenario`, via the configured LLM.
 *
 * The flow is: one completion with the schema- and catalogue-anchored system prompt, run through
 * `completeTimeline` (the same `loadTimelineValidation` gate the drop zone and backend use, then
 * the catalogue picks that make each request editable, with one repair round for either); then
 * wrap the timeline as a `Scenario` for
 * `scenarioStore.loadScenario`. The user always lands in Compose to review — nothing here runs a
 * benchmark.
 */

/** How many bytes of the description to keep as the generated scenario's one-line summary. */
const DESCRIPTION_SUMMARY_LIMIT = 160;

function toScenario(timeline: LoadTimeline, description: string): Scenario {
  const trimmed = description.trim();
  const summary =
    trimmed.length > DESCRIPTION_SUMMARY_LIMIT ? `${trimmed.slice(0, DESCRIPTION_SUMMARY_LIMIT - 1)}…` : trimmed;
  return new Scenario({
    id: `generated-${Date.now()}`,
    name: "Generated scenario",
    description: summary || undefined,
    phases: { preparation: [], preconditions: [], method: timeline, postconditions: [], cleanup: [] },
  });
}

export async function generateScenario(description: string, config: LlmConfig): Promise<Scenario> {
  if (!description.trim()) throw new AssistError("Enter a description first.");
  if (!isLlmConfigReady(config)) {
    throw new AssistError("Set up an AI provider first — open the settings (the gear button).");
  }

  const client = createChatClient(config);
  const messages: ChatMessage[] = [
    { role: "system", content: scenarioSystemPrompt(await idtaFamilies()) },
    { role: "user", content: scenarioUserPrompt(description) },
  ];

  const timeline = await completeTimeline(client, messages, {
    failure: (summary) =>
      `The model could not produce a valid scenario, even after a correction attempt (${summary}). Try rephrasing the description or a stronger model.`,
  });
  return toScenario(timeline, description);
}
