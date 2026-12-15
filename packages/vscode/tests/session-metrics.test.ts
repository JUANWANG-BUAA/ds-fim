import { afterEach, describe, it, expect, vi } from "vitest";
import { SessionMetrics } from "../src/session-metrics.ts";
import { DynamicFimClient } from "../src/dynamic-client.ts";
import { FimEngine, DEFAULT_FIM_CONFIG } from "@ds-fim/core";

afterEach(() => vi.unstubAllGlobals());
function edit(version = 2) {
  return { document: { version }, contentChanges: [{ rangeOffset: 10, text: "a" }] } as never;
}
describe("session metrics", () => {
  it("measures an automatic edit once and includes scheduling delay", () => {
    const m = new SessionMetrics();
    m.edit(edit(), 100);
    expect(m.start(2, 11, false, 125)).toBeUndefined();
    expect(m.start(2, 12, true, 125)).toBeUndefined();
    expect(m.start(3, 11, true, 125)).toBeUndefined();
    const from = m.start(2, 11, true, 125);
    expect(from).toBe(100);
    expect(m.start(2, 11, true, 126)).toBeUndefined();
    m.delivered(from, 160);
    m.completed(from, false, false, 300);
    m.edit(edit(3), 500);
    expect(m.start(3, 11, true, 2600)).toBeUndefined();
    expect(m.snapshot()).toMatchObject({
      first: { count: 1, p50: 60, p95: 60 },
      final: { count: 1, p50: 200, p95: 200 },
    });
  });
  it("reports nearest-rank percentiles for the last 256 samples only", () => {
    const m = new SessionMetrics();
    for (let n = 1; n <= 300; n++) m.delivered(0, n);
    expect(m.snapshot().first).toEqual({ count: 256, p50: 172, p95: 288 });
    m.delivered(0, 301);
    expect(m.snapshot().first.p50).toBe(173);
  });
  it("keeps missing denominators distinct from zero, subtracts quick removals and splits cache types", () => {
    const m = new SessionMetrics();
    expect(m.snapshot()).toMatchObject({ requestsPer100: null, tokensPer1000: null, retainedShare: null });
    m.edit(edit());
    m.edit(edit());
    m.completed(1, false, true, 2);
    m.completed(1, true, false, 2);
    m.accepted(2);
    m.removed(1);
    expect(m.snapshot()).toMatchObject({
      requestsPer100: 0,
      tokensPer1000: null,
      retainedShare: 50,
      hits: 1,
      reuses: 1,
    });
    m.usage({ promptTokens: 12, completionTokens: 3 } as never);
    expect(m.snapshot().tokensPer1000).toBe(15000);
  });
  it("counts each actual HTTP attempt, including retry and parallel candidates but excluding cache hits", async () => {
    const metrics = new SessionMetrics();
    const engine = new FimEngine(new DynamicFimClient({ metrics } as never));
    let attempts = 0;
    const fetch = vi.fn(async () => {
      if (++attempts === 1) return new Response("busy", { status: 429 });
      return new Response(
        'data: {"choices":[{"text":"42;","finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2}}\n\ndata: [DONE]\n\n',
      );
    });
    vi.stubGlobal("fetch", fetch);
    const req = {
      input: { text: "const answer = ", cursorOffset: 15, languageId: "typescript", filepath: "a.ts", extras: [] },
      config: { ...DEFAULT_FIM_CONFIG, maxRetries: 1, retryDelayMs: 50 },
      signal: new AbortController().signal,
      apiKey: "sk-synthetic",
    };
    await engine.completeMany(req, 2);
    await engine.completeMany(req, 2);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(metrics.snapshot()).toMatchObject({ requests: 3, usageReports: 2, promptTokens: 20, outputTokens: 4 });
  });
  it("counts unsuccessful requests without inventing a token bill", async () => {
    const metrics = new SessionMetrics();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("unauthorized", { status: 401 })),
    );
    const client = new DynamicFimClient({ metrics } as never);
    await expect(
      client.complete({
        apiBase: "https://example.invalid",
        timeoutMs: 1000,
        signal: new AbortController().signal,
      } as never),
    ).rejects.toThrow();
    expect(metrics.snapshot()).toMatchObject({ requests: 1, usageReports: 0, tokensPer1000: null });
  });
});
