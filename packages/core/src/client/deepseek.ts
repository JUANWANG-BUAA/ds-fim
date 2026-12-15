import { CompletionClient, type FetchLike } from "./completion-client.ts";

export class DeepSeekFimClient extends CompletionClient {
  constructor(fetchImpl: FetchLike = fetch) {
    super("deepseek-beta", fetchImpl);
  }
}
