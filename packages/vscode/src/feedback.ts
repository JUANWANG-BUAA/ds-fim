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
  offset: number | undefined;
  language: string | undefined;
  typed: boolean;
};

const PROFILE_KEY = "dsFim.languageFeedback";
type Profile = { total: number; positive: number };
const STATE_KEY = "dsFim.feedback";

export class FeedbackTracker implements vscode.Disposable {
  private pending: Pending | undefined;
  private flushTimer: NodeJS.Timeout | undefined;
  private stats: FeedbackStats = { shown: 0, accepted: 0, partialAccepted: 0, rejected: 0 };
  private readonly disposable: vscode.Disposable;

  private readonly profiles = new Map<string, Profile>();
  private dirty = false;

  constructor(
    private readonly state: vscode.Memento,
    private readonly workspace?: vscode.Memento,
  ) {
    for (const [language, profile] of workspace?.get<[string, Profile][]>(PROFILE_KEY) ?? []) {
      this.profiles.set(language, profile);
    }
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

  preference(language: string): number {
    const profile = this.profiles.get(language);
    if (!profile || profile.total < 12) return 0;
    const rate = profile.positive / profile.total;
    return rate < 0.25 ? -1 : rate >= 0.6 ? 1 : 0;
  }

  forgetPending(): void {
    this.pending = undefined;
  }

  async resetProfiles(): Promise<void> {
    this.forgetPending();
    this.profiles.clear();
    this.dirty = false;
    await this.workspace?.update(PROFILE_KEY, undefined);
  }

  recordShown(uri: string, texts: string[], offset?: number, language?: string): void {
    const previous = this.pending;
    const normalized = texts.filter(Boolean).map((text) => text.replaceAll("\r\n", "\n"));
    if (
      previous &&
      Date.now() - previous.at < 30000 &&
      previous.uri === uri &&
      previous.offset === offset &&
      previous.texts.length === normalized.length &&
      normalized.every((text, i) => text === previous.texts[i])
    )
      return;
    if (previous) this.finish("rejected");
    this.stats.shown += 1;
    this.pending = { uri, texts: normalized, at: Date.now(), offset, language, typed: false };
    this.persist();
  }

  private finish(outcome: "accepted" | "partialAccepted" | "rejected"): void {
    const pending = this.pending!;
    this.pending = undefined;
    this.stats[outcome]++;
    const language = pending.language;
    if (language && this.workspace && Date.now() - pending.at < 30000) {
      const profile = this.profiles.get(language) ?? { total: 0, positive: 0 };
      if (profile.total >= 64) {
        profile.total /= 2;
        profile.positive /= 2;
      }
      profile.total++;
      if (outcome !== "rejected") profile.positive++;
      this.profiles.delete(language);
      this.profiles.set(language, profile);
      if (this.profiles.size > 24) this.profiles.delete(this.profiles.keys().next().value!);
      this.dirty = true;
    }
    this.persist();
  }

  private onChange(event: vscode.TextDocumentChangeEvent): void {
    const pending = this.pending;
    if (!pending || event.document.uri.toString() !== pending.uri || !event.contentChanges.length) return;
    const change = event.contentChanges[0]!;
    if (
      event.reason ||
      event.contentChanges.length !== 1 ||
      change.text.length > 16384 ||
      (pending.offset !== undefined && change.rangeOffset !== pending.offset) ||
      Date.now() - pending.at >= 30000
    ) {
      return this.forgetPending();
    }
    const inserted = change.text.replaceAll("\r\n", "\n");
    if (!inserted) return this.finish("rejected");
    const normalized = inserted.trimEnd();
    if (normalized && pending.texts.some((text) => text.trimEnd() === normalized)) {
      // Typing the whole suggestion one character at a time is ambiguous.
      if (pending.typed && inserted.length === 1) return this.forgetPending();
      return this.finish("accepted");
    }
    const remaining = pending.texts.filter((text) => text.startsWith(inserted));
    if (!remaining.length) return this.finish("rejected");
    if (/\s$/u.test(inserted) && normalized.length >= 2) return this.finish("partialAccepted");
    pending.typed = true;
    pending.texts = remaining.map((text) => text.slice(inserted.length));
    if (pending.offset !== undefined) pending.offset += change.text.length;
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
      this.flush();
    }
  }

  private flush(): void {
    void this.state.update(STATE_KEY, { ...this.stats });
    if (this.dirty) {
      this.dirty = false;
      void this.workspace?.update(
        PROFILE_KEY,
        Array.from(this.profiles, ([id, profile]) => [id, { ...profile }]),
      );
    }
  }

  private persist(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flush();
    }, 1000);
  }
}
