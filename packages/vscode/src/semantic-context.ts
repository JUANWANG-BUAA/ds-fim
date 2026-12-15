import * as vscode from "vscode";

import { lineCommentPrefix } from "@ds-fim/core";
import { redactContextSecrets } from "./redact.ts";

// VS Code commands do not expose cancellation. Limit wait time and do not pile up calls.
export async function bounded<T>(work: PromiseLike<T>, ms: number, signal?: AbortSignal): Promise<T | undefined> {
  if (signal?.aborted) return undefined;
  return new Promise((resolve) => {
    const finish = (value?: T): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve(value);
    };
    const abort = () => finish();
    const timer = setTimeout(abort, ms);
    signal?.addEventListener("abort", abort, { once: true });
    work.then(finish, abort);
  });
}

function extractImports(text: string): string[] {
  const out = new Set<string>();
  const patterns = [
    /from\s+["']([^"']+)["']/g,
    /import\s+["']([^"']+)["']/g,
    /require\s*\(\s*["']([^"']+)["']\s*\)/g,
    /use\s+[^;]+/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1] ?? match[0];
      if (value && value.length < 200) {
        out.add(value.trim());
        if (out.size === 12) return [...out];
      }
    }
  }
  return [...out].slice(0, 12);
}

type Scope = { at: number; version: number; line: number; name?: string; pending: boolean };
const scopes = new WeakMap<vscode.TextDocument, Scope>();

async function findEnclosingSymbol(
  document: vscode.TextDocument,
  position: vscode.Position,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const previous = scopes.get(document);
  const now = Date.now();
  if (previous && now - previous.at < (previous.pending ? 3000 : 400)) {
    return previous.line === position.line && previous.version === document.version ? previous.name : undefined;
  }
  const entry: Scope = { at: now, version: document.version, line: position.line, pending: true };
  scopes.set(document, entry);
  const work = async () => {
    try {
      const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
        "vscode.executeDocumentSymbolProvider",
        document.uri,
      );
      if (signal?.aborted || document.version !== entry.version) return;
      let level = symbols;
      while (level?.length) {
        const symbol = level.find((item) => item.range?.contains(position));
        if (!symbol) break;
        const isFunction = symbol.kind === vscode.SymbolKind.Method || symbol.kind === vscode.SymbolKind.Function;
        entry.name = (isFunction ? "function " : "scope ") + symbol.name.slice(0, 160);
        level = symbol.children;
      }
      return entry.name;
    } finally {
      entry.pending = false;
    }
  };
  return bounded(work(), 40, signal);
}

export async function buildSemanticContext(
  document: vscode.TextDocument,
  position: vscode.Position,
  text: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const comment = lineCommentPrefix(document.languageId);
  const imports = extractImports(text.slice(0, 12_000));
  const scope = await findEnclosingSymbol(document, position, signal);

  const lines: string[] = [];
  if (imports.length > 0) {
    lines.push(`${comment} imports: ${imports.join(", ")}`);
  }
  if (scope) {
    lines.push(`${comment} ${scope}`);
  }
  if (lines.length === 0) {
    return undefined;
  }
  return redactContextSecrets(lines.join("\n"));
}
