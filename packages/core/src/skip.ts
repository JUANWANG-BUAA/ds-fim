import { lineCommentPrefix } from "./context/comment.ts";
import { isMarkupLanguage } from "./defaults.ts";
import type { CompleteInput, FimConfig } from "./types.ts";

const SKIP_LANGUAGE_IDS = new Set(["json", "jsonc", "yaml", "commit-msg", "git-commit", "git-rebase-todo"]);

// Scan delimiters once, ignoring quotes inside comments.
function isInsideCommentOrString(input: CompleteInput): boolean {
  const text = input.text.slice(0, input.cursorOffset);
  const comment = lineCommentPrefix(input.languageId);
  const tokens = /\\[\s\S]|\/\/|\/\*|\*\/|--|#|["'\x60\n]/g;
  let quote = "";
  let block = false;
  for (let token = tokens.exec(text); token; token = tokens.exec(text)) {
    const value = token[0];
    if (block) {
      if (value === "*/") block = false;
      continue;
    }
    if (quote) {
      if (value === "\n" && quote !== "\x60" && quote.length === 1) quote = "";
      else if (value === quote) quote = "";
      else if (quote.length === 3 && text.startsWith(quote, token.index)) {
        tokens.lastIndex += 2;
        quote = "";
      }
      continue;
    }
    if (value === comment) {
      const end = text.indexOf("\n", tokens.lastIndex);
      if (end === -1) return true;
      tokens.lastIndex = end + 1;
    } else if (value === "/*" && comment === "//") {
      block = true;
    } else if (value === "'" || value === '"' || value === "\x60") {
      quote = value;
      if (input.languageId === "python" && text.startsWith(value.repeat(3), token.index)) {
        quote = value.repeat(3);
        tokens.lastIndex += 2;
      }
    }
  }
  return block || quote !== "";
}

export function shouldSkip(input: CompleteInput, config: FimConfig): string | undefined {
  if (!config.enableInMarkup && isMarkupLanguage(input.languageId)) {
    return "markup language disabled";
  }
  if (SKIP_LANGUAGE_IDS.has(input.languageId)) {
    return `language disabled: ${input.languageId}`;
  }
  if (!/\S/u.test(input.text)) {
    return "empty document";
  }
  if (isInsideCommentOrString(input)) {
    return "inside comment or string";
  }
  return undefined;
}
