import { shouldSkip, type CompleteInput, type ExtraFile, type FimConfig } from "@ds-fim/core";
import * as vscode from "vscode";
import type { CodebaseContext } from "./codebase-context.ts";
import { bounded, buildSemanticContext } from "./semantic-context.ts";
import type { TabLru } from "./tab-lru.ts";
import { isSensitivePath, redactContextSecrets } from "./redact.ts";

export { isSensitivePath };

function slice(document: vscode.TextDocument, start: number, end: number): string {
  if (end <= start) return "";
  return document.getText(new vscode.Range(document.positionAt(start), document.positionAt(end)));
}

// Read only the regions the engine may use. Leave the exact final cut to windowPrefix,
// which also accounts for semantic context, extra files and the omission marker.
function readWindow(document: vscode.TextDocument, offset: number, config: FimConfig) {
  const end = offset + config.maxSuffixChars;
  if (offset <= config.maxInputChars) return { text: slice(document, 0, end), cursorOffset: offset };
  const header = Math.min(config.headerChars, config.maxInputChars - 256);
  const head = slice(document, 0, header);
  const start = offset - (config.maxInputChars - header);
  const actualStart = document.offsetAt(document.positionAt(start));
  const tail = slice(document, actualStart, end);
  return { text: head + "\n" + tail, cursorOffset: head.length + 1 + offset - actualStart };
}

function relativePath(uri: vscode.Uri): string {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) {
    return uri.fsPath.split(/[\\/]/).pop() || "untitled";
  }
  return uri.fsPath.slice(folder.uri.fsPath.length).replace(/^[/\\]/, "") || uri.fsPath;
}

function extraFromDocument(document: vscode.TextDocument, cap: number): ExtraFile | undefined {
  if (
    document.isUntitled ||
    document.uri.scheme !== "file" ||
    document.languageId === "dotenv" ||
    isSensitivePath(document.uri.fsPath) ||
    cap <= 0
  )
    return undefined;
  const text = slice(document, 0, cap);
  if (!text) return undefined;
  return {
    filepath: relativePath(document.uri),
    languageId: document.languageId,
    text: redactContextSecrets(text),
  };
}

function pushUnique(extras: ExtraFile[], seen: Set<string>, file: ExtraFile | undefined): void {
  if (!file || seen.has(file.filepath)) {
    return;
  }
  seen.add(file.filepath);
  extras.push(file);
}

const lastReferenceRequest = new WeakMap<vscode.TextDocument, number>();

async function findReferenceUris(
  document: vscode.TextDocument,
  position: vscode.Position,
  signal?: AbortSignal,
): Promise<vscode.Uri[]> {
  const now = Date.now();
  if (now - (lastReferenceRequest.get(document) ?? 0) < 500) return [];
  lastReferenceRequest.set(document, now);
  try {
    const request = vscode.commands.executeCommand<Array<vscode.Location | vscode.LocationLink> | undefined>(
      "vscode.executeReferenceProvider",
      document.uri,
      position,
    );
    const locations = await bounded(request, 80, signal);
    const uris = new Map<string, vscode.Uri>();
    for (const location of locations ?? []) {
      const uri = "uri" in location ? location.uri : location.targetUri;
      if (uri.toString() !== document.uri.toString()) {
        uris.set(uri.toString(), uri);
      }
      if (uris.size >= 8) break;
    }
    return [...uris.values()];
  } catch {
    return [];
  }
}

export async function collectInput(
  document: vscode.TextDocument,
  position: vscode.Position,
  config: FimConfig,
  tabs: TabLru,
  selectedCompletionText: string | undefined,
  codebase?: CodebaseContext,
  signal?: AbortSignal,
): Promise<CompleteInput> {
  const version = document.version;
  const window = readWindow(document, document.offsetAt(position), config);
  const input: CompleteInput = {
    filepath: relativePath(document.uri),
    languageId: document.languageId,
    extras: [],
    text: redactContextSecrets(window.text),
    cursorOffset: window.cursorOffset,
  };
  if (selectedCompletionText) input.selectedCompletionText = redactContextSecrets(selectedCompletionText);
  if (signal?.aborted || config.contextMode === "fast" || shouldSkip(input, config)) return input;

  const seen = new Set([input.filepath]);
  const semantic = buildSemanticContext(document, position, input.text, signal);
  if (config.includeCodebase && config.maxCodebaseFiles > 0 && codebase) {
    const refs = await findReferenceUris(document, position, signal);
    if (signal?.aborted || document.version !== version) return input;
    const related =
      (await bounded(
        codebase.relatedFiles(document.uri, input.text.slice(0, input.cursorOffset), config, refs, signal),
        100,
        signal,
      )) ?? [];
    for (const file of related) pushUnique(input.extras, seen, file);
  }

  if (signal?.aborted || document.version !== version) return input;
  if (config.includeOpenTabs && config.maxExtraFiles > 0) {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath;
    const docs = new Map(vscode.workspace.textDocuments.map((doc) => [doc.uri.toString(), doc]));
    let count = 0;
    for (const uri of tabs.recent(document.uri.toString())) {
      if (count >= config.maxExtraFiles) break;
      const doc = docs.get(uri);
      if (
        !doc ||
        !folder ||
        vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath !== folder ||
        seen.has(relativePath(doc.uri))
      )
        continue;
      const extra = extraFromDocument(doc, config.maxExtraFileChars);
      if (extra) {
        pushUnique(input.extras, seen, extra);
        count++;
      }
    }
  }
  const scope = await semantic;
  if (scope) input.semantic = scope;
  return input;
}
