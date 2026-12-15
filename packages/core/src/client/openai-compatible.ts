import { CompletionClient, type FetchLike } from "./completion-client.ts";

export class OpenAiCompatibleFimClient extends CompletionClient {
  constructor(fetchImpl: FetchLike = fetch) {
    super("openai-compatible", fetchImpl);
  }
}
