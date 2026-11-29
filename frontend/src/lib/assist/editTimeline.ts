import type { LoadTimeline } from "@kaigara/shared-types";
import { createChatClient, type ChatMessage } from "./chatClient";
import { completeTimeline, idtaFamilies } from "./completeTimeline";
import { isLlmConfigReady, type LlmConfig } from "./llmConfig";
import { AssistError } from "./replyParsing";
import { editSystemPrompt, editUserPrompt } from "./scenarioPrompt";

/**
 * `(currentTimeline, instruction) -> editedTimeline`, via the configured LLM — the Compose "edit
 * with AI" button.
 *
 * The current document is sent as JSON in the prompt and the model returns the whole updated
 * document (not a diff — the metamodel has no patch format, and a full replacement round-trips
 * through the same `loadTimelineValidation` gate as a hand-edit in the Code view). The shared
 * `completeTimeline` loop validates it, gives every new or changed request a catalogue pick (the
 * model's own, or a mapped one) and allows one repair round. The current timeline goes in as
 * `trusted`, so requests the edit did not touch stay exactly as the user had them. The caller
 * replaces the store's timeline with the result; the user sees the change on the canvas.
 */
export async function editTimeline(
  current: LoadTimeline,
  instruction: string,
  config: LlmConfig,
): Promise<LoadTimeline> {
  if (!instruction.trim()) throw new AssistError("Describe the change first.");
  if (!isLlmConfigReady(config)) {
    throw new AssistError("Set up an AI provider first — open the settings (the gear button).");
  }

  const client = createChatClient(config);
  const currentJson = JSON.stringify(current.toJSON(), null, 2);
  const messages: ChatMessage[] = [
    { role: "system", content: editSystemPrompt(await idtaFamilies()) },
    { role: "user", content: editUserPrompt(currentJson, instruction) },
  ];

  return completeTimeline(client, messages, {
    trusted: current,
    failure: (summary) =>
      `The model's edit did not produce a valid timeline, even after a correction attempt (${summary}). Try a simpler instruction or a stronger model.`,
  });
}
