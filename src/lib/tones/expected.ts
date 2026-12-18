// Turns a Mandarin lyric line into the syllables (and tones) a learner should
// say, using pinyin-pro — a free, rule-based library that runs in the browser.
//
// pinyin-pro already applies the 一 and 不 tone changes (一个 yí gè, 不是 bú
// shì). We add the 3rd-tone rule on top: in a run of 3rd tones, every one but
// the last is said as a 2nd tone (你好 ní hǎo, 我很好 wó hén hǎo).
import { pinyin, segment, OutputFormat } from "pinyin-pro";
import { addTone, stripTones } from "../pinyin";
import type { ExpectedSyllable, LineWord, Tone } from "./types";

function asTone(n: number): Tone {
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : 0;
}

/** Expected spoken syllables for every Chinese character in `text`, in order. */
export function expectedSyllables(text: string): ExpectedSyllable[] {
  const chars = pinyin(text, { type: "all", toneSandhi: true });

  // Walk the line, grouping Chinese characters into phrases separated by
  // anything else (punctuation, spaces, Latin letters) — sandhi and the
  // half-third rule only apply within a phrase.
  const phrases: ExpectedSyllable[][] = [];
  let current: ExpectedSyllable[] = [];
  let offset = 0;
  for (const c of chars) {
    const index = text.indexOf(c.origin, offset);
    const at = index >= 0 ? index : offset;
    offset = at + c.origin.length;
    if (!c.isZh || !c.pinyin) {
      if (current.length) phrases.push(current);
      current = [];
      continue;
    }
    const tone = asTone(c.num);
    current.push({ index: at, char: c.origin, pinyin: c.pinyin, tone, dictTone: tone, halfThird: false });
  }
  if (current.length) phrases.push(current);

  for (const phrase of phrases) {
    // 3rd-tone sandhi: within a run of consecutive 3rd tones, all but the last
    // become 2nd tones. (Long runs really depend on word grouping; this is the
    // common simple rule and is right for 2-syllable runs like 你好, 可以.)
    let i = 0;
    while (i < phrase.length) {
      if (phrase[i].tone !== 3) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < phrase.length && phrase[j + 1].tone === 3) j++;
      for (let k = i; k < j; k++) {
        phrase[k].tone = 2;
        phrase[k].pinyin = addTone(stripTones(phrase[k].pinyin), 2);
      }
      i = j + 1;
    }
    // Half third: a 3rd tone with another syllable after it in the phrase.
    phrase.forEach((s, idx) => {
      if (s.tone === 3 && idx < phrase.length - 1) s.halfThird = true;
    });
  }

  return phrases.flat();
}

/** The line split into words, for "play this word" buttons. */
export function lineWords(text: string): LineWord[] {
  const parts = segment(text, { format: OutputFormat.ZhSegment }) as unknown as string[];
  const words: LineWord[] = [];
  let offset = 0;
  for (const part of parts) {
    const at = text.indexOf(part, offset);
    if (at < 0) continue;
    offset = at + part.length;
    words.push({ text: part, start: at, end: at + part.length, isZh: /\p{Script=Han}/u.test(part) });
  }
  return words;
}
