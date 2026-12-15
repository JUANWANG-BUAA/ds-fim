import { createFimClient, type FimClient, type FimClientRequest, type FimClientResponse } from "@ds-fim/core";
import type { FeedbackTracker } from "./feedback.ts";

export class DynamicFimClient implements FimClient {
  readonly id = "dynamic";
  constructor(private readonly feedback: FeedbackTracker) {}

  async complete(request: FimClientRequest): Promise<FimClientResponse> {
    // Capture the session so late retries and responses cannot leak into a reset session.
    const session = this.feedback.metrics;
    const client = createFimClient({ provider: request.provider ?? "deepseek" }, (url, init) => {
      session.attempt();
      return fetch(url, init);
    });
    const result = await client.complete(request);
    if (result.usage) session.usage(result.usage);
    return result;
  }
}
