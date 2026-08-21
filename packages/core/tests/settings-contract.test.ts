import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_FIM_CONFIG } from "../src/defaults.ts";

type ConfigBlock = { properties?: Record<string, { default: unknown; maximum?: number }> };

const vscodePkg = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../vscode/package.json"), "utf8"),
) as {
  contributes: { configuration: ConfigBlock | ConfigBlock[] };
};

function flattenProperties(configuration: ConfigBlock | ConfigBlock[]): Record<string, { default: unknown; maximum?: number }> {
  const blocks = Array.isArray(configuration) ? configuration : [configuration];
  return Object.assign({}, ...blocks.map((block) => block.properties ?? {})) as Record<
    string,
    { default: unknown; maximum?: number }
  >;
}

describe("settings contract", () => {
  const props = flattenProperties(vscodePkg.contributes.configuration);

  it("keeps package.json defaults aligned with DEFAULT_FIM_CONFIG", () => {
    expect(props["dsFim.maxInputChars"]?.default).toBe(DEFAULT_FIM_CONFIG.maxInputChars);
    expect(props["dsFim.maxSuffixChars"]?.default).toBe(DEFAULT_FIM_CONFIG.maxSuffixChars);
    expect(props["dsFim.maxOutputTokens"]?.default).toBe(DEFAULT_FIM_CONFIG.maxOutputTokens);
    expect(props["dsFim.debounceMs"]?.default).toBe(DEFAULT_FIM_CONFIG.debounceMs);
    expect(props["dsFim.headerChars"]?.default).toBe(DEFAULT_FIM_CONFIG.headerChars);
    expect(props["dsFim.maxExtraFiles"]?.default).toBe(DEFAULT_FIM_CONFIG.maxExtraFiles);
    expect(props["dsFim.extrasBudgetChars"]?.default).toBe(DEFAULT_FIM_CONFIG.extrasBudgetChars);
    expect(props["dsFim.timeoutMs"]?.default).toBe(DEFAULT_FIM_CONFIG.timeoutMs);
    expect(props["dsFim.apiBase"]?.default).toBe(DEFAULT_FIM_CONFIG.apiBase);
    expect(props["dsFim.temperature"]?.default).toBe(DEFAULT_FIM_CONFIG.temperature);
    expect(props["dsFim.includeOpenTabs"]?.default).toBe(DEFAULT_FIM_CONFIG.includeOpenTabs);
    expect(props["dsFim.enableInMarkup"]?.default).toBe(DEFAULT_FIM_CONFIG.enableInMarkup);
    expect(props["dsFim.provider"]?.default).toBe(DEFAULT_FIM_CONFIG.provider);
    expect(props["dsFim.apiKeyPrefix"]?.default).toBe(DEFAULT_FIM_CONFIG.apiKeyPrefix);
    expect(props["dsFim.maxExtraFileChars"]?.default).toBe(DEFAULT_FIM_CONFIG.maxExtraFileChars);
    expect(props["dsFim.minPromptChars"]?.default).toBe(DEFAULT_FIM_CONFIG.minPromptChars);
    expect(props["dsFim.cacheTtlMs"]?.default).toBe(DEFAULT_FIM_CONFIG.cacheTtlMs);
    expect(props["dsFim.cacheMaxEntries"]?.default).toBe(DEFAULT_FIM_CONFIG.cacheMaxEntries);
    expect(props["dsFim.maxCandidates"]?.default).toBe(DEFAULT_FIM_CONFIG.maxCandidates);
    expect(props["dsFim.streamingGhost"]?.default).toBe(DEFAULT_FIM_CONFIG.streamingGhost);
    expect(props["dsFim.contextMode"]?.default).toBe(DEFAULT_FIM_CONFIG.contextMode);
    expect(props["dsFim.maxCompletionLines"]?.default).toBe(DEFAULT_FIM_CONFIG.maxCompletionLines);
    expect(props["dsFim.maxRetries"]?.default).toBe(DEFAULT_FIM_CONFIG.maxRetries);
    expect(props["dsFim.retryDelayMs"]?.default).toBe(DEFAULT_FIM_CONFIG.retryDelayMs);
    expect(props["dsFim.includeCodebase"]?.default).toBe(DEFAULT_FIM_CONFIG.includeCodebase);
    expect(props["dsFim.maxCodebaseFiles"]?.default).toBe(DEFAULT_FIM_CONFIG.maxCodebaseFiles);
    expect(props["dsFim.codebaseBudgetChars"]?.default).toBe(DEFAULT_FIM_CONFIG.codebaseBudgetChars);
  });

  it("exposes the official 4k output ceiling", () => {
    expect(props["dsFim.maxOutputTokens"]?.maximum).toBe(4096);
  });
});
