const HASH_COMMENT = new Set([
  "python",
  "ruby",
  "shellscript",
  "bash",
  "zsh",
  "yaml",
  "toml",
  "r",
  "perl",
  "makefile",
  "dotenv",
]);

const DASH_COMMENT = new Set(["lua", "sql", "haskell", "elm", "ada"]);

export function lineCommentPrefix(languageId: string): string {
  if (HASH_COMMENT.has(languageId)) {
    return "#";
  }
  if (DASH_COMMENT.has(languageId)) {
    return "--";
  }
  return "//";
}

export function gapMarker(languageId: string): string {
  return `\n${lineCommentPrefix(languageId)} ...\n`;
}

export function fileBanner(filepath: string, languageId: string): string {
  return `${lineCommentPrefix(languageId)} file: ${filepath}\n`;
}
