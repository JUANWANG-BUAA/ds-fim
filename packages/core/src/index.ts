export { lineCommentPrefix } from "./context/comment.ts";
export { assembleContext } from "./context/assemble.ts";
export { createFimClient, defaultApiBaseForProvider } from "./client/factory.ts";
export { DeepSeekFimClient } from "./client/deepseek.ts";
export { OpenAiCompatibleFimClient } from "./client/openai-compatible.ts";
export { complete, FimEngine } from "./complete.ts";
export {
  clamp,
  clampConfig,
  CONTEXT_MODE_PRESETS,
  DEFAULT_FIM_CONFIG,
  DEFAULT_STOP,
  FIM_API_OUTPUT_MAX,
  FIM_API_OUTPUT_MIN,
  FIM_INPUT_CHARS_MAX,
  FIM_INPUT_CHARS_MIN,
  FIM_SUFFIX_CHARS_MAX,
  isProviderId,
} from "./defaults.ts";
export { approxTokensForModel } from "./estimate.ts";
export { FimError } from "./errors.ts";
export { postprocess } from "./postprocess/index.ts";
export { CompletionCache, cacheKey, type CacheStats } from "./schedule/cache.ts";
export { wait } from "./schedule/once.ts";
export { shouldSkip } from "./skip.ts";
export { FIM_CONTEXT_MODES, FIM_MODEL_ALIASES, FIM_MODELS, FIM_PROVIDERS } from "./types.ts";
export type {
  CompleteFail,
  CompleteFailReason,
  CompleteInput,
  CompleteOk,
  CompleteRequest,
  CompleteResult,
  ContextParts,
  ExtraFile,
  FimClient,
  FimClientRequest,
  FimClientResponse,
  FimConfig,
  FimContextMode,
  FimModelAlias,
  FimModelId,
  FimProviderId,
  TokenUsage,
} from "./types.ts";
