import { describe, expect, it } from "vitest";
import { readJson, readNumberInRange, readString, remove, writeJson, writeString } from "./storage";

const isNumberArray = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === "number");

describe("storage", () => {
  it("round-trips JSON through an accept guard", () => {
    writeJson("k", [1, 2]);
    expect(readJson("k", isNumberArray)).toEqual([1, 2]);
  });

  it("returns null for missing, corrupt or rejected values instead of throwing", () => {
    expect(readJson("missing", isNumberArray)).toBeNull();
    localStorage.setItem("bad", "{not json");
    expect(readJson("bad", isNumberArray)).toBeNull();
    writeJson("wrong", ["x"]);
    expect(readJson("wrong", isNumberArray)).toBeNull();
  });

  it("reads strings only when accepted", () => {
    writeString("s", "dark");
    expect(readString("s", (v): v is "dark" | "light" => v === "dark" || v === "light")).toBe("dark");
    expect(readString("s", (v): v is "x" => v === "x")).toBeNull();
  });

  it("reads numbers only inside the range", () => {
    writeString("n", "5");
    expect(readNumberInRange("n", 1, 10)).toBe(5);
    expect(readNumberInRange("n", 6, 10)).toBeNull();
  });

  it("removes keys, and never throws when storage is unavailable", () => {
    writeString("r", "1");
    remove("r");
    expect(localStorage.getItem("r")).toBeNull();

    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("quota");
    };
    try {
      expect(() => writeJson("q", 1)).not.toThrow();
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});
