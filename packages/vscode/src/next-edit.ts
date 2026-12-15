import * as path from "node:path";
import * as vscode from "vscode";
import { isEnabled } from "./settings.ts";
import { isSensitivePath } from "./redact.ts";

type Definition = vscode.Location | vscode.LocationLink;

/**
 * Lightweight Next Edit Suggestions implemented as native VS Code quick fixes.
 * It only proposes deterministic import edits backed by a definition in the
 * workspace, so it never invents a module path or mutates a file silently.
 */
export class NextEditCodeActionProvider implements vscode.CodeActionProvider {
  static readonly metadata: vscode.CodeActionProviderMetadata = {
    providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.Source],
  };

  async provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range,
    context: vscode.CodeActionContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.CodeAction[]> {
    if (!isEnabled() || !vscode.workspace.isTrusted || isSensitivePath(document.fileName)) return [];
    const actions: vscode.CodeAction[] = [];
    const seen = new Set<string>();
    let source: string | undefined;
    for (const diagnostic of context.diagnostics) {
      if (token.isCancellationRequested || (context.only && !context.only.contains(vscode.CodeActionKind.QuickFix))) break;
      const symbol = missingSymbol(diagnostic.message);
      if (!symbol || seen.has(symbol)) continue;
      seen.add(symbol);
      const target = await findDefinition(document, diagnostic.range.start, symbol);
      if (!target || target.toString() === document.uri.toString()) continue;
      const statement = importStatement(document, symbol, target);
      if (!statement || alreadyImported(source ??= document.getText(), symbol, statement)) continue;

      const action = new vscode.CodeAction(
        `DeepSeek FIM: import ${symbol}`,
        vscode.CodeActionKind.QuickFix,
      );
      const edit = new vscode.WorkspaceEdit();
      edit.insert(document.uri, new vscode.Position(0, 0), statement);
      action.edit = edit;
      action.diagnostics = [diagnostic];
      action.isPreferred = true;
      actions.push(action);
    }
    if (!token.isCancellationRequested && context.only?.contains(vscode.CodeActionKind.Source)) {
      const testAction = await buildTestAction(document);
      if (testAction) actions.push(testAction);
    }
    return actions;
  }
}

async function buildTestAction(document: vscode.TextDocument): Promise<vscode.CodeAction | undefined> {
  const target = await adjacentTestUri(document);
  if (!target) return undefined;
  const scaffold = await testScaffold(document, target);
  if (!scaffold) return undefined;

  const action = new vscode.CodeAction(
    `DeepSeek FIM: create ${path.basename(target.fsPath)}`,
    vscode.CodeActionKind.Source,
  );
  const edit = new vscode.WorkspaceEdit();
  edit.createFile(target, { ignoreIfExists: true, overwrite: false });
  edit.insert(target, new vscode.Position(0, 0), scaffold);
  action.edit = edit;
  action.isPreferred = true;
  return action;
}

async function adjacentTestUri(document: vscode.TextDocument): Promise<vscode.Uri | undefined> {
  if (document.uri.scheme !== "file" || isTestFile(document.fileName)) return undefined;
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder) return undefined;
  const relative = path.relative(folder.uri.fsPath, document.uri.fsPath);
  const extension = path.extname(relative);
  const basename = path.basename(relative, extension);
  let testName: string;
  if (document.languageId === "python") {
    testName = `test_${basename}.py`;
  } else if (["typescript", "typescriptreact", "javascript", "javascriptreact"].includes(document.languageId)) {
    testName = `${basename}.test${extension || ".ts"}`;
  } else {
    return undefined;
  }
  const target = vscode.Uri.file(path.join(folder.uri.fsPath, path.dirname(relative), testName));
  try {
    await vscode.workspace.fs.stat(target);
    return undefined;
  } catch {
    return target;
  }
}

function isTestFile(fileName: string): boolean {
  return /(?:\.test|\.spec)\.[^.]+$/u.test(fileName) || /(?:^|[/\\])test_[^/\\]+\.py$/u.test(fileName);
}

async function testScaffold(document: vscode.TextDocument, target: vscode.Uri): Promise<string | undefined> {
  if (document.languageId === "python") {
    const base = path.basename(document.fileName, path.extname(document.fileName));
    return `def test_${base}():\n    assert True\n`;
  }
  const sourceBase = path.basename(document.fileName, path.extname(document.fileName));
  const specifier = `./${sourceBase}`;
  const packageJson = await readWorkspacePackageJson(document);
  const testImport = packageJson?.includes('"vitest"')
    ? 'import { describe, expect, it } from "vitest";\n'
    : packageJson?.includes('"jest"')
      ? 'import { describe, expect, it } from "@jest/globals";\n'
      : "";
  return `${testImport}import * as subject from "${specifier}";\n\ndescribe("${sourceBase}", () => {\n  it("exposes a stable module", () => {\n    expect(subject).toBeDefined();\n  });\n});\n`;
}

async function readWorkspacePackageJson(document: vscode.TextDocument): Promise<string | undefined> {
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder) return undefined;
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, "package.json"));
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

function missingSymbol(message: string): string | undefined {
  const matches = [
    /Cannot find name ['"`]([A-Za-z_$][\w$]*)['"`]/i,
    /['"`]([A-Za-z_$][\w$]*)['"`] is not defined/i,
    /has no exported member ['"`]([A-Za-z_$][\w$]*)['"`]/i,
  ];
  for (const pattern of matches) {
    const value = message.match(pattern)?.[1];
    if (value) return value;
  }
  return undefined;
}

async function findDefinition(
  document: vscode.TextDocument,
  position: vscode.Position,
  symbol: string,
): Promise<vscode.Uri | undefined> {
  try {
    const locations = await vscode.commands.executeCommand<Definition[] | undefined>(
      "vscode.executeDefinitionProvider",
      document.uri,
      position,
    );
    const direct = locations?.find((location) => definitionUri(location).toString() !== document.uri.toString());
    if (direct) return definitionUri(direct);
  } catch {
    // Fall through to workspace symbol search when a language server cannot
    // resolve the unresolved identifier directly.
  }

  try {
    const symbols = await vscode.commands.executeCommand<unknown>(
      "vscode.executeWorkspaceSymbolProvider",
      symbol,
    );
    if (!Array.isArray(symbols)) return undefined;
    for (const item of symbols) {
      const candidate = item as { name?: unknown; location?: vscode.Location };
      if (candidate.name === symbol && candidate.location?.uri.toString() !== document.uri.toString()) {
        return candidate.location?.uri;
      }
    }
  } catch {
    // Workspace symbol providers are optional.
  }
  return undefined;
}

function definitionUri(location: Definition): vscode.Uri {
  return "uri" in location ? location.uri : location.targetUri;
}

function importStatement(document: vscode.TextDocument, symbol: string, target: vscode.Uri): string | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder || target.scheme !== "file") return undefined;
  const relative = path.relative(path.dirname(document.uri.fsPath), target.fsPath).replaceAll(path.sep, "/");
  let specifier = relative
    .replace(/\.(?:tsx?|jsx?|mjs|cjs)$/u, "")
    .replace(/\/index$/u, "");
  if (!specifier.startsWith(".")) specifier = `./${specifier}`;

  if (document.languageId === "python") {
    const module = specifier.replace(/^\.\//u, "").replaceAll("/", ".");
    return `from ${module} import ${symbol}\n`;
  }
  if (["typescript", "typescriptreact", "javascript", "javascriptreact"].includes(document.languageId)) {
    return `import { ${symbol} } from "${specifier}";\n`;
  }
  return undefined;
}

function alreadyImported(text: string, symbol: string, statement: string): boolean {
  return text.includes(statement.trim()) || new RegExp(`\\b${escapeRegExp(symbol)}\\b`).test(
    text.match(/^(?:import|from) .*$/gmu)?.join("\n") ?? "",
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
