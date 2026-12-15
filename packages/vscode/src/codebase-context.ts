import type { ExtraFile, FimConfig } from "@ds-fim/core";
import * as vscode from "vscode";
import { isSensitivePath, redactContextSecrets } from "./redact.ts";

type IndexedFile = {
  uri: vscode.Uri;
  relative: string;
  dir: string;
  folder: string;
  basename: string;
  ext: string;
};

type ImportReference = {
  raw: string;
  basename: string;
};

export const CODE_GLOB = "**/*.{ts,tsx,js,jsx,mjs,cjs,py,go,rs,java,kt,cs,cpp,c,h,hpp,vue,svelte,php,rb,swift}";

const MAX_INDEX_FILES = 500;
const MAX_FILE_CHARS = 200_000;
const INDEX_TTL_MS = 5 * 60 * 1000;
function relativePath(uri: vscode.Uri): string {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) {
    return uri.fsPath;
  }
  return uri.fsPath.slice(folder.uri.fsPath.length).replaceAll("\\", "/").replace(/^\//, "") || uri.fsPath;
}

function basenameNoExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function extractImports(text: string): ImportReference[] {
  const out = new Set<string>();
  const patterns = [/from\s+["']([^"']+)["']/g, /import\s+["']([^"']+)["']/g, /require\s*\(\s*["']([^"']+)["']\s*\)/g];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1];
      if (value && value.length < 256 && out.size < 64) {
        out.add(value);
      }
    }
  }
  return [...out].map((raw) => ({
    raw,
    basename:
      raw
        .split("/")
        .pop()
        ?.replace(/\.[^.]*$/, "") ?? raw,
  }));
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
  private indexing: Promise<void> | undefined;
  private generation = 0;
  private readonly activity = new Map<string, number>();

  touch(uri: vscode.Uri | string, at = Date.now()): void {
    const key = typeof uri === "string" ? uri : uri.toString();
    this.activity.delete(key);
    this.activity.set(key, at);
    if (this.activity.size > 128) this.activity.delete(this.activity.keys().next().value!);
  }

  invalidate(uri?: vscode.Uri): void {
    if (uri) {
      this.fileCache.delete(uri.toString());
      this.generation++;
      return;
    }
    this.generation++;
    this.files = undefined;
    this.indexing = undefined;
    this.fileCache.clear();
    this.activity.clear();
  }

  async relatedFiles(
    currentUri: vscode.Uri,
    currentText: string,
    config: FimConfig,
    referenceUris: readonly vscode.Uri[] = [],
    signal?: AbortSignal,
  ): Promise<ExtraFile[]> {
    if (config.maxCodebaseFiles <= 0 || config.codebaseBudgetChars <= 0) {
      return [];
    }
    const folder = vscode.workspace.getWorkspaceFolder(currentUri)?.uri.fsPath;
    if (!folder || signal?.aborted) return [];
    await this.ensureIndex();
    if (!this.files || signal?.aborted) return [];

    const current = this.files.find((item) => item.uri.toString() === currentUri.toString());
    const currentRelative = current?.relative ?? relativePath(currentUri);
    const currentDir = current?.dir ?? currentRelative.split("/").slice(0, -1).join("/");
    const currentBase = basenameNoExt(currentRelative.split("/").pop() ?? "");
    const currentExt = extOf(currentRelative.split("/").pop() ?? "");
    const imports = extractImports(currentText.slice(0, 16_000));
    const relativeImports = new Set<string>();
    const packages = imports.filter((imp) => !imp.raw.startsWith("."));
    for (const imp of imports) {
      if (!imp.raw.startsWith(".")) continue;
      const base = normalizePath(currentDir + "/" + imp.raw);
      relativeImports.add(base);
      for (const ext of ["ts", "tsx", "js", "jsx", "mjs", "cjs"]) {
        relativeImports.add(base + "." + ext);
        relativeImports.add(base + "/index." + ext);
      }
    }
    const identifiers = extractIdentifiers(currentText.slice(-4_000));
    const referenceKeys = new Set(referenceUris.map((uri) => uri.toString()));

    const scored = this.files
      .filter((item) => item.uri.toString() !== currentUri.toString())
      .filter((item) => item.folder === folder)
      .map((item) => {
        let score = 0;
        if (referenceKeys.has(item.uri.toString())) score += 140;
        score += this.recentScore(item.uri.toString());
        if (item.dir === currentDir) score += 50;
        const base = basenameNoExt(item.basename);
        if (base === currentBase) score += 30;
        if (item.ext === currentExt) score += 10;
        if (item.relative.includes(currentBase) || currentBase.includes(item.basename)) score += 5;
        if (
          relativeImports.has(item.relative) ||
          packages.some((imp) => item.basename.includes(imp.basename) || item.relative.includes(imp.raw))
        )
          score += 90;
        if (identifiers.some((id) => item.basename.includes(id) || item.relative.includes(id))) score += 6;
        return { item, score };
      })
      .sort((a, b) => b.score - a.score || a.item.relative.localeCompare(b.item.relative))
      .slice(0, config.maxCodebaseFiles * 3);

    const result: ExtraFile[] = [];
    let budget = Math.min(config.codebaseBudgetChars, config.maxInputChars);
    // Read in small batches and preserve ranking when requests finish out of order.
    for (let i = 0; i < scored.length && budget > 0 && result.length < config.maxCodebaseFiles;) {
      if (signal?.aborted) break;
      const count = Math.min(3, config.maxCodebaseFiles - result.length);
      const batch = scored.slice(i, i + count);
      i += count;
      const extras = await Promise.all(
        batch.map(({ item }) => this.readFile(item, Math.min(config.maxExtraFileChars, budget))),
      );
      for (const extra of extras) {
        if (!extra || budget <= 0) continue;
        result.push({ ...extra, text: extra.text.slice(0, budget) });
        budget -= extra.text.length + extra.filepath.length + 64;
      }
    }
    return result;
  }

  private recentScore(uri: string): number {
    const touchedAt = this.activity.get(uri);
    if (!touchedAt) return 0;
    const age = Math.max(0, Date.now() - touchedAt);
    return Math.max(0, Math.round(35 * (1 - age / (15 * 60 * 1000))));
  }

  private async ensureIndex(): Promise<void> {
    if (this.files && Date.now() - this.indexedAt < INDEX_TTL_MS) return;
    if (this.indexing) return this.indexing;
    const pending = this.buildIndex(this.generation);
    this.indexing = pending;
    try {
      await pending;
    } finally {
      if (this.indexing === pending) this.indexing = undefined;
    }
  }

  private async buildIndex(generation: number): Promise<void> {
    const found = await vscode.workspace.findFiles(
      CODE_GLOB,
      "**/{node_modules,.git,dist,build,out,coverage,.next,.nuxt}/**",
      MAX_INDEX_FILES,
    );
    if (generation !== this.generation) return;
    this.files = found
      .filter((uri) => uri.scheme === "file" && !isSensitivePath(uri.fsPath))
      .map((uri) => {
        const relative = relativePath(uri);
        const segments = relative.split("/");
        const basename = segments.pop() ?? "";
        const dir = segments.join("/");
        return {
          uri,
          relative,
          dir,
          basename,
          ext: extOf(basename),
          folder: vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ?? "",
        };
      });
    this.indexedAt = Date.now();
  }

  private async readFile(item: IndexedFile, budget: number): Promise<ExtraFile | undefined> {
    try {
      const key = item.uri.toString();
      if (budget <= 0) return undefined;
      const cached = this.fileCache.get(key);
      let text: string;
      if (cached && cached.expiresAt > Date.now()) {
        text = cached.text;
      } else {
        const generation = this.generation;
        if ((await vscode.workspace.fs.stat(item.uri)).size > MAX_FILE_CHARS * 4) return undefined;
        const bytes = await vscode.workspace.fs.readFile(item.uri);
        if (generation !== this.generation || bytes.length > MAX_FILE_CHARS * 4) return undefined;
        // Decode a bounded prefix so cached strings never retain the entire source file.
        text = new TextDecoder().decode(bytes.subarray(0, 80_000)).slice(0, 20_000);
        if (!text || text.includes("\0")) return undefined;
        this.fileCache.delete(key);
        if (this.fileCache.size >= 24) this.fileCache.delete(this.fileCache.keys().next().value!);
        this.fileCache.set(key, { text, expiresAt: Date.now() + this.fileCacheTtlMs });
      }
      const limited = redactContextSecrets(text.slice(0, budget));
      const languageId = languageIdFromPath(item.relative);
      return { filepath: item.relative, languageId, text: limited };
    } catch {
      return undefined;
    }
  }
}

function normalizePath(value: string): string {
  const parts: string[] = [];
  for (const part of value.replaceAll("\\", "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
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
