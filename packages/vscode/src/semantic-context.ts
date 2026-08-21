import * as vscode from "vscode";

function lineComment(languageId: string): string {
  const hash = new Set(["python", "ruby", "shellscript", "bash", "zsh", "yaml", "toml", "r", "perl", "makefile", "dotenv"]);
  const dash = new Set(["lua", "sql", "haskell", "elm", "ada"]);
  if (hash.has(languageId)) return "#";
  if (dash.has(languageId)) return "--";
  return "//";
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
      }
    }
  }
  return [...out].slice(0, 12);
}

async function findEnclosingSymbol(
  document: vscode.TextDocument,
  offset: number,
): Promise<string | undefined> {
  try {
    const symbols = (await vscode.commands.executeCommand<vscode.DocumentSymbol[] | undefined>(
      "vscode.executeDocumentSymbolProvider",
      document.uri,
    )) ?? [];
    const stack = [...symbols];
    while (stack.length > 0) {
      const symbol = stack.pop()!;
      if (symbol.range.start.isBeforeOrEqual(document.positionAt(offset)) &&
          symbol.range.end.isAfterOrEqual(document.positionAt(offset))) {
        return `${symbol.kind === vscode.SymbolKind.Method || symbol.kind === vscode.SymbolKind.Function ? "function" : "scope"} ${symbol.name}`;
      }
      stack.push(...(symbol.children ?? []));
    }
  } catch {
    // LSP may not be available; ignore.
  }
  return undefined;
}

export async function buildSemanticContext(
  document: vscode.TextDocument,
  position: vscode.Position,
): Promise<string | undefined> {
  const comment = lineComment(document.languageId);
  const offset = document.offsetAt(position);
  const imports = extractImports(document.getText());
  const scope = await findEnclosingSymbol(document, offset);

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
  return lines.join("\n");
}
