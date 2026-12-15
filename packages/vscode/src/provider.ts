import { FimEngine, wait, type ContextParts, type CompleteRequest, type CompleteOk } from "@ds-fim/core";
import * as vscode from "vscode";
import type { CodebaseContext } from "./codebase-context.ts";
import type { FeedbackTracker } from "./feedback.ts";
import { redactSecrets } from "./redact.ts";
import { isDebugContext, isEnabled, readFimConfig } from "./settings.ts";
import type { ApiKeyStore } from "./secrets.ts";
import { pauseReason, type FimStatusBar } from "./statusBar.ts";
import type { TabLru } from "./tab-lru.ts";
import type { UiHub } from "./ui-hub.ts";
import { collectInput } from "./workspace.ts";

type StreamSession = {
  document: vscode.TextDocument;
  version: number;
  offset: number;
  selected: string | undefined;
  accumulated: string;
  expires: number;
};

export class DsFimCompletionProvider implements vscode.InlineCompletionItemProvider {
  private inflight: AbortController | undefined;
  private streamSession: StreamSession | undefined;
  private streamRefreshTimer: NodeJS.Timeout | undefined;
  lastParts: ContextParts | undefined;
  lastCompletionTexts: string[] = [];
  lastLatencyMs: number | undefined;
  lastUsage:
    | {
        promptTokens?: number;
        completionTokens?: number;
        promptCacheHitTokens?: number;
        promptCacheMissTokens?: number;
      }
    | undefined;
  lastCacheHit = false;
  callCount = 0;

  constructor(
    private readonly engine: FimEngine,
    private readonly keys: ApiKeyStore,
    private readonly status: FimStatusBar,
    private readonly tabs: TabLru,
    private readonly output: vscode.OutputChannel,
    private readonly hub: UiHub,
    private readonly codebase?: CodebaseContext,
    private readonly feedback?: FeedbackTracker,
  ) {}

  cancel(): void {
    this.inflight?.abort();
    this.inflight = undefined;
    this.streamSession = undefined;
    clearTimeout(this.streamRefreshTimer);
    this.streamRefreshTimer = undefined;
    if (this.status.getKind() === "loading") {
      this.status.set("idle");
      this.hub.ping();
    }
  }

  reset(): void {
    this.cancel();
    this.engine.clearCache();
    this.lastParts = undefined;
    this.lastCompletionTexts = [];
    this.lastLatencyMs = undefined;
    this.lastUsage = undefined;
    this.lastCacheHit = false;
    this.status.setMetrics("");
  }

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.InlineCompletionItem[] | null> {
    const started = Date.now();
    this.callCount++;
    if (token.isCancellationRequested) return null;
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document !== document || !editor.selection.isEmpty || editor.selections.length > 1)
      return null;
    const reason = pauseReason(document);
    const enabled = isEnabled();
    if (!enabled || reason) {
      this.cancel();
      if (enabled) this.status.set("paused", reason);
      else this.status.set("disabled");
      this.hub.ping();
      return null;
    }

    const config = readFimConfig();
    const offset = document.offsetAt(position);
    const version = document.version;
    const selection = context.selectedCompletionInfo;
    const selected = selection?.text;
    const range = selection?.range ?? new vscode.Range(position, position);
    const item = (text: string) => new vscode.InlineCompletionItem((selected ?? "") + text, range);
    const stream = this.streamSession;
    if (
      stream &&
      stream.document === document &&
      stream.version === version &&
      stream.offset === offset &&
      stream.selected === selected &&
      stream.expires > started
    ) {
      return stream.accumulated ? [item(stream.accumulated)] : null;
    }

    this.cancel();
    const controller = new AbortController();
    this.inflight = controller;
    const signal = controller.signal;
    const subscription = token.onCancellationRequested(() => controller.abort());
    const stale = () => signal.aborted || document.version !== version || this.inflight !== controller;
    try {
      if (context.triggerKind === vscode.InlineCompletionTriggerKind.Automatic) await wait(config.debounceMs, signal);
      if (stale()) return null;
      const apiKey = await this.keys.get();
      if (stale()) return null;
      if (!apiKey) {
        this.status.set("nokey");
        return null;
      }
      const input = await collectInput(document, position, config, this.tabs, selected, this.codebase, signal);
      if (selection) {
        // VS Code replaces the whole selected IntelliSense range. The FIM prompt must
        // include the selected item once, and the returned suggestion must extend it.
        const start = input.cursorOffset - (offset - document.offsetAt(range.start));
        const end = input.cursorOffset + document.offsetAt(range.end) - offset;
        if (start < 0 || end < start || end > input.text.length) return null;
        input.text = input.text.slice(0, start) + input.text.slice(end);
        input.cursorOffset = start;
      }
      if (stale()) return null;
      this.status.set("loading");
      this.hub.ping();
      const request: CompleteRequest = { input, config, apiKey, signal };
      if (config.streamingGhost && config.maxCandidates === 1) {
        const session = { document, version, offset, selected, accumulated: "", expires: Infinity };
        this.streamSession = session;
        const initial = await this.startStreaming(request, session, started);
        return !stale() && initial ? [item(initial)] : null;
      }

      if (isDebugContext() && config.maxCandidates === 1) {
        request.onDelta = (delta) => {
          if (!stale()) this.output.append(redactSecrets(delta));
        };
      }
      const result =
        config.maxCandidates > 1
          ? await this.engine.completeMany(request, config.maxCandidates)
          : await this.engine.complete(request);
      if (stale()) return null;
      if (!Array.isArray(result) && !result.ok) {
        this.failure(result.reason, result.message);
        return null;
      }
      const items = Array.isArray(result) ? result : [result];
      if (!items.length) {
        this.failure("empty", "No suggestions");
        return null;
      }
      this.record(document, items, started, selected);
      return items.map((result) => item(result.text));
    } catch (error) {
      if (!stale()) this.failure("unknown", String(error));
      return null;
    } finally {
      subscription.dispose();
      if (this.inflight === controller) {
        if (stale()) this.cancel();
        else if (!this.streamSession) this.inflight = undefined;
      }
    }
  }

  private failure(reason: string, detail: string): void {
    const message = redactSecrets(detail.slice(0, 180));
    if (["skipped", "empty", "aborted"].includes(reason)) {
      this.status.setMetrics("No suggestion: " + message);
      this.status.set("idle");
    } else {
      this.status.set("error", message);
      this.output.appendLine("[" + reason + "] " + message);
    }
    this.hub.ping();
  }

  private record(document: vscode.TextDocument, items: CompleteOk[], started: number, selected?: string): void {
    const first = items[0]!;
    this.lastParts = first.parts;
    this.lastLatencyMs = Date.now() - started;
    this.lastUsage = first.usage;
    this.lastCacheHit = first.cacheHit;
    this.lastCompletionTexts = items.map((item) => (selected ?? "") + item.text);
    this.feedback?.recordShown(document.uri.toString(), this.lastCompletionTexts);
    const metrics = [
      "total " + this.lastLatencyMs + "ms",
      "cache " + first.cacheHit,
      first.usage ? "tokens " + first.usage.promptTokens + " / " + first.usage.completionTokens : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (isDebugContext()) this.output.appendLine(metrics + " · candidates " + items.length);
    this.status.setMetrics(metrics);
    this.status.set("idle");
    this.hub.ping();
  }

  private startStreaming(
    request: CompleteRequest,
    session: StreamSession,
    started: number,
  ): Promise<string | undefined> {
    return new Promise((resolve) => {
      const current = () =>
        session === this.streamSession && !request.signal.aborted && session.document.version === session.version;
      const abort = () => resolve(undefined);
      request.signal.addEventListener("abort", abort, { once: true });
      request.onDelta = (delta) => {
        if (!current()) return;
        session.accumulated += delta;
        resolve(session.accumulated);
        this.scheduleStreamRefresh(session);
      };
      void this.engine
        .complete(request)
        .then((result) => {
          if (!current()) return;
          if (!result.ok) {
            this.streamSession = undefined;
            this.failure(result.reason, result.message);
            return;
          }
          const changed = session.accumulated && session.accumulated !== result.text;
          session.accumulated = result.text;
          session.expires = Date.now() + request.config.cacheTtlMs;
          this.record(session.document, [result], started, session.selected);
          resolve(result.text);
          if (changed) this.scheduleStreamRefresh(session);
        })
        .catch((error) => {
          if (current()) {
            this.streamSession = undefined;
            this.failure("unknown", String(error));
          }
        })
        .finally(() => {
          request.signal.removeEventListener("abort", abort);
          resolve(undefined);
        });
    });
  }

  private scheduleStreamRefresh(session: StreamSession): void {
    if (this.streamRefreshTimer) return;
    this.streamRefreshTimer = setTimeout(() => {
      this.streamRefreshTimer = undefined;
      const editor = vscode.window.activeTextEditor;
      if (
        session !== this.streamSession ||
        editor?.document !== session.document ||
        session.version !== session.document.version ||
        session.expires <= Date.now() ||
        session.document.offsetAt(editor.selection.active) !== session.offset
      )
        return;
      void vscode.commands.executeCommand("editor.action.inlineSuggest.trigger");
    }, 90);
  }
}
