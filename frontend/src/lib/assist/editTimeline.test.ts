import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestComposition, RequestSpec } from "@kaigara/shared-types";
import { makeLoad, makeTimeline } from "@/test/fixtures";
import * as chatClient from "./chatClient";
import { editTimeline } from "./editTimeline";
import type { LlmConfig } from "./llmConfig";

const READY: LlmConfig = { provider: "openai", apiKey: "sk-test", model: "gpt-test" };

function replies(...texts: string[]) {
  const complete = vi.fn();
  for (const text of texts) complete.mockResolvedValueOnce(text);
  vi.spyOn(chatClient, "createChatClient").mockReturnValue({ complete } as unknown as chatClient.ChatClient);
  return complete;
}

/** A user's document with one hand-written, mint-less create — no catalogue pick. */
function current() {
  const base = makeTimeline();
  const create = new RequestSpec({
    id: "mine",
    operation: "create",
    target: "shell",
    weight: 1,
    generator: RequestSpec.fromJSON({ id: "x", operation: "create", target: "shell", weight: 1, generator: { kind: "randomized", sizeBytes: 300 } }).generator,
  });
  const load = makeLoad("load-1").with({ requests: new RequestComposition([create]) });
  return base.with({ tracks: [base.tracks[0].with({ loads: [load] })] });
}

describe("editTimeline", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("does not ask the model to fix the user's untouched requests, nor changes what they run", async () => {
    const before = current();
    const edited = before.toJSON();
    edited.tracks[0].loads.push({
      id: "new-load",
      startSeconds: 20,
      durationSeconds: 10,
      shape: { kind: "constant", ratePerSec: 5 },
      requests: {
        requests: [
          {
            id: "q",
            operation: "query",
            target: "submodel",
            weight: 1,
            generator: { kind: "randomized", sizeBytes: 0 },
            templateId: "list-submodels",
            bindings: { pageSize: { strategy: "fixed", config: { limit: 20, paging: "first page only" } } },
          },
        ],
      },
    });
    const complete = replies(JSON.stringify(edited));
    const result = await editTimeline(before, "add a query load", READY);

    expect(complete).toHaveBeenCalledTimes(1);
    const [untouched, added] = result.tracks[0].loads;
    expect(untouched.requests.requests[0].toJSON()).toEqual(before.tracks[0].loads[0].requests.requests[0].toJSON());
    expect(added.requests.requests[0].templateId).toBe("list-submodels");
  });
});
