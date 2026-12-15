import { failReasonFromStatus, FimError } from "../errors.ts";
import { anySignal } from "../schedule/once.ts";
import type { FimClient, FimClientRequest, FimClientResponse, TokenUsage } from "../types.ts";
import { fetchWithRetry } from "./retry.ts";
import { readSseJson } from "./sse.ts";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

type CompletionChoice = {
  text?: string;
  finish_reason?: string | null;
};

type CompletionPayload = {
  choices?: CompletionChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_cache_miss_tokens?: number;
  };
};

function readUsage(raw: CompletionPayload["usage"]): TokenUsage | undefined {
  if (!raw) {
    return undefined;
  }
  return {
    promptTokens: raw.prompt_tokens ?? 0,
    completionTokens: raw.completion_tokens ?? 0,
    promptCacheHitTokens: raw.prompt_cache_hit_tokens ?? 0,
    promptCacheMissTokens: raw.prompt_cache_miss_tokens ?? 0,
  };
}

function mapFinish(reason: string | null | undefined): FimClientResponse["finishReason"] {
  if (reason === "stop" || reason === "length" || reason === "content_filter") {
    return reason;
  }
  return "unknown";
}

export class CompletionClient implements FimClient {
  constructor(
    readonly id: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async complete(request: FimClientRequest): Promise<FimClientResponse> {
    const timeout = AbortSignal.timeout(request.timeoutMs);
    const signal = anySignal([request.signal, timeout]);
    const url = `${request.apiBase.replace(/\/+$/, "")}/completions`;

    const body = {
      model: request.model,
      prompt: request.prompt,
      suffix: request.suffix,
      max_tokens: request.maxTokens,
      temperature: request.temperature,
      stream: true,
      stop: request.stop,
      ...(this.id === "deepseek-beta" ? { stream_options: { include_usage: true } } : {}),
    };

    let response: Response;
    try {
      response = await fetchWithRetry(
        this.fetchImpl,
        url,
        {
          method: "POST",
          headers: {
            ...(request.extraHeaders ?? {}),
            Authorization: `Bearer ${request.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal,
        },
        request.maxRetries ?? 0,
        request.retryDelayMs ?? 500,
        signal,
      );
    } catch (error) {
      if (signal.aborted) {
        const timedOut = timeout.aborted && !request.signal.aborted;
        throw new FimError(
          timedOut ? "timeout" : "aborted",
          timedOut ? "FIM request timed out" : "FIM request aborted",
        );
      }
      throw new FimError("unknown", error instanceof Error ? error.message : String(error));
    }

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 400);
      const code = failReasonFromStatus(response.status);
      throw new FimError(code, detail || `HTTP ${response.status}`, response.status);
    }

    if (!response.body) {
      throw new FimError("http", "empty response body", response.status);
    }

    let text = "";
    let finishReason: FimClientResponse["finishReason"] = "unknown";
    let usage: TokenUsage | undefined;

    try {
      await readSseJson(response.body, (payload) => {
        if (!payload || typeof payload !== "object") {
          return;
        }
        const chunk = payload as CompletionPayload;
        const maybeUsage = readUsage(chunk.usage);
        if (maybeUsage) {
          usage = maybeUsage;
        }
        const choice = chunk.choices?.[0];
        if (!choice) {
          return;
        }
        if (choice.text) {
          text += choice.text;
          request.onDelta?.(choice.text);
        }
        if (choice.finish_reason) {
          finishReason = mapFinish(choice.finish_reason);
        }
      });
    } catch (error) {
      if (timeout.aborted && !request.signal.aborted) throw new FimError("timeout", "FIM stream timed out");
      throw error;
    }

    if (finishReason === "unknown" && text.length > 0) {
      finishReason = "stop";
    }

    return usage ? { text, finishReason, usage } : { text, finishReason };
  }
}
