import { describe, expect, it } from "vitest";
import { FimEngine } from "../src/complete.ts";
import { clampConfig, DEFAULT_FIM_CONFIG, FIM_API_OUTPUT_MAX } from "../src/defaults.ts";
import { shouldSkip } from "../src/skip.ts";
import type { FimClient, FimClientRequest, FimClientResponse } from "../src/types.ts";

class FakeClient implements FimClient {
  readonly id = "fake";
  last: FimClientRequest | undefined;
  constructor(private readonly response: FimClientResponse) {}
  async complete(request: FimClientRequest): Promise<FimClientResponse> {
    this.last = request;
    return this.response;
  }
}

class CountingClient implements FimClient {
  readonly id = "counting";
  calls = 0;
  async complete(_request: FimClientRequest): Promise<FimClientResponse> {
    this.calls += 1;
    return { text: `candidate-${this.calls}`, finishReason: "stop" };
  }
}

describe("clampConfig", () => {
  it("caps output at the official FIM 4k limit", () => {
    expect(clampConfig({ maxOutputTokens: 99_000 }).maxOutputTokens).toBe(FIM_API_OUTPUT_MAX);
    expect(clampConfig({ maxOutputTokens: 1 }).maxOutputTokens).toBe(16);
  });
});

describe("shouldSkip", () => {
  it("skips markdown unless enabled", () => {
    const input = {
      filepath: "a.md",
      languageId: "markdown",
      text: "# hi",
      cursorOffset: 1,
      extras: [],
    };
    expect(shouldSkip(input, DEFAULT_FIM_CONFIG)).toBeTruthy();
    expect(shouldSkip(input, { ...DEFAULT_FIM_CONFIG, enableInMarkup: true })).toBeUndefined();
  });
});

describe("FimEngine", () => {
  it("sends assembled prompt and suffix to the client", async () => {
    const client = new FakeClient({ text: " n + 1", finishReason: "stop" });
    const engine = new FimEngine(client);
    const result = await engine.complete({
      apiKey: "sk-test",
      signal: new AbortController().signal,
      config: DEFAULT_FIM_CONFIG,
      input: {
        filepath: "src/add.ts",
        languageId: "typescript",
        text: "export function add(n: number) {\n  return\n}\n",
        cursorOffset: "export function add(n: number) {\n  return".length,
        extras: [],
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toBe(" n + 1");
      expect(result.cacheHit).toBe(false);
    }
    expect(client.last?.prompt.includes("file: src/add.ts")).toBe(true);
    expect(client.last?.suffix.startsWith("\n}")).toBe(true);
    expect(client.last?.maxTokens).toBe(128);
  });

  it("reuses cache for identical holes", async () => {
    const client = new FakeClient({ text: "ok", finishReason: "stop" });
    const engine = new FimEngine(client);
    const request = {
      apiKey: "sk-test",
      signal: new AbortController().signal,
      config: DEFAULT_FIM_CONFIG,
      input: {
        filepath: "a.ts",
        languageId: "typescript",
        text: "const a = \n;",
        cursorOffset: 10,
        extras: [],
      },
    };
    const first = await engine.complete(request);
    const second = await engine.complete(request);
    expect(first.ok && second.ok).toBe(true);
    if (second.ok) {
      expect(second.cacheHit).toBe(true);
    }
  });

  it("honors the configured candidate count up to five", async () => {
    const client = new CountingClient();
    const engine = new FimEngine(client);
    const result = await engine.completeMany({
      apiKey: "sk-test",
      signal: new AbortController().signal,
      config: { ...DEFAULT_FIM_CONFIG, maxCandidates: 5 },
      input: { filepath: "a.ts", languageId: "typescript", text: "const a = ", cursorOffset: 10, extras: [] },
    });
    expect(result).toHaveLength(5);
    expect(client.calls).toBe(5);
  });
});
