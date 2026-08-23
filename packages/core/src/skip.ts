import { isMarkupLanguage } from "./defaults.ts";
import type { CompleteInput, FimConfig } from "./types.ts";

const SKIP_LANGUAGE_IDS = new Set(["json", "jsonc", "yaml", "commit-msg", "git-commit", "git-rebase-todo"]);

const HASH_COMMENTS = new Set(["python", "ruby", "shellscript", "bash", "zsh", "yaml", "toml", "r", "perl", "makefile", "dotenv"]);
const DASH_COMMENTS = new Set(["lua", "sql", "haskell", "elm", "ada"]);

function countUnescaped(text: string, ch: string): number {
  let count = 0;
  let escaped = false;
  for (const char of text) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === ch) {
      count += 1;
    }
  }
  return count;
}

function isInsideCommentOrString(input: CompleteInput): boolean {
  const prefix = input.text.slice(0, input.cursorOffset);
  const suffix = input.text.slice(input.cursorOffset);
  const lastLine = prefix.split("\n").pop() ?? "";

  if (HASH_COMMENTS.has(input.languageId) && lineCommentIndex(lastLine, "#") >= 0) {
    return true;
  }
  if (DASH_COMMENTS.has(input.languageId) && lineCommentIndex(lastLine, "--") >= 0) {
    return true;
  }
  if (lineCommentIndex(lastLine, "//") >= 0) {
    return true;
  }

  if (prefix.lastIndexOf("/*") > prefix.lastIndexOf("*/")) {
    return true;
  }
  if (prefix.includes('"""') && countUnescaped(prefix, '"') % 2 === 1) {
    return true;
  }
  if (prefix.includes("'''") && countUnescaped(prefix, "'") % 2 === 1) {
    return true;
  }

  const quotes = ['"', "'", "`"];
  if (quotes.some((q) => countUnescaped(prefix, q) % 2 === 1)) {
    return true;
  }

  return false;
}

function lineCommentIndex(line: string, marker: string): number {
  let quote = "";
  let escaped = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\" && quote) {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (line.startsWith(marker, index)) return index;
  }
  return -1;
}

export function shouldSkip(input: CompleteInput, config: FimConfig): string | undefined {
  if (!config.enableInMarkup && isMarkupLanguage(input.languageId)) {
    return "markup language disabled";
  }
  if (SKIP_LANGUAGE_IDS.has(input.languageId)) {
    return `language disabled: ${input.languageId}`;
  }
  if (input.text.trim().length === 0) {
    return "empty document";
  }
  if (isInsideCommentOrString(input)) {
    return "inside comment or string";
  }
  return undefined;
}
