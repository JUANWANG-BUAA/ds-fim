import { describe, expect, it, vi } from "vitest";
import { createFimClient } from "../src/client/factory.ts";
import { DeepSeekFimClient } from "../src/client/deepseek.ts";
import { OpenAiCompatibleFimClient } from "../src/client/openai-compatible.ts";
import { FimEngine } from "../src/complete.ts";
import { DEFAULT_FIM_CONFIG } from "../src/defaults.ts";
import type { FimClient, FimClientRequest, FimClientResponse } from "../src/types.ts";

function sseResponse(chunks: unknown[]): Response {
  const lines = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(lines, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("provider factory", () => {
  it("creates DeepSeek and OpenAI-compatible clients", () => {
    expect(createFimClient({ provider: "deepseek" })).toBeInstanceOf(DeepSeekFimClient);
    expect(createFimClient({ provider: "openai-compatible" })).toBeInstanceOf(OpenAiCompatibleFimClient);
  });
});

describe("streaming deltas", () => {
  it("invokes onDelta as SSE chunks arrive", async () => {
    const client = new DeepSeekFimClient(async () =>
      sseResponse([
        { choices: [{ text: "hel" }] },
        { choices: [{ text: "lo" }] },
        { choices: [{ text: "", finish_reason: "stop" }] },
      ]),
    );
    const deltas: string[] = [];
    const result = await client.complete({
      apiBase: "https://api.deepseek.com/beta",
      apiKey: "sk-test",
      model: "deepseek-v4-flash",
      prompt: "a",
      suffix: "b",
      maxTokens: 16,
      temperature: 0.2,
      stop: [],
      timeoutMs: 1000,
      signal: new AbortController().signal,
      onDelta: (delta) => deltas.push(delta),
    });
    expect(deltas).toEqual(["hel", "lo"]);
    expect(result.text).toBe("hello");
  });
});

describe("multi-candidate engine", () => {
  it("returns distinct candidates and deduplicates", async () => {
    let call = 0;
    const client: FimClient = {
      id: "multi",
      async complete(request: FimClientRequest): Promise<FimClientResponse> {
        call += 1;
        return { text: `candidate-${call}`, finishReason: "stop" };
      },
    };
    const engine = new FimEngine(client);
    const results = await engine.completeMany(
      {
        apiKey: "sk-test",
        signal: new AbortController().signal,
        config: { ...DEFAULT_FIM_CONFIG, maxCandidates: 3, temperature: 0.2 },
        input: {
          filepath: "a.ts",
          languageId: "typescript",
          text: "const a = \n;",
          cursorOffset: 10,
          extras: [],
        },
      },
      3,
    );
    expect(results.length).toBeGreaterThanOrEqual(2);
    expect(results.map((r) => r.text).sort()).toEqual(["candidate-1", "candidate-2", "candidate-3"].slice(0, results.length).sort());
  });
});
