import { describe, expect, it } from "vitest";
import { windowPrefix } from "../src/context/window.ts";

describe("windowPrefix", () => {
  it("keeps the whole prefix when it fits", () => {
    const result = windowPrefix("abc", 10, 4, "typescript");
    expect(result.gap).toBe(false);
    expect(result.text).toBe("abc");
  });

  it("keeps the head and the near-cursor tail", () => {
    const prefix = "HEAD" + "m".repeat(200) + "TAIL";
    const result = windowPrefix(prefix, 40, 8, "typescript");
    expect(result.gap).toBe(true);
    expect(result.header.startsWith("HEAD")).toBe(true);
    expect(result.near.endsWith("TAIL")).toBe(true);
    expect(result.text.includes("// ...")).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(40);
  });
});
