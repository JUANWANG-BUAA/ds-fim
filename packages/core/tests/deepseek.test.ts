import { describe, expect, it, vi } from "vitest";
import { DeepSeekFimClient } from "../src/client/deepseek.ts";

function sseResponse(chunks: unknown[]): Response {
  const lines = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(lines, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("DeepSeekFimClient", () => {
  it("posts prompt and suffix to the beta completions endpoint", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.deepseek.com/beta/completions");
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        prompt: string;
        suffix: string;
        max_tokens: number;
        stream: boolean;
      };
      expect(body.model).toBe("deepseek-v4-flash");
      expect(body.prompt).toBe("function x() {\n");
      expect(body.suffix).toBe("\n}");
      expect(body.max_tokens).toBe(128);
      expect(body.stream).toBe(true);
      expect(init?.headers).toMatchObject({ Authorization: "Bearer sk-test" });
      return sseResponse([
        { choices: [{ text: "  return 1;" }] },
        {
          choices: [{ text: "", finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 4, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 10 },
        },
      ]);
    });

    const client = new DeepSeekFimClient(fetchImpl);
    const result = await client.complete({
      apiBase: "https://api.deepseek.com/beta",
      apiKey: "sk-test",
      model: "deepseek-v4-flash",
      prompt: "function x() {\n",
      suffix: "\n}",
      maxTokens: 128,
      temperature: 0.2,
      stop: ["\n\n\n"],
      timeoutMs: 5000,
      signal: new AbortController().signal,
    });

    expect(result.text).toBe("  return 1;");
    expect(result.finishReason).toBe("stop");
    expect(result.usage?.promptTokens).toBe(10);
  });

  it("maps 401 to an auth error", async () => {
    const client = new DeepSeekFimClient(async () => new Response("bad key", { status: 401 }));
    await expect(
      client.complete({
        apiBase: "https://api.deepseek.com/beta",
        apiKey: "sk-bad",
        model: "deepseek-v4-flash",
        prompt: "a",
        suffix: "b",
        maxTokens: 16,
        temperature: 0.2,
        stop: [],
        timeoutMs: 1000,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: "auth", status: 401 });
  });
});
