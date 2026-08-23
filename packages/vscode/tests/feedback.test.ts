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
