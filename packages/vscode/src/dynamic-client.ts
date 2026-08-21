import {
  createFimClient,
  type FimClient,
  type FimClientRequest,
  type FimClientResponse,
  type FimConfig,
} from "@ds-fim/core";

/**
 * Routes each completion to the client matching the current provider setting.
 * This lets users switch providers/models without reloading the extension.
 */
export class DynamicFimClient implements FimClient {
  readonly id = "dynamic";

  constructor(private readonly readConfig: () => FimConfig) {}

  async complete(request: FimClientRequest): Promise<FimClientResponse> {
    const client = createFimClient({ provider: this.readConfig().provider });
    return client.complete(request);
  }
}
