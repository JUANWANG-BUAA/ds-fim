export function charCount(text: string): number {
  return text.length;
}

/** Rough token estimate for windowing only. Not a real tokenizer. */
export function approxTokens(chars: number): number {
  return Math.ceil(Math.max(0, chars) / 4);
}

/** Slightly better estimate for code-heavy text. Still not a real tokenizer. */
export function approxTokensForModel(chars: number, model?: string): number {
  const ratio = model && model.includes("pro") ? 3.6 : 4;
  return Math.ceil(Math.max(0, chars) / ratio);
}

export function takeStart(text: string, maxChars: number): string {
  if (maxChars <= 0 || text.length <= maxChars) {
    return maxChars <= 0 ? "" : text;
  }
  return text.slice(0, maxChars);
}

export function takeEnd(text: string, maxChars: number): string {
  if (maxChars <= 0 || text.length <= maxChars) {
    return maxChars <= 0 ? "" : text;
  }
  return text.slice(text.length - maxChars);
}
