import { describe, expect, it } from "vitest";
import { shouldSkip } from "../src/skip.ts";
import { DEFAULT_FIM_CONFIG } from "../src/defaults.ts";
import type { CompleteInput } from "../src/types.ts";

function input(partial: Partial<CompleteInput> & Pick<CompleteInput, "text" | "cursorOffset">): CompleteInput {
  return { filepath: "a.ts", languageId: "typescript", extras: [], ...partial };
}

describe("shouldSkip", () => {
  it("skips inside line comments", () => {
    const result = shouldSkip(
      input({ text: "// hello\nconst x = 1;", cursorOffset: 8 }),
      DEFAULT_FIM_CONFIG,
    );
    expect(result).toBeTruthy();
  });

  it("skips inside strings", () => {
    const result = shouldSkip(
      input({ text: 'const s = "abc', cursorOffset: 14 }),
      DEFAULT_FIM_CONFIG,
    );
    expect(result).toBeTruthy();
  });

  it("does not skip ordinary code", () => {
    const result = shouldSkip(
      input({ text: "function foo() {\n  return", cursorOffset: 22 }),
      DEFAULT_FIM_CONFIG,
    );
    expect(result).toBeUndefined();
  });

  it("does not treat a URL inside a string as a comment", () => {
    const input = {
      filepath: "a.ts",
      languageId: "typescript",
      text: 'const endpoint = "https://example.com/api";\nconst value = ' ,
      cursorOffset: 63,
      extras: [],
    };
    expect(shouldSkip(input, DEFAULT_FIM_CONFIG)).toBeUndefined();
  });
});
