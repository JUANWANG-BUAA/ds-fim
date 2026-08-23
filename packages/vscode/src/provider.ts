import { approxTokensForModel, FimEngine, wait, type ContextParts } from "@ds-fim/core";
import * as vscode from "vscode";
import type { CodebaseContext } from "./codebase-context.ts";
import type { FeedbackTracker } from "./feedback.ts";
import { redactSecrets } from "./redact.ts";
import { isDebugContext, isEnabled, readFimConfig } from "./settings.ts";
import type { ApiKeyStore } from "./secrets.ts";
import type { FimStatusBar } from "./statusBar.ts";
import type { TabLru } from "./tab-lru.ts";
import type { UiHub } from "./ui-hub.ts";
import { collectInput, isSensitivePath } from "./workspace.ts";

type StreamSession = {
  uri: string;
  version: number;
  offset: number;
  controller: AbortController;
  accumulated: string;
  finalText?: string;
  done: boolean;
};

export class DsFimCompletionProvider implements vscode.InlineCompletionItemProvider {
  private inflight: AbortController | undefined;
  private streamSession: StreamSession | undefined;
  private streamRefreshScheduled = false;
  private streamRefreshTimer: NodeJS.Timeout | undefined;
  lastParts: ContextParts | undefined;
  lastCompletionTexts: string[] = [];
  lastLatencyMs: number | undefined;
  lastUsage: { promptTokens?: number; completionTokens?: number; promptCacheHitTokens?: number; promptCacheMissTokens?: number } | undefined;
  lastCacheHit = false;
  lastProviderCallAt = 0;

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

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.InlineCompletionItem[] | null> {
    this.lastProviderCallAt = Date.now();
    if (!isEnabled()) {
      this.status.set("disabled");
      return null;
    }
    if (!vscode.workspace.isTrusted) {
      this.status.set("disabled", vscode.l10n.t("Trust this workspace to enable code completions"));
      return null;
    }
    if (isSensitivePath(document.fileName) || document.languageId === "dotenv") {
      this.status.set("disabled", vscode.l10n.t("Completions are disabled for sensitive files"));
      return null;
    }
    if (vscode.window.activeTextEditor?.selections && vscode.window.activeTextEditor.selections.length > 1) {
      return null;
    }
    if (!vscode.window.activeTextEditor?.selection.isEmpty) {
      return null;
    }

    const apiKey = await this.keys.get();
    if (!apiKey) {
      this.status.set("nokey");
      return null;
    }

    const config = readFimConfig();
    const currentOffset = document.offsetAt(position);

    // Single-candidate completions are streamed through the native inline UI by
    // returning progressively longer snippets and re-triggering inline suggest.
    if (config.maxCandidates <= 1 && config.streamingGhost) {
      if (this.streamSession) {
        const session = this.streamSession;
        if (
          session.uri === document.uri.toString() &&
          session.version === document.version &&
          session.offset === currentOffset
        ) {
          const range = context.selectedCompletionInfo
            ? new vscode.Range(context.selectedCompletionInfo.range.start, position)
            : new vscode.Range(position, position);
          if (session.accumulated.length > 0) {
            return [new vscode.InlineCompletionItem(session.accumulated, range)];
          }
          return null;
        }
        session.controller.abort();
        this.streamSession = undefined;
      }
      return this.startStreaming(document, position, context, config, apiKey, token);
    }

    this.inflight?.abort();
    const controller = new AbortController();
    this.inflight = controller;
    token.onCancellationRequested(() => controller.abort());
    await wait(config.debounceMs, controller.signal);
    if (controller.signal.aborted || token.isCancellationRequested) {
      return null;
    }

    const selected = context.selectedCompletionInfo?.text;
    const input = await collectInput(document, position, config, this.tabs, selected, this.codebase);
    if (controller.signal.aborted || token.isCancellationRequested) {
      return null;
    }
    this.status.set("loading");
    this.hub.ping();

    const baseRequest = {
      input,
      config,
      apiKey,
      signal: controller.signal,
    };
    const streamed: string[] = [];
    const requestStartedAt = Date.now();
    const results =
      config.maxCandidates > 1
        ? await this.engine.completeMany(baseRequest, config.maxCandidates)
        : await this.engine.complete({
            ...baseRequest,
            onDelta: (delta) => {
              streamed.push(delta);
              if (isDebugContext()) {
                this.output.append(delta);
              }
            },
          });

    if (this.inflight !== controller) {
      return null;
    }

    const okResults = Array.isArray(results) ? results : results.ok ? [results] : [];
    if (okResults.length === 0) {
      const failure = Array.isArray(results) ? undefined : results;
      if (failure && !failure.ok && (failure.reason === "aborted" || failure.reason === "skipped" || failure.reason === "empty")) {
        this.status.setMetrics(`No suggestion: ${failure.message}`);
        this.status.set(isEnabled() ? "idle" : "disabled");
        this.hub.ping();
        return null;
      }
      if (failure && !failure.ok) {
        this.status.set("error", redactSecrets(failure.message.slice(0, 180)));
        this.output.appendLine(`[${failure.reason}] ${redactSecrets(failure.message)}`);
        this.hub.ping();
        return null;
      }
      this.status.set("error", "No completions returned");
      this.hub.ping();
      return null;
    }

    const first = okResults[0]!;
    this.lastParts = first.parts;
    this.lastLatencyMs = Date.now() - requestStartedAt;
    this.lastUsage = first.usage;
    this.lastCacheHit = first.cacheHit;
    const metrics = [
      `latency ${this.lastLatencyMs}ms`,
      `cache ${first.cacheHit}`,
      first.usage ? `prompt ${first.usage.promptTokens} completion ${first.usage.completionTokens}` : "",
    ].filter(Boolean).join(" · ");
    this.status.setMetrics(metrics);
    if (isDebugContext()) {
      this.output.appendLine(
        `prompt=${first.parts.prompt.length} suffix=${first.parts.suffix.length} extras=${first.parts.extrasChars} gap=${first.parts.gap} cache=${first.cacheHit} out=${first.text.length} candidates=${okResults.length} estTokens=${approxTokensForModel(first.parts.prompt.length, config.model)}`,
      );
      if (first.usage) {
        this.output.appendLine(
          `usage: prompt=${first.usage.promptTokens} completion=${first.usage.completionTokens} cacheHit=${first.usage.promptCacheHitTokens} cacheMiss=${first.usage.promptCacheMissTokens}`,
        );
      }
      if (this.lastLatencyMs !== undefined) {
        this.output.appendLine(`latency=${this.lastLatencyMs}ms`);
      }
      if (streamed.length > 0) {
        this.output.appendLine(`streamed=${streamed.length} chunks`);
      }
    }
    this.status.set(isEnabled() ? "idle" : "disabled");
    this.hub.ping();

    // FIM completions are inserted at the cursor, not as a full-word replacement.
    // An explicit empty range keeps mid-word suggestions (e.g. inside a function name) visible.
    const range = context.selectedCompletionInfo
      ? new vscode.Range(context.selectedCompletionInfo.range.start, position)
      : new vscode.Range(position, position);

    this.lastCompletionTexts = okResults.map((item) => item.text);
    this.feedback?.recordShown(document.uri.toString(), this.lastCompletionTexts);

    return okResults.map((item) => new vscode.InlineCompletionItem(item.text, range));
  }

  private async startStreaming(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    config: ReturnType<typeof readFimConfig>,
    apiKey: string,
    token: vscode.CancellationToken,
  ): Promise<vscode.InlineCompletionItem[] | null> {
    this.inflight?.abort();
    const controller = new AbortController();
    this.inflight = controller;
    token.onCancellationRequested(() => controller.abort());

    await wait(config.debounceMs, controller.signal);
    if (controller.signal.aborted || token.isCancellationRequested) {
      return null;
    }

    const selected = context.selectedCompletionInfo?.text;
    const input = await collectInput(document, position, config, this.tabs, selected, this.codebase);
    if (controller.signal.aborted || token.isCancellationRequested) {
      return null;
    }
    this.status.set("loading");
    this.hub.ping();

    const session: StreamSession = {
      uri: document.uri.toString(),
      version: document.version,
      offset: document.offsetAt(position),
      controller,
      accumulated: "",
      done: false,
    };
    this.streamSession = session;

    const range = context.selectedCompletionInfo
      ? new vscode.Range(context.selectedCompletionInfo.range.start, position)
      : new vscode.Range(position, position);

    const firstChunk = await new Promise<string | undefined>((resolve) => {
      let settled = false;
      const finish = (value?: string): void => {
        if (!settled) {
          settled = true;
          resolve(value);
        }
      };
      const timer = setTimeout(() => finish(undefined), 1500);

      void this.engine
        .complete({
          input,
          config,
          apiKey,
          signal: controller.signal,
          onDelta: (delta) => {
            session.accumulated += delta;
            if (!settled) {
              clearTimeout(timer);
              settled = true;
              resolve(session.accumulated);
            }
            this.scheduleStreamRefresh();
          },
        })
        .then((result) => {
          session.done = true;
          clearTimeout(timer);
          if (result.ok) {
            session.finalText = result.text;
            session.accumulated = result.text;
            this.lastParts = result.parts;
            finish(result.text);
            this.scheduleStreamRefresh();
          } else {
            finish(undefined);
          }
          this.status.set(isEnabled() ? "idle" : "disabled");
          this.hub.ping();
        })
        .catch(() => {
          session.done = true;
          clearTimeout(timer);
          finish(undefined);
        });
    });

    if (session !== this.streamSession || !firstChunk) {
      return null;
    }
    this.lastCompletionTexts = [firstChunk];
    return [new vscode.InlineCompletionItem(firstChunk, range)];
  }

  private scheduleStreamRefresh(): void {
    if (this.streamRefreshScheduled) {
      return;
    }
    this.streamRefreshScheduled = true;
    this.streamRefreshTimer = setTimeout(() => {
      this.streamRefreshScheduled = false;
      void vscode.commands.executeCommand("editor.action.inlineSuggest.trigger");
    }, 90);
  }
}
