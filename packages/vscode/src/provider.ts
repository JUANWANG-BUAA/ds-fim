import { FimEngine, wait, type ContextParts, type CompleteRequest, type CompleteOk } from "@ds-fim/core";
import * as vscode from "vscode";
import { Continuation, TypingCadence, planLength } from "./adaptive.ts";
import type { CodebaseContext } from "./codebase-context.ts";
import type { FeedbackTracker } from "./feedback.ts";
import { redactSecrets } from "./redact.ts";
import { isDebugContext, isEnabled, readBehavior, readFimConfig } from "./settings.ts";
import type { ApiKeyStore } from "./secrets.ts";
import { pauseReason, type FimStatusBar } from "./statusBar.ts";
import type { TabLru } from "./tab-lru.ts";
import type { UiHub } from "./ui-hub.ts";
import { collectInput } from "./workspace.ts";

type Origin = {
  offset: number;
  automatic: boolean;
  config: CompleteRequest["config"];
  from: number | undefined;
};
type StreamSession = Origin & {
  document: vscode.TextDocument;
  version: number;
  selected: string | undefined;
  accumulated: string;
  ended?: boolean;
  hasContent?: boolean;
  expires: number;
};

export class DsFimCompletionProvider implements vscode.InlineCompletionItemProvider {
  private readonly continuation = new Continuation();
  private readonly cadence = new TypingCadence();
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

  onEdit(event: vscode.TextDocumentChangeEvent): void {
    this.cancel();
    this.feedback?.metrics.edit(event);
    this.feedback?.refreshSoon();
    this.continuation.advance(event);
    if (readBehavior().adaptiveDebounce) this.cadence.observe(event);
  }

  changeEditor(): void {
    this.cancel();
    this.cadence.reset();
    this.continuation.clear();
    this.feedback?.forgetPending();
    this.lastCompletionTexts = [];
  }

  reset(): void {
    this.changeEditor();
    this.engine.clearCache();
    this.lastParts = undefined;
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
      this.changeEditor();
      if (enabled) this.status.set("paused", reason);
      else this.status.set("disabled");
      this.hub.ping();
      return null;
    }

    const config = readFimConfig();
    const behavior = readBehavior();
    const automatic = context.triggerKind === vscode.InlineCompletionTriggerKind.Automatic;
    const preference = behavior.personalize ? (this.feedback?.preference(document.languageId) ?? 0) : 0;
    const offset = document.offsetAt(position);
    const version = document.version;
    const selection = context.selectedCompletionInfo;
    const selected = selection?.text;
    const range = selection?.range ?? new vscode.Range(position, position);
    const deliver = (texts: string[], refresh = false, from?: number, learn = automatic) => {
      const full = selected ? texts.map((text) => selected + text) : texts;
      const commands = this.feedback?.offer(
        document.uri.toString(),
        selection ? document.offsetAt(range.start) : offset,
        full,
        behavior.personalize && learn && !selection ? document.languageId : undefined,
        refresh,
        selected,
      );
      this.feedback?.metrics.delivered(from);
      return full.map((text, i) => new vscode.InlineCompletionItem(text, range, commands?.[i]));
    };
    const stream = this.streamSession;
    if (
      stream &&
      stream.document === document &&
      stream.version === version &&
      stream.offset === offset &&
      stream.selected === selected &&
      stream.expires > started
    ) {
      return stream.accumulated.trim() ? deliver([stream.accumulated], true, undefined, stream.automatic) : null;
    }

    this.cancel();
    if (selection || !behavior.reuseSuggestions) this.continuation.clear();
    const from = this.feedback?.metrics.start(version, offset, automatic, started);
    const remaining = this.continuation.get(document, offset, config);
    if (remaining) {
      const notify = !this.lastCacheHit || this.lastUsage !== undefined;
      this.lastCompletionTexts = remaining;
      this.lastLatencyMs = Date.now() - started;
      this.lastUsage = undefined;
      this.lastCacheHit = true;
      if (notify) {
        this.status.setMetrics(vscode.l10n.t("Reused suggestion") + " · " + this.lastLatencyMs + "ms");
        this.status.set("idle");
        this.hub.ping();
      }
      const suggestions = deliver(remaining, true, from);
      this.feedback?.metrics.completed(from, false, true);
      return suggestions;
    }
    const origin = { offset, automatic, config, from };
    const controller = new AbortController();
    this.inflight = controller;
    const signal = controller.signal;
    const subscription = token.onCancellationRequested(() => controller.abort());
    const stale = () => signal.aborted || document.version !== version || this.inflight !== controller;
    try {
      if (automatic) {
        const delay = behavior.adaptiveDebounce ? this.cadence.delay(config.debounceMs, preference) : config.debounceMs;
        if (delay) await wait(delay, signal);
      }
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
      const planned = planLength(config, behavior.completionLength, automatic, input, preference);
      const request: CompleteRequest = { input, config: planned, apiKey, signal };
      if (config.streamingGhost && config.maxCandidates === 1) {
        const session = { ...origin, document, version, selected, accumulated: "", expires: Infinity };
        this.streamSession = session;
        const initial = await this.startStreaming(request, session, started);
        return !stale() && initial ? deliver([initial], false, from) : null;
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
      this.record(document, items, started, origin, selected);
      const suggestions = deliver(
        items.map((result) => result.text),
        false,
        from,
      );
      this.feedback?.metrics.completed(from, items[0]!.cacheHit);
      return suggestions;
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

  private record(
    document: vscode.TextDocument,
    items: CompleteOk[],
    started: number,
    origin: Origin,
    selected?: string,
  ): void {
    const first = items[0]!;
    this.lastParts = first.parts;
    this.lastLatencyMs = Date.now() - started;
    this.lastUsage = first.usage;
    this.lastCacheHit = first.cacheHit;
    this.lastCompletionTexts = items.map((item) => (selected ?? "") + item.text);
    const behavior = readBehavior();
    if (selected === undefined && behavior.reuseSuggestions) {
      this.continuation.remember(document, origin.offset, this.lastCompletionTexts, origin.config);
    }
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
        if (request.config.maxCompletionLines === 1) {
          if (session.ended) return;
          const end = delta.search(/[\r\n]/);
          if (end >= 0) {
            session.ended = true;
            delta = delta.slice(0, end);
          }
          if (!delta) return;
        }
        session.accumulated += delta;
        if (!session.hasContent) {
          if (!/\S/u.test(delta)) return;
          session.hasContent = true;
        }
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
          this.feedback?.metrics.completed(session.from, result.cacheHit);
          this.record(session.document, [result], started, session, session.selected);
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
