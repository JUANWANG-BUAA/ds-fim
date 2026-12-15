import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FimEngine, DEFAULT_FIM_CONFIG, type FimClientRequest } from "@ds-fim/core";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { pauseReason, syncStatus } from "../src/statusBar.ts";
import { collectInput } from "../src/workspace.ts";
import { CodebaseContext } from "../src/codebase-context.ts";
import { TabLru } from "../src/tab-lru.ts";
import { DsFimCompletionProvider } from "../src/provider.ts";
import {
  projectControlledFields,
  initModelState,
  invalidateConfig,
  readFimConfig,
  updateModel,
  updateSettings,
} from "../src/settings.ts";
import { fetchModels, modelListUrl, selectModel } from "../src/model-picker.ts";

const mock = vi.hoisted(() => ({
  config: new Map<string, unknown>(),
  docs: [] as vscode.TextDocument[],
  commands: vi.fn(async () => []),
  pick: vi.fn(),
  input: vi.fn(),
  find: vi.fn(),
  read: vi.fn(),
  folders: [] as { uri: { fsPath: string } }[],
}));
vi.mock("vscode", () => ({
  ConfigurationTarget: { Global: 1, Workspace: 2 },
  InlineCompletionTriggerKind: { Automatic: 1, Invoke: 0 },
  InlineCompletionItem: class {
    constructor(
      public insertText: string,
      public range: unknown,
    ) {}
  },
  Range: class {
    constructor(
      public start: unknown,
      public end: unknown,
    ) {}
  },
  l10n: { t: (s: string) => s },
  window: { showQuickPick: mock.pick, showInputBox: mock.input, activeTextEditor: undefined },
  commands: { executeCommand: mock.commands },
  workspace: {
    isTrusted: true,
    textDocuments: mock.docs,
    workspaceFolders: mock.folders,
    getWorkspaceFolder: (uri: { fsPath: string }) => ({ uri: { fsPath: uri.fsPath.split("/").slice(0, 2).join("/") } }),
    getConfiguration: () => ({
      get: (k: string, d: unknown) => mock.config.get(k) ?? d,
      update: async (k: string, v: unknown) => {
        mock.config.set(k, v);
      },
      inspect: () => ({}),
    }),
    findFiles: mock.find,
    fs: { readFile: mock.read, stat: async () => ({ size: 64 }) },
  },
}));

function document(path: string, text: string, lang = "typescript"): vscode.TextDocument {
  const doc = {
    fileName: path,
    languageId: lang,
    version: 1,
    uri: { fsPath: path, scheme: "file", toString: () => path },
    getText: vi.fn((range?: vscode.Range) => text.slice(range?.start.character, range?.end.character)),
    positionAt: (n: number) => ({ line: 0, character: Math.min(n, text.length) }),
    offsetAt: (p: vscode.Position) => p.character,
  } as unknown as vscode.TextDocument;
  mock.docs.push(doc);
  return doc;
}

beforeEach(() => {
  mock.config.clear();
  mock.docs.length = mock.folders.length = 0;
  vi.clearAllMocks();
  const state = new Map<string, string>();
  initModelState({
    get: (k: string) => state.get(k),
    update: async (k: string, v: string) => state.set(k, v),
  } as never);
});
afterEach(() => vi.useRealTimers());

describe("model selection", () => {
  it("resolves both aliases and arbitrary IDs, without changing providers", async () => {
    expect(readFimConfig().model).toBe("deepseek-flash");
    await updateModel("pro");
    expect(readFimConfig().model).toBe("deepseek-v4-pro");
    mock.pick.mockResolvedValueOnce({ action: "input" });
    mock.input.mockResolvedValueOnce("  vendor/model:latest ");
    await selectModel({} as never);
    expect(readFimConfig().model).toBe("vendor/model:latest");
    mock.config.set("provider", "openai-compatible");
    invalidateConfig();
    await updateModel("flash");
    expect(readFimConfig().model).toBe("flash");
    expect(mock.config.get("model")).toBe("vendor/model:latest");
    expect(mock.config.get("customModel")).toBe("flash");
  });

  it("overrides project defaults locally and restores them without editing project files", async () => {
    const folder = mkdtempSync(join(tmpdir(), "dsfim-test-"));
    try {
      mock.folders.push({ uri: { fsPath: folder } });
      const file = join(folder, ".dsfim.json");
      writeFileSync(file, JSON.stringify({ model: "project-model", apiBase: "https://invalid.example" }));
      const first = readFimConfig();
      expect(first.model).toBe("project-model");
      expect(first.apiBase).toBe(DEFAULT_FIM_CONFIG.apiBase);
      await updateModel("pro");
      expect(readFimConfig().model).toBe("deepseek-v4-pro");
      expect(mock.config.size).toBe(0);
      await updateModel(undefined);
      expect(readFimConfig().model).toBe("project-model");
      writeFileSync(file, '{"model":"next"}');
      expect(readFimConfig().model).toBe("project-model");
      invalidateConfig();
      expect(readFimConfig().model).toBe("next");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("uses the provider's model endpoint and filters malformed and duplicate IDs", async () => {
    const request = vi.fn(async () =>
      Response.json({ data: [{ id: "a" }, null, { id: "b" }, { id: "a" }, { id: "<script>" }] }),
    );
    expect(await fetchModels(readFimConfig(), "sk-fake", request)).toEqual(["a", "b"]);
    expect(request).toHaveBeenCalledWith(
      "https://api.deepseek.com/models",
      expect.objectContaining({
        headers: { Authorization: "Bearer sk-fake" },
        redirect: "error",
      }),
    );
    expect(modelListUrl("http://localhost:1234/v1/", "openai-compatible")).toBe("http://localhost:1234/v1/models");
  });

  it("enables nonzero codebase budgets when toggled from balanced", async () => {
    await updateSettings({ includeCodebase: true });
    invalidateConfig();
    expect(readFimConfig().contextMode).toBe("custom");
    expect(readFimConfig().maxCodebaseFiles).toBeGreaterThan(0);
    expect(readFimConfig().codebaseBudgetChars).toBeGreaterThan(0);
  });
});

describe("context collection", () => {
  it("excludes secret tabs, dotenv and other projects before reading", async () => {
    const tabs = new TabLru();
    const doc = document("/app/a.ts", "const value = ");
    const hidden = [".env", ".env.dev", "id_rsa", "server.pem", "credentials.json"].map((name) =>
      document("/app/" + name, "PASSWORD=demo"),
    );
    hidden.push(document("/app/config", "PASSWORD=demo", "dotenv"), document("/other/a.ts", "PASSWORD=demo"));
    document("/app/helper.ts", "export const n=42;");
    for (const d of mock.docs) tabs.touch(d.uri.toString());
    const input = await collectInput(doc, doc.positionAt(14), readFimConfig(), tabs, undefined);
    expect(input.extras.map((e) => e.filepath)).toEqual(["helper.ts"]);
    for (const d of hidden) expect(d.getText).not.toHaveBeenCalled();
  });

  it("reads bounded regions and preserves the hole and suffix with no fast-mode LSP calls", async () => {
    mock.config.set("contextMode", "fast");
    const prefix = "HEADER" + "x".repeat(500000) + "return ";
    const doc = document("/app/a.ts", prefix + "TAIL");
    const input = await collectInput(doc, doc.positionAt(prefix.length), readFimConfig(), new TabLru(), undefined);
    expect(input.text.length).toBeLessThanOrEqual(8005);
    expect(input.text.startsWith("HEADER")).toBe(true);
    expect(input.text.slice(0, input.cursorOffset).endsWith("return ")).toBe(true);
    expect(input.text.slice(input.cursorOffset)).toBe("TAIL");
    expect(mock.commands).not.toHaveBeenCalled();
  });

  it("does not wait indefinitely for a symbol provider", async () => {
    vi.useFakeTimers();
    mock.commands.mockImplementationOnce(() => new Promise(() => {}));
    const doc = document("/app/a.ts", "const n = ");
    const input = collectInput(doc, doc.positionAt(10), readFimConfig(), new TabLru(), undefined);
    await vi.advanceTimersByTimeAsync(41);
    expect((await input).semantic).toBeUndefined();
  });

  it("shares indexing, honors relative imports, and evicts only the changed file", async () => {
    const index = new CodebaseContext();
    const doc = document("/app/src/a.ts", "import x from '../lib/tool'");
    const local = document("/app/src/foo.ts", "foo");
    const imported = document("/app/lib/tool.ts", "tool");
    mock.find.mockResolvedValue([doc.uri, local.uri, imported.uri]);
    mock.read.mockResolvedValue(Buffer.from("export const x=1"));
    const run = () =>
      index.relatedFiles(doc.uri, doc.getText(), {
        ...readFimConfig(),
        maxCodebaseFiles: 1,
        codebaseBudgetChars: 1000,
      });
    const [files] = await Promise.all([run(), run()]);
    expect(files[0]?.filepath).toBe("lib/tool.ts");
    expect(mock.find).toHaveBeenCalledTimes(1);
    mock.read.mockClear();
    await run();
    expect(mock.read).not.toHaveBeenCalled();
    index.invalidate(imported.uri);
    await run();
    expect(mock.read).toHaveBeenCalledTimes(1);
    expect(mock.find).toHaveBeenCalledTimes(1);
  });
});

function setupProvider(complete: (req: FimClientRequest) => Promise<{ text: string; finishReason: "stop" }>) {
  mock.config.set("contextMode", "fast");
  const doc = document("/app/app.ts", "export const answer = ");
  const pos = doc.positionAt(Infinity);
  Object.assign(vscode.window, {
    activeTextEditor: { document: doc, selection: { isEmpty: true, active: pos }, selections: [{}] },
  });
  const status = { set: vi.fn(), setMetrics: vi.fn(), getKind: () => "idle" };
  const provider = new DsFimCompletionProvider(
    new FimEngine({ id: "test", complete }),
    { get: async () => "sk-fake" } as never,
    status as never,
    new TabLru(),
    { appendLine: vi.fn() } as never,
    { ping: vi.fn() } as never,
  );
  const run = (triggerKind = 0, selectedCompletionInfo?: unknown) =>
    provider.provideInlineCompletionItems(
      doc,
      pos,
      { triggerKind, selectedCompletionInfo } as never,
      { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: vi.fn() }) } as never,
    );
  return { run, provider, doc, pos };
}

describe("provider lifecycle", () => {
  it("uses selected IDs in requests and never reuses another model's cache", async () => {
    const complete = vi.fn(async (req: FimClientRequest) => ({ text: req.model, finishReason: "stop" as const }));
    const { run } = setupProvider(complete);
    await run();
    await run();
    await updateModel("new-model");
    const suggestions = await run();
    expect(suggestions?.[0]?.insertText).toBe("new-model");
    expect(complete.mock.calls.map(([req]) => req.model)).toEqual(["deepseek-flash", "new-model"]);
  });
  it("replaces the selected range once and extends the native IntelliSense suggestion", async () => {
    const complete = vi.fn(async (req: FimClientRequest) => ({ text: "42;", finishReason: "stop" as const }));
    const { run, doc, pos } = setupProvider(complete);
    const items = await run(0, { text: "value = ", range: new vscode.Range(doc.positionAt(13), pos) });
    expect(complete.mock.calls[0]?.[0].prompt.endsWith("export const value = ")).toBe(true);
    expect(items?.[0]?.insertText).toBe("value = 42;");
  });
  it("cancels obsolete debounces before invoking the client", async () => {
    vi.useFakeTimers();
    const complete = vi.fn(async () => ({ text: "ok", finishReason: "stop" as const }));
    const { run } = setupProvider(complete);
    const first = run(1),
      second = run(1);
    await vi.advanceTimersByTimeAsync(91);
    expect(await first).toBeNull();
    expect((await second)?.[0]?.insertText).toBe("ok");
    expect(complete).toHaveBeenCalledTimes(1);
  });
  it("discards late streaming results after a model change", async () => {
    let finish!: () => void;
    const { run, provider } = setupProvider(
      (req) =>
        new Promise((resolve) => {
          req.onDelta?.("first");
          finish = () => resolve({ text: "old", finishReason: "stop" });
        }),
    );
    mock.config.set("streamingGhost", true);
    expect((await run())?.[0]?.insertText).toBe("first");
    provider.reset();
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    expect(provider.lastParts).toBeUndefined();
    expect(provider.lastCompletionTexts).toEqual([]);
  });
});

describe("editor state", () => {
  it("distinguishes local pauses from the user's global switch", async () => {
    const set = vi.fn();
    const status = { getKind: () => "idle", set } as never;
    Object.assign(vscode.window, { activeTextEditor: { document: document("/app/.env.local", "") } });
    await syncStatus(status, true);
    expect(set).toHaveBeenLastCalledWith("paused", "Paused for this sensitive file");
    Object.assign(vscode.window, { activeTextEditor: { document: document("/app/main.ts", "") } });
    await syncStatus(status, true);
    expect(set).toHaveBeenLastCalledWith("idle");
    mock.config.set("enable", false);
    await syncStatus(status, true);
    expect(set).toHaveBeenLastCalledWith("disabled");
  });
  it("explains why an untrusted workspace has no completions", () => {
    Object.assign(vscode.workspace, { isTrusted: false });
    try {
      expect(pauseReason()).toBe("Paused in an untrusted workspace");
    } finally {
      Object.assign(vscode.workspace, { isTrusted: true });
    }
  });
  it("only marks effective project values read-only", () => {
    const folder = mkdtempSync(join(tmpdir(), "dsfim-controls-"));
    try {
      mock.folders.push({ uri: { fsPath: folder } });
      writeFileSync(
        join(folder, ".dsfim.json"),
        JSON.stringify({ maxInputChars: 8000, maxOutputTokens: 32, model: "other" }),
      );
      expect(projectControlledFields()).toEqual(["maxOutputTokens"]);
      mock.config.set("contextMode", "custom");
      invalidateConfig();
      expect(projectControlledFields()).toEqual(["maxInputChars", "maxOutputTokens"]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
