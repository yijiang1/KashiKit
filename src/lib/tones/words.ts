// Kept apart from expected.ts so components can use it without pulling in
// pinyin-pro (and its dictionary) — that loads only when a Mandarin line opens.
import type { LineWord } from "./types";

/** The word containing the character at `index`, or the character itself. */
export function wordAt(words: LineWord[], index: number, text: string): string {
  const w = words.find((w) => index >= w.start && index < w.end);
  return w?.text ?? text.charAt(index);
}
