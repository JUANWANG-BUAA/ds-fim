const LANGUAGE_EXTRA_STOPS: Record<string, string[]> = {
  markdown: ["```", "\n---"],
  plaintext: ["\n---"],
  python: ["\n```", "\"\"\"", "'''"],
};

function stopsForLanguage(languageId: string | undefined, stops: string[]): string[] {
  const extra = languageId ? LANGUAGE_EXTRA_STOPS[languageId] : undefined;
  return extra ? [...stops, ...extra] : stops;
}

export function cutAtStop(text: string, stops: string[]): string {
  let cut = text;
  for (const stop of stops) {
    if (stop.length === 0) {
      continue;
    }
    const index = cut.indexOf(stop);
    if (index >= 0) {
      cut = cut.slice(0, index);
    }
  }
  return cut;
}

/**
 * Drop a completion that would duplicate the suffix already in the file.
 */
export function trimSuffixOverlap(completion: string, suffix: string): string {
  if (completion.length === 0 || suffix.length === 0) {
    return completion;
  }
  if (suffix.startsWith(completion)) {
    return "";
  }

  const max = Math.min(completion.length, suffix.length);
  for (let size = max; size > 0; size -= 1) {
    if (completion.endsWith(suffix.slice(0, size))) {
      return completion.slice(0, completion.length - size);
    }
  }
  return completion;
}

/** Remove a trailing line that looks like an unfinished opening delimiter. */
export function trimIncompleteTail(text: string): string {
  let out = text;
  while (out.length > 0) {
    const last = out[out.length - 1]!;
    if (last === "{" || last === "(" || last === "[") {
      out = out.slice(0, -1).replace(/[\s\u00a0]+$/u, "");
    } else {
      break;
    }
  }
  return out;
}

export function postprocess(
  text: string,
  suffix: string,
  stops: string[],
  languageId?: string,
): string | undefined {
  const cut = trimIncompleteTail(cutAtStop(text, stopsForLanguage(languageId, stops)));
  const trimmed = trimSuffixOverlap(cut, suffix).replace(/[\s\u00a0]+$/u, "");
  if (trimmed.length === 0) {
    return undefined;
  }
  return trimmed;
}
