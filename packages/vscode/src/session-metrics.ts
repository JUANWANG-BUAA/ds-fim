import type { TokenUsage } from "@ds-fim/core";
import type * as vscode from "vscode";

// No raw events are persisted. Keep a small rolling sample for the latency distribution.
class LatencyWindow {
  private readonly samples: number[] = [];
  private index = 0;
  private cached: { count: number; p50: number; p95: number } | undefined;

  add(ms: number): void {
    this.samples[this.index] = Math.max(0, Math.round(ms));
    this.index = (this.index + 1) % 256;
    this.cached = undefined;
  }

  snapshot() {
    if (this.cached) return this.cached;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const quantile = (q: number) => sorted[Math.ceil(sorted.length * q) - 1] ?? 0;
    return (this.cached = { count: sorted.length, p50: quantile(0.5), p95: quantile(0.95) });
  }
}

export class SessionMetrics {
  private readonly first = new LatencyWindow();
  private readonly final = new LatencyWindow();
  private latest: { version: number; offset: number; at: number } | undefined;
  private edits = 0;
  private inserted = 0;
  private requests = 0;
  private usageReports = 0;
  private promptTokens = 0;
  private outputTokens = 0;
  private reuses = 0;
  private hits = 0;
  private characters = 0;
  private reverted = 0;
  private removedCharacters = 0;

  edit(event: vscode.TextDocumentChangeEvent, now = Date.now()): void {
    this.latest = undefined;
    if (event.reason || !event.contentChanges.length) return;
    this.edits++;
    for (const change of event.contentChanges) this.inserted += change.text.length;
    const change = event.contentChanges[0]!;
    if (event.contentChanges.length === 1 && change.text.length <= 4096) {
      this.latest = { version: event.document.version, offset: change.rangeOffset + change.text.length, at: now };
    }
  }

  clearEdit(): void {
    this.latest = undefined;
  }

  // Match once per edit, including the editor's own scheduling delay.
  start(version: number, offset: number, automatic: boolean, now: number): number | undefined {
    const edit = this.latest;
    if (!automatic || !edit || edit.version !== version || edit.offset !== offset || now - edit.at > 2000) return;
    this.clearEdit();
    return edit.at;
  }

  delivered(from: number | undefined, now = Date.now()): void {
    if (from !== undefined) this.first.add(now - from);
  }

  completed(from: number | undefined, cacheHit: boolean, reused = false, now = Date.now()): void {
    if (from !== undefined) this.final.add(now - from);
    if (reused) this.reuses++;
    else if (cacheHit) this.hits++;
  }

  attempt(): void {
    this.requests++;
  }
  usage(value: TokenUsage): void {
    if (![value.promptTokens, value.completionTokens].every((n) => Number.isSafeInteger(n) && n >= 0)) return;
    this.usageReports++;
    this.promptTokens += value.promptTokens;
    this.outputTokens += value.completionTokens;
  }

  accepted(chars: number): void {
    this.characters += chars;
  }
  removed(chars: number): void {
    this.reverted++;
    this.removedCharacters += chars;
  }

  snapshot() {
    const retained = this.characters - this.removedCharacters;
    return {
      first: this.first.snapshot(),
      final: this.final.snapshot(),
      edits: this.edits,
      requests: this.requests,
      inserted: this.inserted,
      retainedShare: this.inserted ? Math.round((retained * 1000) / this.inserted) / 10 : null,
      requestsPer100: this.edits ? Math.round((this.requests * 1000) / this.edits) / 10 : null,
      reuses: this.reuses,
      hits: this.hits,
      promptTokens: this.promptTokens,
      outputTokens: this.outputTokens,
      usageReports: this.usageReports,
      tokensPer1000:
        retained && this.usageReports ? Math.round(((this.outputTokens + this.promptTokens) * 1000) / retained) : null,
      characters: this.characters,
      reverted: this.reverted,
      retained,
    };
  }
}
export type MetricsSnapshot = ReturnType<SessionMetrics["snapshot"]>;
