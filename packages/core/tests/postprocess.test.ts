import { describe, expect, it } from "vitest";
import { postprocess } from "../src/postprocess/index.ts";
import { DEFAULT_STOP } from "../src/defaults.ts";

describe("postprocess", () => {
  it("drops completions that already exist as the suffix prefix", () => {
    expect(postprocess("return n;", "return n;\n", [...DEFAULT_STOP])).toBeUndefined();
  });

  it("trims an overlapping tail", () => {
    expect(postprocess("abcde", "defg", [])).toBe("abc");
  });

  it("cuts at stop sequences", () => {
    expect(postprocess("one\n\n\ntwo", "", ["\n\n\n"])).toBe("one");
  });

  it("returns undefined for whitespace", () => {
    expect(postprocess("   \n", "suffix", [])).toBeUndefined();
  });
});
