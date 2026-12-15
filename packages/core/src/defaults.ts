import { FIM_MODEL_ALIASES, type FimConfig, type FimContextMode } from "./types.ts";

export const FIM_API_OUTPUT_MAX = 4096;
export const FIM_API_OUTPUT_MIN = 16;
export const FIM_INPUT_CHARS_MIN = 2000;
export const FIM_INPUT_CHARS_MAX = 200_000;
export const FIM_SUFFIX_CHARS_MAX = 50_000;

export const DEFAULT_STOP = [
  "\n\n\n",
  "<｜fim▁",
  "<|endoftext|>",
  "<|EOT|>",
  "\n// file:",
  "\n# file:",
] as const;

export const DEFAULT_FIM_CONFIG: FimConfig = {
  provider: "deepseek",
  contextMode: "balanced",
  apiBase: "https://api.deepseek.com/beta",
  model: FIM_MODEL_ALIASES.flash,
  apiKeyPrefix: "sk-",
  maxInputChars: 32_000,
  maxSuffixChars: 8_000,
  maxOutputTokens: 128,
  maxCompletionLines: 40,
  headerChars: 4_000,
  extrasBudgetChars: 8_000,
  maxExtraFiles: 2,
  maxExtraFileChars: 4_000,
  minPromptChars: 8,
  temperature: 0.2,
  debounceMs: 90,
  timeoutMs: 8_000,
  maxRetries: 1,
  retryDelayMs: 500,
  cacheTtlMs: 8_000,
  cacheMaxEntries: 64,
  maxCandidates: 1,
  streamingGhost: false,
  includeCodebase: false,
  maxCodebaseFiles: 3,
  codebaseBudgetChars: 12_000,
  stop: [...DEFAULT_STOP],
  includeOpenTabs: true,
  enableInMarkup: false,
  extraHeaders: {},
};

export const CONTEXT_MODE_PRESETS: Record<Exclude<FimContextMode, "custom">, Partial<FimConfig>> = {
  fast: {
    maxInputChars: 8_000,
    maxSuffixChars: 2_000,
    headerChars: 1_000,
    extrasBudgetChars: 1_000,
    codebaseBudgetChars: 0,
    maxExtraFiles: 0,
    maxCodebaseFiles: 0,
    includeOpenTabs: false,
    includeCodebase: false,
  },
  balanced: {
    maxInputChars: 32_000,
    maxSuffixChars: 8_000,
    headerChars: 4_000,
    extrasBudgetChars: 8_000,
    codebaseBudgetChars: 0,
    maxExtraFiles: 2,
    maxCodebaseFiles: 0,
    includeOpenTabs: true,
    includeCodebase: false,
  },
  rich: {
    maxInputChars: 64_000,
    maxSuffixChars: 12_000,
    headerChars: 8_000,
    extrasBudgetChars: 12_000,
    codebaseBudgetChars: 16_000,
    maxExtraFiles: 4,
    maxCodebaseFiles: 5,
    includeOpenTabs: true,
    includeCodebase: true,
  },
};

const MARKUP_LANGUAGE_IDS = new Set(["markdown", "plaintext", "bibtex"]);

export function isMarkupLanguage(languageId: string): boolean {
  return MARKUP_LANGUAGE_IDS.has(languageId);
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function isProviderId(value: string): value is FimConfig["provider"] {
  return value === "deepseek" || value === "openai-compatible";
}

export function clampConfig(partial: Partial<FimConfig> = {}): FimConfig {
  const merged: FimConfig = { ...DEFAULT_FIM_CONFIG, extraHeaders: { ...DEFAULT_FIM_CONFIG.extraHeaders } };
  (Object.keys(partial) as (keyof FimConfig)[]).forEach((key) => {
    const value = partial[key];
    if (value !== undefined) {
      if (key === "extraHeaders" && value && typeof value === "object") {
        Object.assign(merged, { extraHeaders: { ...(value as Record<string, string>) } });
      } else {
        Object.assign(merged, { [key]: value });
      }
    }
  });
  if (!isProviderId(merged.provider)) {
    merged.provider = "deepseek";
  }
  if (!["fast", "balanced", "rich", "custom"].includes(merged.contextMode)) {
    merged.contextMode = "balanced";
  }
  if (typeof merged.apiKeyPrefix !== "string" || !merged.apiKeyPrefix) {
    merged.apiKeyPrefix = "sk-";
  }
  if (typeof merged.model !== "string" || !merged.model.trim()) {
    merged.model = DEFAULT_FIM_CONFIG.model;
  } else {
    merged.model = merged.model.trim().slice(0, 200);
  }
  merged.maxInputChars = clamp(merged.maxInputChars, FIM_INPUT_CHARS_MIN, FIM_INPUT_CHARS_MAX);
  merged.maxSuffixChars = clamp(merged.maxSuffixChars, 0, FIM_SUFFIX_CHARS_MAX);
  merged.maxOutputTokens = clamp(merged.maxOutputTokens, FIM_API_OUTPUT_MIN, FIM_API_OUTPUT_MAX);
  merged.maxCompletionLines = clamp(merged.maxCompletionLines, 1, 200);
  merged.headerChars = clamp(merged.headerChars, 0, merged.maxInputChars);
  merged.extrasBudgetChars = clamp(merged.extrasBudgetChars, 0, merged.maxInputChars);
  merged.maxExtraFiles = clamp(merged.maxExtraFiles, 0, 8);
  merged.maxExtraFileChars = clamp(merged.maxExtraFileChars, 0, 20_000);
  merged.minPromptChars = clamp(merged.minPromptChars, 1, 200);
  merged.temperature = Number.isFinite(merged.temperature)
    ? Math.min(2, Math.max(0, merged.temperature))
    : DEFAULT_FIM_CONFIG.temperature;
  merged.debounceMs = clamp(merged.debounceMs, 0, 2_000);
  merged.timeoutMs = clamp(merged.timeoutMs, 500, 120_000);
  merged.maxRetries = clamp(merged.maxRetries, 0, 5);
  merged.retryDelayMs = clamp(merged.retryDelayMs, 0, 10_000);
  merged.cacheTtlMs = clamp(merged.cacheTtlMs, 0, 60_000);
  merged.cacheMaxEntries = clamp(merged.cacheMaxEntries, 1, 512);
  merged.maxCandidates = clamp(merged.maxCandidates, 1, 5);
  merged.maxCodebaseFiles = clamp(merged.maxCodebaseFiles, 0, 20);
  merged.codebaseBudgetChars = clamp(merged.codebaseBudgetChars, 0, 200_000);
  merged.apiBase = typeof merged.apiBase === "string" && merged.apiBase.trim().length > 0
    ? merged.apiBase.trim().replace(/\/+$/, "")
    : DEFAULT_FIM_CONFIG.apiBase;
  merged.stop = Array.isArray(merged.stop)
    ? merged.stop.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, 16)
    : [...DEFAULT_STOP];
  const safeHeaders: Record<string, string> = {};
  if (merged.extraHeaders && typeof merged.extraHeaders === "object") {
    for (const [key, value] of Object.entries(merged.extraHeaders)) {
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u.test(key) || /^(authorization|content-type|content-length|host)$/iu.test(key)) {
        continue;
      }
      if (typeof value === "string" && value.length <= 1024) {
        safeHeaders[key] = value;
      }
    }
  }
  merged.extraHeaders = safeHeaders;
  return merged;
}
