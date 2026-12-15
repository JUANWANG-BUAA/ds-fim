import type { FimConfig } from "@ds-fim/core";
import type * as vscode from "vscode";
import type { Behavior } from "./settings.ts";

type Tail = {
  document: vscode.TextDocument;
  version: number;
  offset: number;
  expires: number;
  texts: string[];
  advanced: boolean;
  config: FimConfig;
};

export class Continuation {
  private tail: Tail | undefined;

  clear(): void {
    this.tail = undefined;
  }

  remember(document: vscode.TextDocument, offset: number, texts: string[], config: FimConfig): void {
    this.tail =
      config.cacheTtlMs > 0
        ? {
            document,
            version: document.version,
            offset,
            expires: Date.now() + config.cacheTtlMs,
            texts: texts.map((text) => text.replaceAll("\r\n", "\n")),
            advanced: false,
            config,
          }
        : undefined;
  }

  advance(event: vscode.TextDocumentChangeEvent): void {
    const tail = this.tail;
    if (!tail) return;
    const change = event.contentChanges[0];
    if (
      event.reason ||
      event.document !== tail.document ||
      event.document.version !== tail.version + 1 ||
      Date.now() >= tail.expires ||
      event.contentChanges.length !== 1 ||
      !change ||
      change.rangeLength !== 0 ||
      change.rangeOffset !== tail.offset ||
      !change.text ||
      change.text.length > 16384
    ) {
      return this.clear();
    }
    const prefix = change.text.replaceAll("\r\n", "\n");
    if (tail.texts.includes(prefix)) return this.clear();
    tail.texts = tail.texts.filter((text) => text.startsWith(prefix)).map((text) => text.slice(prefix.length));
    if (!tail.texts.length) return this.clear();
    tail.offset += change.text.length;
    tail.version = event.document.version;
    tail.advanced = true;
  }

  get(document: vscode.TextDocument, offset: number, config: FimConfig): string[] | undefined {
    const tail = this.tail;
    if (
      tail &&
      tail.advanced &&
      tail.document === document &&
      tail.offset === offset &&
      tail.config === config &&
      tail.version === document.version &&
      Date.now() < tail.expires
    )
      return tail.texts;
    this.clear();
    return undefined;
  }
}

export class TypingCadence {
  private last = 0;
  private interval = 0;
  reset(): void {
    this.last = this.interval = 0;
  }
  observe(event: vscode.TextDocumentChangeEvent, now = Date.now()): void {
    const change = event.contentChanges[0];
    if (
      event.reason ||
      event.contentChanges.length !== 1 ||
      !change ||
      change.rangeLength !== 0 ||
      change.text.length !== 1 ||
      change.text === "\n"
    )
      return this.reset();
    const elapsed = now - this.last;
    this.interval =
      !this.last || elapsed > 900 || elapsed < 1 ? 0 : this.interval ? this.interval * 0.7 + elapsed * 0.3 : elapsed;
    this.last = now;
  }
  delay(base: number, preference = 0, now = Date.now()): number {
    const interval = now - this.last > 900 ? 0 : this.interval;
    const scale = interval ? Math.max(0.6, Math.min(2, 2 - interval / 120)) : 1;
    return Math.min(2000, Math.round(base * scale * (1 - preference * 0.15)));
  }
}

// Automatic calls use a bounded view of the already collected cursor context.
export function planLength(
  config: FimConfig,
  mode: Behavior["completionLength"],
  automatic: boolean,
  input: { text: string; cursorOffset: number },
  preference = 0,
): FimConfig {
  if (mode === "multi" || (mode === "auto" && !automatic)) return config;
  if (mode === "auto") {
    const left = input.text
      .slice(Math.max(0, input.cursorOffset - 256), input.cursorOffset)
      .split("\n")
      .pop()!
      .trim();
    const right = input.text
      .slice(input.cursorOffset, input.cursorOffset + 128)
      .split("\n")[0]!
      .trim();
    const block = !left || /(?:[{:\[]|=>)$/.test(left);
    const inline = !!right || /(?:[.=,(]|(?:^|\s)(?:return|throw|yield))$/.test(left);
    if (block && (!right || /^[}\])];?$/.test(right))) return config;
    if (!inline && preference >= 0) return config;
  }
  const stop = config.stop.includes("\n") || config.stop.length >= 16 ? config.stop : ["\n", ...config.stop];
  return { ...config, maxOutputTokens: Math.min(64, config.maxOutputTokens), maxCompletionLines: 1, stop };
}
