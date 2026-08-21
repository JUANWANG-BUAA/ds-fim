import type { FimClient, FimConfig } from "../types.ts";
import { DeepSeekFimClient } from "./deepseek.ts";
import { OpenAiCompatibleFimClient } from "./openai-compatible.ts";

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export function createFimClient(
  config: Pick<FimConfig, "provider">,
  fetchImpl: FetchLike = fetch,
): FimClient {
  switch (config.provider) {
    case "openai-compatible":
      return new OpenAiCompatibleFimClient(fetchImpl);
    case "deepseek":
    default:
      return new DeepSeekFimClient(fetchImpl);
  }
}

export function defaultApiBaseForProvider(provider: FimConfig["provider"]): string {
  return provider === "openai-compatible" ? "http://localhost:11434/v1" : "https://api.deepseek.com/beta";
}
