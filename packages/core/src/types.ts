export const FIM_PROVIDERS = ["deepseek", "openai-compatible"] as const;
export type FimProviderId = (typeof FIM_PROVIDERS)[number];

export const FIM_CONTEXT_MODES = ["fast", "balanced", "rich", "custom"] as const;
export type FimContextMode = (typeof FIM_CONTEXT_MODES)[number];

export type FimModelId = string;

export const FIM_MODEL_ALIASES = {
  flash: "deepseek-flash",
  pro: "deepseek-v4-pro",
} as const;

export const FIM_MODELS = Object.values(FIM_MODEL_ALIASES);
export type FimModelAlias = keyof typeof FIM_MODEL_ALIASES;

export type ExtraFile = {
  filepath: string;
  languageId: string;
  text: string;
};

export type CompleteInput = {
  filepath: string;
  languageId: string;
  text: string;
  cursorOffset: number;
  extras: ExtraFile[];
  selectedCompletionText?: string;
  semantic?: string;
};

export type ContextParts = {
  extras: string;
  header: string;
  near: string;
  gap: boolean;
  prompt: string;
  suffix: string;
  extrasChars: number;
  semanticChars: number;
  headerChars: number;
  nearChars: number;
  suffixChars: number;
};

export type TokenUsage = {
  promptTokens: number;
  completionTokens: number;
  promptCacheHitTokens: number;
  promptCacheMissTokens: number;
};

export type CompleteOk = {
  ok: true;
  text: string;
  finishReason: "stop" | "length";
  usage?: TokenUsage;
  parts: ContextParts;
  cacheHit: boolean;
};

export type CompleteFailReason =
  | "skipped"
  | "aborted"
  | "empty"
  | "auth"
  | "rate_limit"
  | "quota"
  | "timeout"
  | "http"
  | "unknown";

export type CompleteFail = {
  ok: false;
  reason: CompleteFailReason;
  message: string;
};

export type CompleteResult = CompleteOk | CompleteFail;

export type FimConfig = {
  provider: FimProviderId;
  contextMode: FimContextMode;
  apiBase: string;
  model: string;
  apiKeyPrefix: string;
  maxInputChars: number;
  maxSuffixChars: number;
  maxOutputTokens: number;
  maxCompletionLines: number;
  headerChars: number;
  extrasBudgetChars: number;
  maxExtraFiles: number;
  maxExtraFileChars: number;
  minPromptChars: number;
  temperature: number;
  debounceMs: number;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
  cacheTtlMs: number;
  cacheMaxEntries: number;
  maxCandidates: number;
  streamingGhost: boolean;
  includeCodebase: boolean;
  maxCodebaseFiles: number;
  codebaseBudgetChars: number;
  stop: string[];
  includeOpenTabs: boolean;
  enableInMarkup: boolean;
  extraHeaders: Record<string, string>;
};

export type CompleteRequest = {
  input: CompleteInput;
  config: FimConfig;
  apiKey: string;
  signal: AbortSignal;
  onDelta?: (delta: string) => void;
};

export type FimClientRequest = {
  provider?: FimProviderId;
  apiBase: string;
  apiKey: string;
  model: string;
  prompt: string;
  suffix: string;
  maxTokens: number;
  temperature: number;
  stop: string[];
  timeoutMs: number;
  maxRetries?: number;
  retryDelayMs?: number;
  signal: AbortSignal;
  extraHeaders?: Record<string, string>;
  onDelta?: (delta: string) => void;
};

export type FimClientResponse = {
  text: string;
  finishReason: "stop" | "length" | "content_filter" | "unknown";
  usage?: TokenUsage;
};

export interface FimClient {
  readonly id: string;
  complete(request: FimClientRequest): Promise<FimClientResponse>;
}
