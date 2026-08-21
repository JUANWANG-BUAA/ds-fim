import type { ExtraFile, FimConfig } from "@ds-fim/core";
import * as vscode from "vscode";

type IndexedFile = {
  uri: vscode.Uri;
  relative: string;
  dir: string;
  basename: string;
  ext: string;
};

const CODE_GLOBS = [
  "**/*.ts",
  "**/*.tsx",
  "**/*.js",
  "**/*.jsx",
  "**/*.mjs",
  "**/*.cjs",
  "**/*.py",
  "**/*.go",
  "**/*.rs",
  "**/*.java",
  "**/*.kt",
  "**/*.cs",
  "**/*.cpp",
  "**/*.c",
  "**/*.h",
  "**/*.hpp",
  "**/*.vue",
  "**/*.svelte",
  "**/*.php",
  "**/*.rb",
  "**/*.swift",
];

const MAX_INDEX_FILES = 500;
const MAX_FILE_CHARS = 200_000;
const INDEX_TTL_MS = 5 * 60 * 1000;

function relativePath(uri: vscode.Uri): string {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) {
    return uri.fsPath;
  }
  return uri.fsPath.slice(folder.uri.fsPath.length).replace(/^[/\\]/, "") || uri.fsPath;
}

function basenameNoExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function extractImports(text: string): string[] {
  const out = new Set<string>();
  const patterns = [
    /from\s+["']([^"']+)["']/g,
    /import\s+["']([^"']+)["']/g,
    /require\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1]?.split("/").pop()?.replace(/\.[^.]*$/, "");
      if (value) {
        out.add(value);
      }
    }
  }
  return [...out];
}

function extractIdentifiers(text: string): string[] {
  const words = text.match(/[A-Za-z_$][A-Za-z0-9_$]{2,}/g) ?? [];
  const freq = new Map<string, number>();
  for (const word of words) {
    freq.set(word, (freq.get(word) ?? 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([word]) => word);
}

export class CodebaseContext {
  private files: IndexedFile[] | undefined;
  private indexedAt = 0;
  private readonly fileCache = new Map<string, { text: string; expiresAt: number }>();
  private readonly fileCacheTtlMs = 30_000;
  private readonly relatedCache = new Map<string, { key: string; files: ExtraFile[]; expiresAt: number }>();
  private readonly relatedCacheTtlMs = 3_000;

  invalidate(): void {
    this.files = undefined;
    this.fileCache.clear();
    this.relatedCache.clear();
  }

  async relatedFiles(currentUri: vscode.Uri, currentText: string, config: FimConfig): Promise<ExtraFile[]> {
    if (config.maxCodebaseFiles <= 0 || config.codebaseBudgetChars <= 0) {
      return [];
    }
    const cacheKey = `${currentUri.toString()}\0${currentText.length}\0${currentText.slice(-200)}`;
    const cached = this.relatedCache.get(currentUri.toString());
    if (cached && cached.key === cacheKey && cached.expiresAt > Date.now()) {
      return cached.files;
    }
    await this.ensureIndex();
    if (!this.files) {
      return [];
    }

    const current = this.files.find((item) => item.uri.toString() === currentUri.toString());
    const currentRelative = current?.relative ?? relativePath(currentUri);
    const currentDir = current?.dir ?? currentRelative.split("/").slice(0, -1).join("/");
    const currentBase = basenameNoExt(currentRelative.split("/").pop() ?? "");
    const currentExt = extOf(currentRelative.split("/").pop() ?? "");
    const imports = extractImports(currentText);
    const identifiers = extractIdentifiers(currentText.slice(-4_000));

    const scored = this.files
      .filter((item) => item.uri.toString() !== currentUri.toString())
      .map((item) => {
        let score = 0;
        if (item.dir === currentDir) score += 50;
        const base = basenameNoExt(item.basename);
        if (base === currentBase) score += 30;
        if (item.ext === currentExt) score += 10;
        if (item.relative.includes(currentBase) || currentBase.includes(item.basename)) score += 5;
        const sameWorkspace = item.relative.startsWith(currentRelative.split("/")[0] ?? "");
        if (sameWorkspace && item.dir === currentDir) score += 5;
        if (imports.some((imp) => item.basename.includes(imp) || item.relative.includes(imp))) score += 40;
        if (identifiers.some((id) => item.basename.includes(id) || item.relative.includes(id))) score += 6;
        return { item, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, config.maxCodebaseFiles * 3);

    const result: ExtraFile[] = [];
    let budget = config.codebaseBudgetChars;
    for (const { item } of scored) {
      if (result.length >= config.maxCodebaseFiles || budget <= 0) {
        break;
      }
      const extra = await this.readFile(item, budget);
      if (!extra) {
        continue;
      }
      result.push(extra);
      budget -= extra.text.length + extra.filepath.length + 64;
    }
    this.relatedCache.set(currentUri.toString(), {
      key: cacheKey,
      files: result,
      expiresAt: Date.now() + this.relatedCacheTtlMs,
    });
    return result;
  }

  private async ensureIndex(): Promise<void> {
    if (this.files && Date.now() - this.indexedAt < INDEX_TTL_MS) {
      return;
    }
    const perGlob = Math.max(1, Math.ceil(MAX_INDEX_FILES / CODE_GLOBS.length));
    const grouped = await Promise.all(
      CODE_GLOBS.map((glob) =>
        vscode.workspace.findFiles(glob, "**/{node_modules,.git,dist,build,out,coverage,.next,.nuxt}/**", perGlob),
      ),
    );
    const found = grouped.flat();
    this.files = found
      .filter((uri) => uri.scheme === "file")
      .map((uri) => {
        const relative = relativePath(uri);
        const segments = relative.split("/");
        const basename = segments.pop() ?? "";
        const dir = segments.join("/");
        return { uri, relative, dir, basename, ext: extOf(basename) };
      });
    this.indexedAt = Date.now();
  }

  private async readFile(item: IndexedFile, budget: number): Promise<ExtraFile | undefined> {
    try {
      const key = item.uri.toString();
      const cached = this.fileCache.get(key);
      let text: string;
      if (cached && cached.expiresAt > Date.now()) {
        text = cached.text;
      } else {
        const bytes = await vscode.workspace.fs.readFile(item.uri);
        text = new TextDecoder().decode(bytes);
        if (text.length <= MAX_FILE_CHARS) {
          this.fileCache.set(key, { text, expiresAt: Date.now() + this.fileCacheTtlMs });
        }
      }
      if (!text || text.length > MAX_FILE_CHARS) {
        return undefined;
      }
      const limited = text.slice(0, Math.min(budget, text.length));
      const languageId = languageIdFromPath(item.relative);
      return { filepath: item.relative, languageId, text: limited };
    } catch {
      return undefined;
    }
  }
}

function languageIdFromPath(path: string): string {
  const ext = extOf(path.split("/").pop() ?? "");
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "typescriptreact",
    js: "javascript",
    jsx: "javascriptreact",
    py: "python",
    go: "go",
    rs: "rust",
    java: "java",
    kt: "kotlin",
    cs: "csharp",
    cpp: "cpp",
    c: "c",
    h: "cpp",
    hpp: "cpp",
    vue: "vue",
    svelte: "svelte",
    php: "php",
    rb: "ruby",
    swift: "swift",
    md: "markdown",
    json: "json",
    yml: "yaml",
    yaml: "yaml",
    toml: "toml",
  };
  return map[ext] ?? "plaintext";
}
