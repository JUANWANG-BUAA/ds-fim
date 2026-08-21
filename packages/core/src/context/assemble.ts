import type { CompleteInput, ContextParts, FimConfig } from "../types.ts";
import { fileBanner } from "./comment.ts";
import { formatExtras } from "./extras.ts";
import { windowPrefix, windowSuffix } from "./window.ts";

function applySelectedCompletion(input: CompleteInput): { text: string; offset: number } {
  const extra = input.selectedCompletionText;
  if (!extra) {
    return { text: input.text, offset: input.cursorOffset };
  }
  const offset = Math.min(Math.max(0, input.cursorOffset), input.text.length);
  return {
    text: `${input.text.slice(0, offset)}${extra}${input.text.slice(offset)}`,
    offset: offset + extra.length,
  };
}

export function assembleContext(input: CompleteInput, config: FimConfig): ContextParts {
  const { text, offset } = applySelectedCompletion(input);
  const clamped = Math.min(Math.max(0, offset), text.length);
  const fullPrefix = text.slice(0, clamped);
  const fullSuffix = text.slice(clamped);

  const extras = formatExtras(input.extras, config);
  const extrasText = extras.slice(0, config.extrasBudgetChars);
  const semanticText = input.semantic?.trim() ?? "";
  const semanticBlock = semanticText ? `${semanticText}\n` : "";
  const remaining = Math.max(0, config.maxInputChars - extrasText.length - semanticText.length);

  const windowed = windowPrefix(fullPrefix, remaining, config.headerChars, input.languageId);
  const suffix = windowSuffix(fullSuffix, config.maxSuffixChars);
  const currentBanner = fileBanner(input.filepath, input.languageId);
  const body = `${semanticBlock}${currentBanner}${windowed.text}`;

  const prompt = extrasText
    ? `${extrasText}${extrasText.endsWith("\n") ? "" : "\n"}${body}`
    : body;

  return {
    extras: extrasText,
    header: windowed.header,
    near: windowed.near,
    gap: windowed.gap,
    prompt,
    suffix,
    extrasChars: extrasText.length,
    semanticChars: semanticText.length,
    headerChars: windowed.header.length,
    nearChars: windowed.near.length,
    suffixChars: suffix.length,
  };
}
