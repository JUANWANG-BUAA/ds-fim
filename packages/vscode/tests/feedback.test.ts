import { describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  listeners: [] as Array<(event: unknown) => void>,
}));

vi.mock("vscode", () => ({
  workspace: {
    onDidChangeTextDocument: (listener: (event: unknown) => void) => {
      mock.listeners.push(listener);
      return { dispose: () => undefined };
    },
  },
}));

import { FeedbackTracker } from "../src/feedback.ts";

function createTracker() {
  const state = new Map<string, unknown>();
  const memento = {
    get: (key: string) => state.get(key),
    update: async (key: string, value: unknown) => {
      state.set(key, value);
    },
  } as never;
  return new FeedbackTracker(memento);
}

function emitChange(uri: string, inserted: string): void {
  for (const listener of mock.listeners) {
    listener({
      document: { uri: { toString: () => uri } },
      contentChanges: [{ text: inserted }],
    });
  }
}

describe("FeedbackTracker", () => {
  it("increments shown when a completion is shown", () => {
    const tracker = createTracker();
    tracker.recordShown("file:///a.ts", ["hello"]);
    expect(tracker.getStats().shown).toBe(1);
  });

  it("counts exact inserted completion as accepted", () => {
    const tracker = createTracker();
    tracker.recordShown("file:///a.ts", ["hello"]);
    emitChange("file:///a.ts", "hello");
    expect(tracker.getStats().accepted).toBe(1);
    expect(tracker.getStats().rejected).toBe(0);
  });

  it("does not count partial typing as accepted", () => {
    const tracker = createTracker();
    tracker.recordShown("file:///a.ts", ["hello world"]);
    emitChange("file:///a.ts", "hello");
    expect(tracker.getStats().accepted).toBe(0);
  });

  it("records a meaningful prefix as a partial acceptance", () => {
    const tracker = createTracker();
    tracker.recordShown("file:///a.ts", ["hello world"]);
    emitChange("file:///a.ts", "hello ");
    expect(tracker.getStats().partialAccepted).toBe(1);
    expect(tracker.acceptanceRate()).toBe(1);
  });

  it("counts a new suggestion as rejecting the previous one", () => {
    const tracker = createTracker();
    tracker.recordShown("file:///a.ts", ["first"]);
    tracker.recordShown("file:///a.ts", ["second"]);
    const stats = tracker.getStats();
    expect(stats.shown).toBe(2);
    expect(stats.rejected).toBe(1);
  });
});

describe("workspace preferences", () => {
  function setup() {
    const data = new Map();
    const workspace = {
      get: (key: string) => data.get(key),
      update: async (key: string, value: unknown) => data.set(key, value),
    } as never;
    const tracker = new FeedbackTracker({ get: vi.fn(), update: vi.fn() } as never, workspace);
    const send = (rangeOffset: number, text: string) =>
      mock.listeners.at(-1)!({
        document: { uri: { toString: () => "/private/file.ts" } },
        contentChanges: [{ rangeOffset, text }],
      });
    const show = (language?: string) => tracker.recordShown("/private/file.ts", ["privateValue"], 10, language);
    return { data, tracker, send, show, workspace };
  }
  it("records matching tails once and ignores typing at other offsets", () => {
    const { tracker, send, show } = setup();
    show("typescript");
    show("typescript");
    send(10, "p");
    send(11, "rivateValue");
    show("typescript");
    send(15, "privateValue");
    expect(tracker.getStats()).toEqual({ shown: 2, accepted: 1, partialAccepted: 0, rejected: 0 });
    tracker.dispose();
  });
  it("uses automatic samples only, persists per-language counts and resets independently", async () => {
    const { tracker, data, send, show, workspace } = setup();
    for (let i = 0; i < 11; i++) {
      show("typescript");
      send(10, "privateValue");
      show("python");
      send(10, "no");
    }
    show();
    send(10, "privateValue");
    expect(tracker.preference("typescript")).toBe(0);
    show("typescript");
    send(10, "privateValue");
    show("python");
    send(10, "no");
    expect(tracker.preference("typescript")).toBe(1);
    expect(tracker.preference("python")).toBe(-1);
    tracker.dispose();
    expect(data.get("dsFim.languageFeedback")).toEqual([
      ["typescript", { total: 12, positive: 12 }],
      ["python", { total: 12, positive: 0 }],
    ]);
    const next = new FeedbackTracker({ get: vi.fn(), update: vi.fn() } as never, workspace);
    expect(next.preference("typescript")).toBe(1);
    await next.resetProfiles();
    expect(next.preference("typescript")).toBe(0);
    expect(data.get("dsFim.languageFeedback")).toBeUndefined();
    next.dispose();
  });
  it("bounds the language history and decays old observations", () => {
    const { tracker, data, send, show } = setup();
    for (let i = 0; i < 30; i++) {
      show("language" + i);
      send(10, "x");
    }
    for (let i = 0; i < 200; i++) {
      show("typescript");
      send(10, "privateValue");
    }
    tracker.dispose();
    const profiles = data.get("dsFim.languageFeedback");
    expect(profiles).toHaveLength(24);
    expect(profiles.at(-1)[1].total).toBeLessThanOrEqual(64);
  });
});
