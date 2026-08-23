import type { CompleteInput, ExtraFile, FimConfig } from "@ds-fim/core";
import * as vscode from "vscode";
import type { CodebaseContext } from "./codebase-context.ts";
import { buildSemanticContext } from "./semantic-context.ts";
import type { TabLru } from "./tab-lru.ts";
import { redactContextSecrets } from "./redact.ts";

const MAX_DOC_CHARS = 200_000;

const documentTextCache = new Map<string, { version: number; text: string }>();
const DOCUMENT_CACHE_MAX = 64;

export function isSensitivePath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/").toLowerCase();
  const basename = normalized.split("/").pop() ?? normalized;
  return basename === ".env" || basename.startsWith(".env.") ||
    basename === "credentials.json" || basename === "secrets.json" ||
    basename.endsWith(".pem") || basename.endsWith(".key") || basename.endsWith(".p12");
}

function getDocumentText(document: vscode.TextDocument): string {
  const key = document.uri.toString();
  const cached = documentTextCache.get(key);
  if (cached && cached.version === document.version) {
    return cached.text;
  }
  const text = document.getText();
  documentTextCache.set(key, { version: document.version, text });
  while (documentTextCache.size > DOCUMENT_CACHE_MAX) {
    const first = documentTextCache.keys().next().value;
    if (!first) break;
    documentTextCache.delete(first);
  }
  return text;
}

function relativePath(uri: vscode.Uri): string {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) {
    return uri.fsPath;
  }
  return uri.fsPath.slice(folder.uri.fsPath.length).replace(/^[/\\]/, "") || uri.fsPath;
}

function extraFromDocument(document: vscode.TextDocument, cap: number): ExtraFile | undefined {
  if (document.isUntitled || document.uri.scheme !== "file") {
    return undefined;
  }
  const text = getDocumentText(document);
  if (text.length === 0 || text.length > MAX_DOC_CHARS) {
    return undefined;
  }
  return {
    filepath: relativePath(document.uri),
    languageId: document.languageId,
    text: redactContextSecrets(text.length > cap ? text.slice(0, cap) : text),
  };
}

function pushUnique(extras: ExtraFile[], seen: Set<string>, file: ExtraFile | undefined): void {
  if (!file || seen.has(file.filepath)) {
    return;
  }
  seen.add(file.filepath);
  extras.push(file);
}

async function findReferenceUris(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Uri[]> {
  try {
    const request = vscode.commands.executeCommand<Array<vscode.Location | vscode.LocationLink> | undefined>(
      "vscode.executeReferenceProvider",
      document.uri,
      position,
    );
    const locations = await Promise.race([
      request,
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 280)),
    ]);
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
): Promise<CompleteInput> {
  const extras: ExtraFile[] = [];
  const seen = new Set<string>([relativePath(document.uri)]);

  // Codebase files first: they are usually more relevant than arbitrary open tabs.
  if (config.includeCodebase && codebase) {
    const referenceUris = await findReferenceUris(document, position);
    const related = await codebase.relatedFiles(document.uri, getDocumentText(document), config, referenceUris);
    for (const file of related) {
      pushUnique(extras, seen, file);
    }
  }

  if (config.includeOpenTabs && config.maxExtraFiles > 0) {
    for (const uri of tabs.recent(document.uri.toString())) {
      if (extras.length >= config.maxExtraFiles + config.maxCodebaseFiles) {
        break;
      }
      const doc = vscode.workspace.textDocuments.find((item) => item.uri.toString() === uri);
      if (!doc) {
        continue;
      }
      const extra = extraFromDocument(doc, config.maxExtraFileChars);
      if (!extra) {
        continue;
      }
      pushUnique(extras, seen, extra);
    }
  }

  const input: CompleteInput = {
    filepath: relativePath(document.uri),
    languageId: document.languageId,
    text: redactContextSecrets(getDocumentText(document)),
    cursorOffset: document.offsetAt(position),
    extras,
  };
  const semantic = await buildSemanticContext(document, position);
  if (semantic) {
    input.semantic = semantic;
  }
  if (selectedCompletionText) {
    input.selectedCompletionText = selectedCompletionText;
  }
  return input;
}
