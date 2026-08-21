import { describe, expect, it } from "vitest";
import { assembleContext } from "../src/context/assemble.ts";
import { clampConfig, DEFAULT_FIM_CONFIG } from "../src/defaults.ts";
import type { CompleteInput } from "../src/types.ts";

function input(partial: Partial<CompleteInput> & Pick<CompleteInput, "text" | "cursorOffset">): CompleteInput {
  return {
    filepath: "src/a.ts",
    languageId: "typescript",
    extras: [],
    ...partial,
  };
}

describe("assembleContext", () => {
  it("puts extras before the current file banner", () => {
    const parts = assembleContext(
      input({
        text: "export const x = 1;\n",
        cursorOffset: 7,
        extras: [
          {
            filepath: "src/types.ts",
            languageId: "typescript",
            text: "export type Id = string;\n",
          },
        ],
      }),
      clampConfig({ ...DEFAULT_FIM_CONFIG, extrasBudgetChars: 4000 }),
    );
    expect(parts.prompt.startsWith("// file: src/types.ts")).toBe(true);
    expect(parts.prompt.includes("// file: src/a.ts")).toBe(true);
    expect(parts.prompt.includes("export")).toBe(true);
    expect(parts.suffix.startsWith("const x = 1;")).toBe(true);
  });

  it("inserts selectedCompletionText at the cursor", () => {
    const parts = assembleContext(
      input({
        text: "foo\nbar",
        cursorOffset: 3,
        selectedCompletionText: "baz",
      }),
      DEFAULT_FIM_CONFIG,
    );
    expect(parts.prompt.endsWith("foobaz")).toBe(true);
    expect(parts.suffix).toBe("\nbar");
  });

  it("prepends semantic context before the current file banner", () => {
    const parts = assembleContext(
      input({
        text: "function foo() {\n  return\n}\n",
        cursorOffset: 20,
        semantic: "// imports: foo\n// function foo",
      }),
      DEFAULT_FIM_CONFIG,
    );
    expect(parts.prompt.startsWith("// imports: foo\n// function foo\n// file: src/a.ts")).toBe(true);
    expect(parts.semanticChars).toBeGreaterThan(0);
  });
});
