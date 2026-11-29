import { describe, expect, it } from "vitest";
import { AssistError, extractJsonObject, parseReply, timelineDataFrom } from "./replyParsing";

describe("extractJsonObject", () => {
  it("returns a bare object unchanged", () => {
    expect(extractJsonObject('{"a":1}')).toBe('{"a":1}');
  });

  it("unwraps a code fence, with or without a language tag", () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extractJsonObject('```\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("tolerates prose before and after the object", () => {
    expect(extractJsonObject('Here you go: {"a":{"b":2}} Hope that helps!')).toBe('{"a":{"b":2}}');
  });

  it("is not fooled by braces inside strings, escaped quotes included", () => {
    const text = '{"a":"}{ \\" }"}';
    expect(extractJsonObject(`x ${text} y`)).toBe(text);
  });

  it("reports a reply with no JSON, and one that was cut off", () => {
    expect(() => extractJsonObject("sorry, I can't")).toThrow(AssistError);
    expect(() => extractJsonObject('{"a": {"b": 1}')).toThrow(/cut off/);
  });
});

describe("parseReply", () => {
  it("parses the extracted object", () => {
    expect(parseReply('```json\n{"a":[1,2]}\n```')).toEqual({ a: [1, 2] });
  });

  it("wraps a syntax error in an AssistError that keeps the cause", () => {
    try {
      parseReply("{a:1}");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AssistError);
      expect((error as AssistError).cause).toBeInstanceOf(SyntaxError);
    }
  });
});

describe("timelineDataFrom", () => {
  it("unwraps phases.method when the model returned a whole scenario", () => {
    expect(timelineDataFrom({ phases: { method: { tracks: [] } } })).toEqual({ tracks: [] });
  });

  it("passes a bare timeline, arrays and primitives through", () => {
    expect(timelineDataFrom({ tracks: [] })).toEqual({ tracks: [] });
    expect(timelineDataFrom([1])).toEqual([1]);
    expect(timelineDataFrom(null)).toBeNull();
  });
});
