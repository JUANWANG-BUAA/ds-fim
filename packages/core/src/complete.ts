import { assembleContext } from "./context/assemble.ts";
import { clampConfig, DEFAULT_FIM_CONFIG } from "./defaults.ts";
import { FimError } from "./errors.ts";
import { postprocess } from "./postprocess/index.ts";
import { cacheKey, CompletionCache } from "./schedule/cache.ts";
import { shouldSkip } from "./skip.ts";
import type {
  CompleteOk,
  ContextParts,
  FimConfig,
  CompleteFail,
  CompleteRequest,
  CompleteResult,
  FimClient,
  FimClientRequest,
  FimClientResponse,
} from "./types.ts";

export class FimEngine {
  constructor(
    private readonly client: FimClient,
    private readonly cache = new CompletionCache(DEFAULT_FIM_CONFIG.cacheTtlMs, DEFAULT_FIM_CONFIG.cacheMaxEntries),
  ) {}

  clearCache(): void {
    this.cache.clear();
  }

  async complete(request: CompleteRequest): Promise<CompleteResult> {
    const config = clampConfig(request.config);
    const prepared = this.prepare(request, config);
    if ("ok" in prepared) return prepared;
    return this.run(request, config, prepared);
  }

  private prepare(request: CompleteRequest, config: FimConfig): ContextParts | CompleteFail {
    if (request.signal.aborted) return { ok: false, reason: "aborted", message: "aborted" };
    const skipped = shouldSkip(request.input, config);
    if (skipped) {
      return { ok: false, reason: "skipped", message: skipped };
    }

    const parts = assembleContext(request.input, config);
    if (parts.prompt.trim().length < config.minPromptChars) {
      return { ok: false, reason: "skipped", message: "prompt too short" };
    }
    const prefix = config.apiKeyPrefix || "sk-";
    if (!request.apiKey.startsWith(prefix)) {
      return { ok: false, reason: "auth", message: `API key should start with ${prefix}` };
    }

    return parts;
  }

  private async run(request: CompleteRequest, config: FimConfig, parts: ContextParts): Promise<CompleteResult> {
    this.cache.setTtl(config.cacheTtlMs);
    this.cache.setMaxEntries(config.cacheMaxEntries);
    const key =
      config.cacheTtlMs <= 0
        ? ""
        : cacheKey(
            config.model,
            parts.prompt,
            parts.suffix,
            config.temperature,
            `${config.provider}\0${config.apiBase}\0${config.maxCompletionLines}\0${request.input.languageId}\0${config.maxOutputTokens}\0${config.stop.join("\0")}`,
          );
    const cached = config.cacheTtlMs > 0 ? this.cache.get(key) : undefined;
    if (cached) {
      return {
        ok: true,
        text: cached,
        finishReason: "stop",
        parts,
        cacheHit: true,
      };
    }

    if (request.signal.aborted) {
      return { ok: false, reason: "aborted", message: "aborted before request" };
    }

    const clientRequest: FimClientRequest = {
      provider: config.provider,
      apiBase: config.apiBase,
      apiKey: request.apiKey,
      model: config.model,
      prompt: parts.prompt,
      suffix: parts.suffix,
      maxTokens: config.maxOutputTokens,
      temperature: config.temperature,
      stop: config.stop,
      timeoutMs: config.timeoutMs,
      maxRetries: config.maxRetries,
      retryDelayMs: config.retryDelayMs,
      signal: request.signal,
      extraHeaders: config.extraHeaders,
    };
    if (request.onDelta) {
      clientRequest.onDelta = request.onDelta;
    }

    let response: FimClientResponse;
    try {
      response = await this.client.complete(clientRequest);
    } catch (error) {
      if (request.signal.aborted) {
        return { ok: false, reason: "aborted", message: "aborted" };
      }
      if (error instanceof FimError) {
        const reason =
          error.code === "auth" ||
          error.code === "quota" ||
          error.code === "rate_limit" ||
          error.code === "timeout" ||
          error.code === "aborted" ||
          error.code === "http"
            ? error.code
            : "unknown";
        if (reason === "aborted") {
          return { ok: false, reason: "aborted", message: error.message };
        }
        return { ok: false, reason, message: error.message };
      }
      return {
        ok: false,
        reason: "unknown",
        message: error instanceof Error ? error.message : String(error),
      };
    }

    if (request.signal.aborted) {
      return { ok: false, reason: "aborted", message: "aborted" };
    }

    if (response.finishReason === "content_filter") {
      return { ok: false, reason: "empty", message: "content filtered" };
    }

    let text = postprocess(response.text, parts.suffix, config.stop, request.input.languageId);
    if (!text) {
      return { ok: false, reason: "empty", message: "empty completion" };
    }
    const lines = text.split("\n");
    if (lines.length > config.maxCompletionLines) {
      text = lines
        .slice(0, config.maxCompletionLines)
        .join("\n")
        .replace(/[\s\u00a0]+$/u, "");
      if (!text) {
        return { ok: false, reason: "empty", message: "empty completion" };
      }
    }

    if (config.cacheTtlMs > 0) {
      this.cache.set(key, text);
    }
    const finishReason = response.finishReason === "length" ? "length" : "stop";
    return response.usage
      ? { ok: true, text, finishReason, usage: response.usage, parts, cacheHit: false }
      : { ok: true, text, finishReason, parts, cacheHit: false };
  }

  /**
   * Request several candidates in parallel with slightly different temperatures.
   * Results are deduplicated and returned in deterministic order.
   */
  async completeMany(request: CompleteRequest, count = request.config.maxCandidates || 1): Promise<CompleteOk[]> {
    const config = clampConfig(request.config);
    const parts = this.prepare(request, config);
    if ("ok" in parts) return [];
    const capped = Math.max(1, Math.min(5, Math.trunc(count)));
    const temperatures = Array.from({ length: capped }, (_, index) => {
      if (index === 0) return config.temperature;
      const direction = index % 2 === 1 ? 1 : -1;
      const distance = Math.ceil(index / 2) * 0.15;
      return Math.min(1, Math.max(0, config.temperature + direction * distance));
    });
    const variants = await Promise.all(
      [...new Set(temperatures)].map(async (temperature) => {
        const result = await this.run(request, { ...config, temperature }, parts);
        return result.ok ? result : undefined;
      }),
    );

    const seen = new Set<string>();
    const results: CompleteOk[] = [];
    for (const item of variants) {
      if (!item || seen.has(item.text)) {
        continue;
      }
      seen.add(item.text);
      results.push(item);
    }
    return results;
  }
}

export async function complete(request: CompleteRequest, client: FimClient): Promise<CompleteResult> {
  return new FimEngine(client).complete(request);
}
