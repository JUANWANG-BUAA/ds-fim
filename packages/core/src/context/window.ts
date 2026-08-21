import { gapMarker } from "./comment.ts";
import { takeEnd, takeStart } from "../estimate.ts";

export type WindowedPrefix = {
  header: string;
  near: string;
  gap: boolean;
  text: string;
};

/**
 * Keep the file head and the slice touching the cursor.
 * Drop the middle when the prefix exceeds `budget`.
 */
export function windowPrefix(
  prefix: string,
  budget: number,
  headerChars: number,
  languageId: string,
): WindowedPrefix {
  if (budget <= 0) {
    return { header: "", near: "", gap: false, text: "" };
  }
  if (prefix.length <= budget) {
    return { header: prefix, near: "", gap: false, text: prefix };
  }

  const marker = gapMarker(languageId);
  const available = Math.max(0, budget - marker.length);
  const headerKeep = Math.min(headerChars, available);
  const nearKeep = available - headerKeep;

  if (nearKeep <= 0) {
    const header = takeStart(prefix, budget);
    return { header, near: "", gap: false, text: header };
  }

  const header = takeStart(prefix, headerKeep);
  const near = takeEnd(prefix, nearKeep);
  if (header.length + near.length >= prefix.length) {
    return { header: prefix, near: "", gap: false, text: prefix };
  }

  return {
    header,
    near,
    gap: true,
    text: `${header}${marker}${near}`,
  };
}

export function windowSuffix(suffix: string, budget: number): string {
  return takeStart(suffix, budget);
}
