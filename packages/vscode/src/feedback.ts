import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import { SessionMetrics } from "./session-metrics.ts";

export const CONFIRM_COMPLETION = "_dsFim.confirmCompletion";
export type FeedbackStats = {
  offered: number;
  accepted: number;
  partialEstimated: number;
  diverged: number;
};
const emptyStats = (): FeedbackStats => ({ offered: 0, accepted: 0, partialEstimated: 0, diverged: 0 });
const PROFILE_KEY = "dsFim.languageFeedback.v2";
const lifetime = 30000;
type Profile = { total: number; positive: number };
type Offer = {
  at: number;
  language: string | undefined;
  partial: boolean;
  closed: boolean;
  uri: string;
  offset: number;
  inserted?: { start: number; rawLength: number; chars: number };
};
type Pending = { offer: Offer; texts: string[] };
type Ticket = { offer: Offer; chars: number; rawLength: number; start: number };
type Recent = { uri: string; start: number; length: number; chars: number; at: number; language: string | undefined };

export class FeedbackTracker implements vscode.Disposable {
  metrics = new SessionMetrics();
  private stats = emptyStats();
  private pending: Pending | undefined;
  private recent: Recent | undefined;
  private readonly tickets = new Map<string, Ticket>();
  private readonly profiles = new Map<string, Profile>();
  private readonly disposable: vscode.Disposable;
  private refreshTimer: NodeJS.Timeout | undefined;
  private flushTimer: NodeJS.Timeout | undefined;
  private settleTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly workspace: vscode.Memento,
    private readonly notify: () => void,
  ) {
    for (const [language, profile] of workspace.get<[string, Profile][]>(PROFILE_KEY) ?? []) {
      this.profiles.set(language, profile);
    }
    this.disposable = vscode.workspace.onDidChangeTextDocument((event) => this.onChange(event));
  }

  refreshSoon(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.notify();
    }, 750);
  }

  preference(language: string): number {
    const profile = this.profiles.get(language);
    if (!profile || profile.total < 12) return 0;
    const rate = profile.positive / profile.total;
    return rate < 0.25 ? -1 : rate >= 0.6 ? 1 : 0;
  }

  forgetPending(): void {
    this.pending = undefined;
    this.tickets.clear();
    this.metrics.clearEdit();
  }

  resetSession(): void {
    this.forgetPending();
    this.settle(false);
    this.stats = emptyStats();
    this.metrics = new SessionMetrics();
    this.notify();
  }

  async resetProfiles(): Promise<void> {
    this.forgetPending();
    if (this.recent) this.recent.language = undefined;
    this.profiles.clear();
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    await this.workspace.update(PROFILE_KEY, undefined);
    await this.workspace.update("dsFim.languageFeedback", undefined);
  }

  // A returned item is an offer. Only VS Code's post-insertion command confirms acceptance.
  offer(
    uri: string,
    offset: number,
    texts: string[],
    language: string | undefined,
    refresh = false,
    prefix = "",
  ): vscode.Command[] {
    const previous = this.pending;
    const now = Date.now();
    const normalized = texts.map((text) => text.replaceAll("\r\n", "\n"));
    const same =
      previous &&
      previous.offer.uri === uri &&
      previous.offer.offset === offset &&
      now - previous.offer.at < lifetime &&
      (refresh ||
        (normalized.length === previous.texts.length && normalized.every((text, i) => previous.texts[i] === text)));
    const offer: Offer = same ? previous.offer : { uri, offset, at: now, language, partial: false, closed: false };
    if (!same) this.stats.offered++;
    this.pending = { offer, texts: normalized };
    this.refreshSoon();
    return texts.map((text) => {
      const id = randomUUID();
      this.tickets.set(id, {
        offer,
        chars: text.slice(prefix.length).replaceAll("\r\n", "\n").length,
        rawLength: text.length,
        start: offset,
      });
      if (this.tickets.size > 32) this.tickets.delete(this.tickets.keys().next().value!);
      return { command: CONFIRM_COMPLETION, title: "", arguments: [id] };
    });
  }

  confirm(id: unknown): void {
    const ticket = typeof id === "string" ? this.tickets.get(id) : undefined;
    if (!ticket || ticket.offer.closed || Date.now() - ticket.offer.at >= lifetime) return;
    const { offer } = ticket;
    offer.closed = true;
    if (this.pending?.offer === offer) this.pending = undefined;
    if (offer.partial) this.stats.partialEstimated--;
    this.stats.accepted++;
    const chars = Math.min(ticket.chars, offer.inserted?.chars ?? ticket.chars);
    this.metrics.accepted(chars);
    this.settle(false);
    this.recent = {
      uri: offer.uri,
      at: Date.now(),
      start: offer.inserted?.start ?? ticket.start,
      length: offer.inserted?.rawLength ?? ticket.rawLength,
      chars,
      language: offer.language,
    };
    this.settleTimer = setTimeout(() => this.settle(false), 5000);
    this.notify();
  }

  private settle(removed: boolean): void {
    const recent = this.recent;
    if (!recent) return;
    clearTimeout(this.settleTimer);
    this.recent = undefined;
    if (removed) this.metrics.removed(recent.chars);
    this.learn(recent.language, !removed);
    if (removed) this.notify();
  }

  private onChange(event: vscode.TextDocumentChangeEvent): void {
    if ((!this.recent && !this.pending) || !event.contentChanges.length) return;
    const uri = event.document.uri.toString();
    const change = event.contentChanges[0]!;
    if (this.recent?.uri === uri) {
      const recent = this.recent;
      const removed =
        event.contentChanges.length === 1 &&
        Date.now() - recent.at <= 5000 &&
        change.rangeOffset === recent.start &&
        change.rangeLength === recent.length &&
        (!change.text || event.reason === vscode.TextDocumentChangeReason.Undo);
      this.settle(removed);
    }
    const pending = this.pending;
    if (!pending || uri !== pending.offer.uri) return;
    const { offer } = pending;
    if (
      event.reason ||
      event.contentChanges.length !== 1 ||
      change.text.length > 16384 ||
      change.rangeOffset !== offer.offset ||
      Date.now() - offer.at >= lifetime
    ) {
      this.pending = undefined;
      return;
    }
    const inserted = change.text.replaceAll("\r\n", "\n");
    if (pending.texts.includes(inserted)) {
      offer.inserted = { start: change.rangeOffset, rawLength: change.text.length, chars: inserted.length };
      this.pending = undefined;
      return;
    }
    const remaining = inserted && pending.texts.filter((text) => text.startsWith(inserted));
    if (!remaining || !remaining.length || change.rangeLength) {
      // A different character at the same position is stronger evidence than a new provider call.
      if (!offer.partial && !change.rangeLength && inserted.length === 1 && /\S/u.test(inserted)) {
        offer.closed = true;
        this.stats.diverged++;
        this.learn(offer.language, false);
      }
      this.pending = undefined;
      return;
    }
    if (!offer.partial && /\s$/u.test(inserted) && inserted.trim().length >= 2) {
      offer.partial = true;
      this.stats.partialEstimated++;
      this.notify();
    }
    pending.texts = remaining.map((text) => text.slice(inserted.length));
    offer.offset += change.text.length;
  }

  private learn(language: string | undefined, positive: boolean): void {
    if (!language) return;
    const profile = this.profiles.get(language) ?? { total: 0, positive: 0 };
    if (profile.total >= 64) {
      profile.total /= 2;
      profile.positive /= 2;
    }
    profile.total++;
    if (positive) profile.positive++;
    this.profiles.delete(language);
    this.profiles.set(language, profile);
    if (this.profiles.size > 24) this.profiles.delete(this.profiles.keys().next().value!);
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 1000);
  }

  getStats(): FeedbackStats {
    return { ...this.stats };
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    this.disposable.dispose();
    this.settle(false);
    if (this.flushTimer) this.flush();
  }

  private flush(): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    void this.workspace.update(
      PROFILE_KEY,
      Array.from(this.profiles, ([id, profile]) => [id, { ...profile }]),
    );
  }
}
