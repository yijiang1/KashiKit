// Shared types for the free, on-device Mandarin tone checker.
//
// Tones: 1 high level, 2 rising, 3 dipping, 4 falling, 0 neutral (unstressed,
// not graded). These are the tones as *spoken* — after tone sandhi such as
// 你好 nǐ hǎo → ní hǎo or 不是 bù shì → bú shì.

export type Tone = 0 | 1 | 2 | 3 | 4;

/** One Chinese character in a lyric line, with the tone the learner should say. */
export type ExpectedSyllable = {
  /** Index of the character in the original line text (UTF-16 offset). */
  index: number;
  char: string;
  /** Pinyin with a tone mark, as spoken (after sandhi). */
  pinyin: string;
  /** Spoken tone (after sandhi). */
  tone: Tone;
  /** Dictionary tone before sandhi — differs from `tone` when sandhi applied. */
  dictTone: Tone;
  /**
   * A 3rd tone followed by another syllable in the same phrase is a "half
   * third": it stays low and doesn't rise back up. Only the 3rd tone at the
   * end of a phrase dips and rises fully.
   */
  halfThird: boolean;
};

/** A word of the line (from pinyin-pro's segmenter), for the "play word" buttons. */
export type LineWord = {
  text: string;
  /** Character range [start, end) in the line text. */
  start: number;
  end: number;
  /** True if the word contains any Chinese character (punctuation is false). */
  isZh: boolean;
};

export type SyllableStatus = "correct" | "close" | "wrong" | "neutral" | "unclear";

export type SyllableResult = {
  index: number;
  char: string;
  pinyin: string;
  tone: Tone;
  halfThird: boolean;
  /** The tone whose shape the learner's pitch matched best, or null if unclear/neutral. */
  heard: Tone | null;
  status: SyllableStatus;
  hint?: string;
  /** Learner's pitch for this syllable, scaled to their own range (0 low – 1 high). Client-only; not stored. */
  contour?: number[];
};

export type ToneWarning = "segmentation" | "too_quiet" | "too_short";

export type ToneResult = {
  /** 0–100 over graded (non-neutral) syllables. Null when nothing could be graded. */
  score: number | null;
  syllables: SyllableResult[];
  /** Set when the result is less trustworthy than usual. */
  warning: ToneWarning | null;
};
