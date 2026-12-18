// What of a tone result gets saved with an attempt: the score and, per
// syllable, the character, its tone, what was heard and the hint. The pitch
// contours stay in the browser (they're only for the chart right after a try).
import type { SyllableResult, SyllableStatus, Tone, ToneResult, ToneWarning } from "./types";

const STATUSES: SyllableStatus[] = ["correct", "close", "wrong", "neutral", "unclear"];
const WARNINGS: ToneWarning[] = ["segmentation", "too_quiet", "too_short"];
const MAX_SYLLABLES = 200;

function toTone(v: unknown): Tone | null {
  return v === 0 || v === 1 || v === 2 || v === 3 || v === 4 ? v : null;
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

/**
 * Validate a tone result sent by the browser and strip it to what we store.
 * Returns null if it isn't a tone result at all.
 */
export function sanitizeToneResult(input: unknown): ToneResult | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.syllables)) return null;

  const syllables: SyllableResult[] = [];
  for (const item of raw.syllables.slice(0, MAX_SYLLABLES)) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const tone = toTone(s.tone);
    const status = STATUSES.find((x) => x === s.status);
    if (tone === null || !status || typeof s.index !== "number" || !Number.isFinite(s.index)) continue;
    const hint = str(s.hint, 200);
    syllables.push({
      index: Math.max(0, Math.floor(s.index)),
      char: str(s.char, 4),
      pinyin: str(s.pinyin, 12),
      tone,
      halfThird: s.halfThird === true,
      heard: toTone(s.heard),
      status,
      ...(hint ? { hint } : {}),
    });
  }

  const score =
    typeof raw.score === "number" && Number.isFinite(raw.score)
      ? Math.max(0, Math.min(100, Math.round(raw.score)))
      : null;
  const warning = WARNINGS.find((w) => w === raw.warning) ?? null;
  return { score, syllables, warning };
}
