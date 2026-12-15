import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackTracker, CONFIRM_COMPLETION } from "../src/feedback.ts";

const mock = vi.hoisted(() => ({ listener: (_event: unknown) => {} }));
vi.mock("vscode", () => ({
  TextDocumentChangeReason: { Undo: 1, Redo: 2 },
  workspace: {
    onDidChangeTextDocument: (listener: typeof mock.listener) => {
      mock.listener = listener;
      return { dispose: () => {} };
    },
  },
}));

const active: FeedbackTracker[] = [];
afterEach(() => {
  for (const tracker of active.splice(0)) tracker.dispose();
  vi.useRealTimers();
});

const uri = "/private/path.ts";
function setup() {
  const data = new Map();
  const workspace = {
    get: (key: string) => data.get(key),
    update: async (key: string, value: unknown) => data.set(key, value),
  } as never;
  const tracker = new FeedbackTracker(workspace, vi.fn());
  active.push(tracker);
  const send = (rangeOffset: number, text: string, rangeLength = 0, reason?: number) => {
    mock.listener({
      document: { uri: { toString: () => uri } },
      contentChanges: [{ rangeOffset, text, rangeLength }],
      reason,
    });
  };
  const offer = (language?: string, texts = ["privateValue"], offset = 10, refresh = false, prefix = "") =>
    tracker.offer(uri, offset, texts, language, refresh, prefix);
  const accept = (language?: string) => {
    const id = offer(language)[0]!.arguments![0];
    send(10, "privateValue");
    tracker.confirm(id);
  };
  return { tracker, send, offer, accept, data, workspace };
}

describe("confirmed feedback", () => {
  it("does not credit a paste, a typed word, a typed single character or a fresh request", () => {
    const { tracker, send, offer } = setup();
    offer();
    send(10, "privateValue");
    offer();
    send(10, "p");
    send(11, "rivateValue");
    offer(undefined, [";"]);
    send(10, ";");
    offer();
    offer(undefined, ["replacement"]);
    expect(tracker.getStats()).toEqual({ offered: 5, accepted: 0, partialEstimated: 0, diverged: 0 });
  });
  it("keeps command arguments opaque and counts one selected alternative once", () => {
    const { tracker, offer, send } = setup();
    const items = offer("typescript", ["privateValue", "two"]);
    expect(items[0]!.command).toBe(CONFIRM_COMPLETION);
    expect(JSON.stringify(items)).not.toMatch(/private|typescript/);
    send(10, "two");
    tracker.confirm("unknown");
    tracker.confirm(items[1]!.arguments![0]);
    tracker.confirm(items[1]!.arguments![0]);
    tracker.confirm(items[0]!.arguments![0]);
    expect(tracker.getStats().accepted).toBe(1);
    expect(tracker.metrics.snapshot().characters).toBe(3);
  });
  it("accepts only the remaining suffix after typing with or without a provider refresh", () => {
    const { tracker, offer, send } = setup();
    for (const refresh of [true, false]) {
      const original = offer();
      send(10, "p");
      const current = refresh ? offer(undefined, ["rivateValue"], 11, true) : original;
      send(11, "rivateValue");
      tracker.confirm(current[0]!.arguments![0]);
    }
    expect(tracker.getStats()).toMatchObject({ accepted: 2, offered: 2 });
    expect(tracker.metrics.snapshot().characters).toBe(22);
  });
  it("excludes IntelliSense text and normalizes CRLF", () => {
    const { tracker, offer, send } = setup();
    const id = offer(undefined, ["word()\nend"], 10, false, "word")[0]!.arguments![0];
    send(10, "word()\r\nend", 2);
    tracker.confirm(id);
    expect(tracker.metrics.snapshot().characters).toBe(6);
  });
  it("merges a partial estimate into a later confirmed completion", () => {
    const { tracker, offer, send } = setup();
    offer(undefined, ["hello world"]);
    send(10, "hello ");
    expect(tracker.getStats().partialEstimated).toBe(1);
    const id = offer(undefined, ["world"], 16, true)[0]!.arguments![0];
    send(16, "world");
    tracker.confirm(id);
    expect(tracker.getStats()).toMatchObject({ offered: 1, partialEstimated: 0, accepted: 1 });
    expect(tracker.metrics.snapshot().characters).toBe(5);
  });
  it("does not learn from unconfirmed partials, edits elsewhere, superseded or expired offers", () => {
    vi.useFakeTimers();
    const { tracker, offer, send, data } = setup();
    offer("typescript", ["hello world"]);
    send(10, "hello ");
    offer("typescript");
    send(100, "other");
    const id = offer("typescript")[0]!.arguments![0];
    vi.advanceTimersByTime(30001);
    tracker.confirm(id);
    expect(tracker.getStats().accepted).toBe(0);
    tracker.dispose();
    expect(data.size).toBe(0);
  });
  it("deduplicates streaming refreshes, while allowing acceptance before the final chunk", () => {
    const { tracker, offer, send } = setup();
    const first = offer(undefined, ["abc"]);
    offer(undefined, ["abcde"], 10, true);
    offer(undefined, ["abcde"]);
    send(10, "abc");
    tracker.confirm(first[0]!.arguments![0]);
    expect(tracker.getStats()).toMatchObject({ accepted: 1, offered: 1 });
    expect(tracker.metrics.snapshot().characters).toBe(3);
  });
  it("detects immediate full undo, but ignores an unrelated deletion or late undo", () => {
    vi.useFakeTimers();
    const { tracker, accept, send } = setup();
    accept();
    send(10, "", 12, 1);
    accept();
    send(9, "", 12);
    accept();
    vi.advanceTimersByTime(5001);
    send(10, "", 12, 1);
    expect(tracker.metrics.snapshot()).toMatchObject({ characters: 36, retained: 24, reverted: 1 });
  });
  it("resets the session independently from learned preferences and invalidates old commands", () => {
    const { tracker, offer, accept } = setup();
    for (let i = 0; i < 12; i++) accept("typescript");
    const id = offer()[0]!.arguments![0];
    tracker.resetSession();
    tracker.confirm(id);
    expect(tracker.getStats()).toMatchObject({ offered: 0, accepted: 0 });
    expect(tracker.metrics.snapshot().characters).toBe(0);
    expect(tracker.preference("typescript")).toBe(1);
  });
  it("uses only eligible results, persists aggregate counts and clears the profile", async () => {
    vi.useFakeTimers();
    const { tracker, accept, offer, send, data, workspace } = setup();
    for (let i = 0; i < 12; i++) {
      accept("typescript");
      offer("python");
      send(10, "x");
      accept("cpp");
      send(10, "", 12);
    }
    accept();
    vi.advanceTimersByTime(6000);
    expect(tracker.preference("typescript")).toBe(1);
    expect(tracker.preference("python")).toBe(-1);
    expect(tracker.preference("cpp")).toBe(-1);
    expect(Object.fromEntries(data.get("dsFim.languageFeedback.v2"))).toEqual({
      typescript: { total: 12, positive: 12 },
      python: { total: 12, positive: 0 },
      cpp: { total: 12, positive: 0 },
    });
    const next = new FeedbackTracker(workspace, vi.fn());
    active.push(next);
    expect(next.preference("typescript")).toBe(1);
    await next.resetProfiles();
    expect(next.preference("typescript")).toBe(0);
    expect(data.get("dsFim.languageFeedback.v2")).toBeUndefined();
  });
  it("bounds the language history and decays older observations", () => {
    const { tracker, offer, send, accept, data } = setup();
    for (let i = 0; i < 30; i++) {
      offer("language" + i);
      send(10, "x");
    }
    for (let i = 0; i < 200; i++) accept("typescript");
    tracker.dispose();
    const profiles = data.get("dsFim.languageFeedback.v2");
    expect(profiles).toHaveLength(24);
    expect(profiles.at(-1)[1].total).toBeLessThanOrEqual(64);
  });
});
