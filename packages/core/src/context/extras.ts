import type { ExtraFile, FimConfig } from "../types.ts";
import { fileBanner } from "./comment.ts";
import { takeStart } from "../estimate.ts";

export function formatExtraBlock(file: ExtraFile, maxChars: number): string {
  const banner = fileBanner(file.filepath, file.languageId);
  const bodyBudget = Math.max(0, maxChars - banner.length);
  const body = takeStart(file.text, bodyBudget);
  const block = `${banner}${body}`;
  return block.endsWith("\n") ? block : `${block}\n`;
}

export function formatExtras(files: ExtraFile[], config: FimConfig): string {
  const maxFiles = config.maxExtraFiles + config.maxCodebaseFiles;
  const totalBudget = Math.max(config.extrasBudgetChars, config.includeCodebase ? config.codebaseBudgetChars : 0);
  if (maxFiles <= 0 || totalBudget <= 0) {
    return "";
  }

  const chosen = files.slice(0, maxFiles);
  const blocks: string[] = [];
  let used = 0;

  for (const file of chosen) {
    const remaining = totalBudget - used;
    if (remaining <= 0) {
      break;
    }
    const cap = Math.min(config.maxExtraFileChars, remaining);
    const block = formatExtraBlock(file, cap);
    if (block.trim().length === 0) {
      continue;
    }
    blocks.push(block);
    used += block.length;
  }

  return blocks.join("\n");
}
