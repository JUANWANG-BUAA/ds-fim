import { createFimClient, type FimClient, type FimClientRequest, type FimClientResponse } from "@ds-fim/core";

export class DynamicFimClient implements FimClient {
  readonly id = "dynamic";
  private readonly clients = {
    deepseek: createFimClient({ provider: "deepseek" }),
    "openai-compatible": createFimClient({ provider: "openai-compatible" }),
  };

  complete(request: FimClientRequest): Promise<FimClientResponse> {
    return this.clients[request.provider ?? "deepseek"].complete(request);
  }
}
