import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoadTimeline, Scenario } from "@kaigara/shared-types";
import { makeTimeline } from "@/test/fixtures";
import * as chatClient from "./chatClient";
import { generateScenario } from "./generateScenario";
import type { LlmConfig } from "./llmConfig";
import { AssistError } from "./replyParsing";

const READY: LlmConfig = { provider: "openai", apiKey: "sk-test", model: "gpt-test" };

function replies(...texts: string[]) {
  const complete = vi.fn();
  for (const text of texts) complete.mockResolvedValueOnce(text);
  vi.spyOn(chatClient, "createChatClient").mockReturnValue({ complete } as unknown as chatClient.ChatClient);
  return complete;
}

/** Schema-valid, but its request carries no catalogue pick — the model "forgot" the bindings. */
const unpickedTimeline = () => JSON.stringify(makeTimeline());
/** The same document as a model that followed the CATALOGUE rules returns it. */
const validTimeline = () => {
  const data = JSON.parse(unpickedTimeline());
  Object.assign(data.tracks[0].loads[0].requests.requests[0], {
    templateId: "read-aas",
    bindings: { aasId: { strategy: "created-in-scenario", config: {} } },
  });
  return JSON.stringify(data);
};
const requestOf = (scenario: Scenario) => scenario.phases.method.tracks[0].loads[0].requests.requests[0];
const invalidTimeline = () => {
  const data = JSON.parse(validTimeline());
  data.tracks[0].loads[0].shape = { kind: "sawtooth" };
  return JSON.stringify(data);
};

describe("generateScenario", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("refuses an empty description and an unconfigured provider before calling the model", async () => {
    const complete = replies();
    await expect(generateScenario("   ", READY)).rejects.toThrow(AssistError);
    await expect(generateScenario("load", { ...READY, apiKey: "" })).rejects.toThrow(/Set up an AI provider/);
    expect(complete).not.toHaveBeenCalled();
  });

  it("wraps a valid first reply as a Scenario in a single round trip", async () => {
    const complete = replies(validTimeline());
    const scenario = await generateScenario("ten reads a second", READY);

    expect(complete).toHaveBeenCalledTimes(1);
    expect(scenario).toBeInstanceOf(Scenario);
    expect(scenario.name).toBe("Generated scenario");
    expect(scenario.description).toBe("ten reads a second");
    expect(scenario.phases.method).toBeInstanceOf(LoadTimeline);
  });

  it("accepts a reply wrapped in a code fence or a full scenario document", async () => {
    replies("```json\n" + validTimeline() + "\n```");
    await expect(generateScenario("x", READY)).resolves.toBeInstanceOf(Scenario);

    replies(JSON.stringify({ phases: { method: JSON.parse(validTimeline()) } }));
    await expect(generateScenario("x", READY)).resolves.toBeInstanceOf(Scenario);
  });

  it("sends one repair round trip carrying the model's own reply when the first is invalid", async () => {
    const bad = invalidTimeline();
    const complete = replies(bad, validTimeline());
    const scenario = await generateScenario("x", READY);

    expect(complete).toHaveBeenCalledTimes(2);
    const repairMessages = complete.mock.calls[1][0].messages as { role: string; content: string }[];
    expect(repairMessages.at(-2)).toEqual({ role: "assistant", content: bad });
    expect(repairMessages.at(-1)?.role).toBe("user");
    expect(scenario.phases.method).toBeInstanceOf(LoadTimeline);
  });

  it("gives up with a readable error after one failed repair", async () => {
    const complete = replies(invalidTimeline(), invalidTimeline());
    await expect(generateScenario("x", READY)).rejects.toThrow(/even after a correction attempt/);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("hands wrong or missing bindings back in the repair round, and keeps the model's corrected pick", async () => {
    const complete = replies(unpickedTimeline(), validTimeline());
    const scenario = await generateScenario("x", READY);

    expect(complete).toHaveBeenCalledTimes(2);
    const repair = (complete.mock.calls[1][0].messages as { content: string }[]).at(-1)?.content;
    expect(repair).toContain('tracks/0/loads/0/requests/requests/0: has no "templateId"');
    expect(requestOf(scenario).templateId).toBe("read-aas");
  });

  it("maps the requests itself when the repair still gets the bindings wrong", async () => {
    const complete = replies(unpickedTimeline(), unpickedTimeline());
    const scenario = await generateScenario("x", READY);

    expect(complete).toHaveBeenCalledTimes(2);
    expect(requestOf(scenario).templateId).toBe("read-aas");
    expect(requestOf(scenario).bindings).toEqual({ aasId: { strategy: "created-in-scenario", config: {} } });
  });

  it("falls back to the first, schema-valid reply when the bindings repair breaks the document", async () => {
    replies(unpickedTimeline(), invalidTimeline());
    const scenario = await generateScenario("x", READY);
    expect(requestOf(scenario).templateId).toBe("read-aas");

    replies(unpickedTimeline(), "sorry, no JSON");
    await expect(generateScenario("x", READY)).resolves.toBeInstanceOf(Scenario);
  });

  it("teaches the catalogue in the system prompt", async () => {
    const complete = replies(validTimeline());
    await generateScenario("x", READY);
    const system = (complete.mock.calls[0][0].messages as { content: string }[])[0].content;
    expect(system).toContain("CATALOGUE");
    expect(system).toContain('"Digital nameplate"');
  });

  it("truncates a long description for the one-line summary", async () => {
    replies(validTimeline());
    const scenario = await generateScenario("a".repeat(400), READY);
    expect(scenario.description?.length).toBe(160);
    expect(scenario.description?.endsWith("…")).toBe(true);
  });
});
