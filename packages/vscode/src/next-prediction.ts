import * as vscode from "vscode";
import { readBehavior, readFimConfig, isEnabled } from "./settings.ts";
import { pauseReason } from "./statusBar.ts";
import type { TabLru } from "./tab-lru.ts";
import { redactSecrets } from "./redact.ts";

type Anchor = {
  doc: vscode.TextDocument;
  version: number;
  start: number;
  name: string;
  receiver: string;
};
type Rename = Anchor & { original: string; time: number };
const identifier = /^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u;
const lifetime = 30000;

function allowed(doc: vscode.TextDocument): boolean {
  return !doc.isClosed && doc.uri.scheme === "file" && readBehavior().predictEdits && isEnabled() && !pauseReason(doc);
}

function slice(doc: vscode.TextDocument, start: number, end: number): string {
  return doc.getText(new vscode.Range(doc.positionAt(start), doc.positionAt(end)));
}

function receiver(before: string): string {
  return /[\w$]+(?:\.|->|::)$/.exec(before.slice(-64))?.[0] ?? "";
}

// Keep the pre-edit token only. Search on demand, never on every keystroke.
export class NextPrediction {
  private anchor: Anchor | undefined;
  private rename: Rename | undefined;

  constructor(private readonly tabs: TabLru) {}

  reset(): void {
    this.anchor = this.rename = undefined;
  }

  capture(editor: vscode.TextEditor | undefined): void {
    this.anchor = undefined;
    if (!editor || editor.selections.length !== 1 || !allowed(editor.document)) return;
    const doc = editor.document;
    const cursor = doc.offsetAt(editor.selection.active);
    const from = doc.offsetAt(doc.positionAt(Math.max(0, cursor - 128)));
    const text = slice(doc, from, cursor + 128);
    const index = cursor - from;
    const left = /[\p{ID_Continue}$]+$/u.exec(text.slice(0, index))?.[0] ?? "";
    const right = /^[\p{ID_Continue}$]+/u.exec(text.slice(index))?.[0] ?? "";
    const name = left + right;
    if (name.length < 2 || name.length > 96 || !identifier.test(name)) return;
    this.anchor = {
      doc,
      version: doc.version,
      start: cursor - left.length,
      name,
      receiver: receiver(text.slice(0, index - left.length)),
    };
  }

  observe(event: vscode.TextDocumentChangeEvent): void {
    const { document: doc, contentChanges } = event;
    const change = contentChanges[0];
    const previous = this.rename;
    const anchor = this.anchor;
    this.reset();
    if ((!previous && !anchor) || !change || event.reason || contentChanges.length !== 1 || change.text.length > 96)
      return;
    const now = Date.now();
    const covers = (token: Anchor) =>
      token.doc === doc &&
      token.version + 1 === doc.version &&
      change.rangeOffset >= token.start &&
      change.rangeOffset + change.rangeLength <= token.start + token.name.length;
    const active = previous && now - previous.time < lifetime && covers(previous) ? previous : undefined;
    // An uninterrupted sequence of inserts can simply be a new word.
    if (!active && !change.rangeLength) return;
    const token = active ?? anchor;
    if (!token || !covers(token)) return;
    const index = change.rangeOffset - token.start;
    const name = token.name.slice(0, index) + change.text + token.name.slice(index + change.rangeLength);
    const original = active?.original ?? token.name;
    if (name === original || name.length > 96 || (name && !identifier.test(name))) return;
    this.rename = { ...token, name, original, version: doc.version, time: now };
  }

  private targets(rename: Rename): vscode.TextDocument[] {
    const { doc } = rename;
    const docs = [doc];
    const config = readFimConfig();
    if (!config.includeOpenTabs || !config.maxExtraFiles) return docs;
    const root = vscode.workspace.getWorkspaceFolder(doc.uri);
    if (!root) return docs;
    const open = new Map(vscode.workspace.textDocuments.map((d) => [d.uri.toString(), d]));
    for (const uri of this.tabs.recent(doc.uri.toString())) {
      const other = open.get(uri);
      if (
        other &&
        other.languageId === doc.languageId &&
        allowed(other) &&
        vscode.workspace.getWorkspaceFolder(other.uri)?.uri.fsPath === root.uri.fsPath
      )
        docs.push(other);
      if (docs.length >= 1 + Math.min(3, config.maxExtraFiles)) break;
    }
    return docs;
  }

  private candidates(rename: Rename) {
    const items: (vscode.QuickPickItem & {
      doc: vscode.TextDocument;
      version: number;
      range: vscode.Range;
      score: number;
    })[] = [];
    for (const doc of this.targets(rename)) {
      const current = doc === rename.doc;
      const from = current ? doc.offsetAt(doc.positionAt(Math.max(0, rename.start - 24000))) : 0;
      const budget = current ? 48000 : 16000;
      const text = slice(doc, from, from + budget + 1);
      let hits = 0;
      for (const match of text.matchAll(/[\p{ID_Continue}$]+/gu)) {
        if (match[0] !== rename.original) continue;
        const index = match.index!;
        const offset = from + index;
        const end = index + rename.original.length;
        if ((from && !index) || end > budget) continue;
        const range = new vscode.Range(doc.positionAt(offset), doc.positionAt(from + end));
        const before = text.slice(Math.max(0, index - 64), index);
        const after = text.slice(end, end + 64);
        const sameReceiver = receiver(before) === rename.receiver;
        const detail =
          before.split(/\r?\n/).pop() + "【" + rename.original + " → " + rename.name + "】" + after.split(/\r?\n/)[0];
        items.push({
          label:
            vscode.workspace.asRelativePath(doc.uri) +
            " (" +
            (range.start.line + 1) +
            ", " +
            (range.start.character + 1) +
            ")",
          detail: redactSecrets(detail.trim()),
          doc,
          range,
          version: doc.version,
          score:
            (sameReceiver ? 0 : 100000) +
            (current ? Math.abs(offset - rename.start) + (offset < rename.start ? 500 : 0) : 50000 + index),
        });
        if (++hits >= 256) break;
      }
    }
    return items.sort((a, b) => a.score - b.score).slice(0, 12);
  }

  async suggest(): Promise<void> {
    const rename = this.rename;
    if (
      !rename ||
      !rename.name ||
      Date.now() - rename.time >= lifetime ||
      rename.doc !== vscode.window.activeTextEditor?.document ||
      !allowed(rename.doc) ||
      rename.doc.version !== rename.version
    )
      return this.quickFix();
    const choices = this.candidates(rename);
    if (!choices.length) return this.quickFix();
    const picked = await vscode.window.showQuickPick(choices, {
      title: vscode.l10n.t("Replace one occurrence of {0} with {1}", rename.original, rename.name),
      placeHolder: vscode.l10n.t("Check the context. Enter applies one edit, Esc cancels."),
      matchOnDetail: true,
    });
    if (!picked) return;
    const { doc, version, range } = picked;
    const valid = () =>
      Date.now() - rename.time < lifetime &&
      allowed(rename.doc) &&
      allowed(doc) &&
      rename.doc.version === rename.version &&
      doc.version === version &&
      doc.getText(range) === rename.original &&
      this.targets(rename).includes(doc);
    if (this.rename === rename && valid()) {
      const editor = await vscode.window.showTextDocument(doc, { selection: range });
      if (editor.document === doc && valid() && (await editor.edit((edit) => edit.replace(range, rename.name)))) return;
    }
    void vscode.window.showWarningMessage(vscode.l10n.t("Edit skipped. Check the document and try again."));
  }

  private async quickFix(): Promise<void> {
    await vscode.commands.executeCommand("editor.action.quickFix");
  }
}
