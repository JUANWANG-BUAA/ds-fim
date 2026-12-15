import * as vscode from "vscode";

export type FeedbackStats = {
  shown: number;
  accepted: number;
  partialAccepted: number;
  rejected: number;
};

type Pending = {
  uri: string;
  texts: string[];
  at: number;
};

const STATE_KEY = "dsFim.feedback";

export class FeedbackTracker implements vscode.Disposable {
  private pending: Pending | undefined;
  private flushTimer: NodeJS.Timeout | undefined;
  private stats: FeedbackStats = { shown: 0, accepted: 0, partialAccepted: 0, rejected: 0 };
  private readonly disposable: vscode.Disposable;

  constructor(private readonly state: vscode.Memento) {
    const saved = this.state.get<FeedbackStats>(STATE_KEY);
    if (saved) {
      this.stats = {
        shown: saved.shown ?? 0,
        accepted: saved.accepted ?? 0,
        partialAccepted: saved.partialAccepted ?? 0,
        rejected: saved.rejected ?? 0,
      };
    }
    this.disposable = vscode.workspace.onDidChangeTextDocument((event) => this.onChange(event));
  }

  recordShown(uri: string, texts: string[]): void {
    // A new suggestion means the previous one was not accepted.
    if (this.pending) {
      this.stats.rejected += 1;
    }
    this.stats.shown += 1;
    this.pending = { uri, texts: texts.filter((text) => text.length > 0), at: Date.now() };
    this.persist();
  }

  private onChange(event: vscode.TextDocumentChangeEvent): void {
    if (!this.pending) {
      return;
    }
    if (event.document.uri.toString() !== this.pending.uri) {
      return;
    }
    let inserted = "";
    for (const change of event.contentChanges) {
      inserted += change.text;
    }
    if (!inserted || inserted.trim().length === 0) {
      return;
    }
    const insertedText = inserted.replace(/\r?\n$/, "");
    const normalized = insertedText.trimEnd();
    const matched = this.pending.texts.some(
      (text) => text.length > 0 && normalized === text.trimEnd(),
    );
    if (matched) {
      this.stats.accepted += 1;
      this.pending = undefined;
      this.persist();
      return;
    }
    const partial = this.pending.texts.some((text) => {
      const candidate = text.trimEnd();
      return /\s$/u.test(insertedText) && normalized.length >= 2 && normalized.length < candidate.length && candidate.startsWith(normalized);
    });
    if (partial) {
      this.stats.partialAccepted += 1;
      this.pending = undefined;
      this.persist();
    }
  }

  getStats(): FeedbackStats {
    return { ...this.stats };
  }

  acceptanceRate(): number {
    const total = this.stats.accepted + this.stats.partialAccepted + this.stats.rejected;
    return total === 0 ? 0 : (this.stats.accepted + this.stats.partialAccepted) / total;
  }

  dispose(): void {
    this.disposable.dispose();
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      void this.state.update(STATE_KEY, this.stats);
    }
  }

  private persist(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.state.update(STATE_KEY, { ...this.stats });
    }, 1000);
  }
}
