import { describe, expect, it, vi } from "vitest";
import {
  FimEngine,
  clampConfig,
  shouldSkip,
  assembleContext,
  type CompleteInput,
  type FimClientRequest,
} from "../src/index.ts";
import { readSseJson } from "../src/client/sse.ts";
import { fetchWithRetry } from "../src/client/retry.ts";

function source(text: string, languageId = "typescript"): CompleteInput {
  return { text, languageId, filepath: "src/a.ts", cursorOffset: text.length, extras: [] };
}
describe("request budgets and filtering", () => {
  it("keeps the cursor region under heavy context pressure", () => {
    const input = source("a".repeat(5000) + "return x");
    input.semantic = "b".repeat(4000);
    input.extras = [{ filepath: "x", text: "c".repeat(5000), languageId: "typescript" }];
    const parts = assembleContext(input, clampConfig({ maxInputChars: 2000, headerChars: 2000 }));
    expect(parts.prompt.length).toBeLessThanOrEqual(2000);
    expect(parts.prompt.endsWith("return x")).toBe(true);
  });
  it("ignores quotes in comments, escaped delimiters and Python integer division", () => {
    for (const input of [
      source("// don't skip\nconst s = "),
      source('const s = "it\'s";\nreturn '),
      source("n = count // 2", "python"),
    ]) {
      expect(shouldSkip(input, clampConfig())).toBeUndefined();
    }
    expect(shouldSkip(source('"""doc\nmore', "python"), clampConfig())).toBeTruthy();
  });
  it("does not send duplicate temperatures or reuse results across output limits", async () => {
    const complete = vi.fn(async (req: FimClientRequest) => ({ text: "a\nb", finishReason: "stop" as const }));
    const engine = new FimEngine({ id: "test", complete });
    const req = {
      input: source("const answer = "),
      config: clampConfig({ temperature: 0 }),
      apiKey: "sk-test",
      signal: new AbortController().signal,
    };
    await engine.completeMany(req, 3);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(await engine.complete({ ...req, config: { ...req.config, maxCompletionLines: 1 } })).toMatchObject({
      text: "a",
      cacheHit: false,
    });
    const cancelled = AbortSignal.abort();
    expect(await engine.complete({ ...req, signal: cancelled })).toMatchObject({ reason: "aborted" });
  });
});
describe("stream and retry lifecycle", () => {
  it("decodes split UTF-8, CRLF and unterminated final SSE data", async () => {
    const bytes = new TextEncoder().encode('data: {"text":"示例"}\r\n\r\ndata: {"text":"tail"}');
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const b of bytes) c.enqueue(Uint8Array.of(b));
        c.close();
      },
    });
    const seen: unknown[] = [];
    await readSseJson(body, (e) => seen.push(e));
    expect(seen).toEqual([{ text: "示例" }, { text: "tail" }]);
    expect(body.locked).toBe(false);
  });
  it("releases a still-open stream on DONE", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
      },
      cancel,
    });
    await readSseJson(body, () => {
      throw Error("Unexpected event");
    });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("stops retries when cancelled during a rate limit response", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(
      async () => new Response(new ReadableStream({ cancel: () => controller.abort() }), { status: 429 }),
    );
    await expect(fetchWithRetry(fetcher, "https://example.invalid", {}, 3, 100, controller.signal)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
