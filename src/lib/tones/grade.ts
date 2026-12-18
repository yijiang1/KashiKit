// Free Mandarin tone grading from voice pitch — no AI service involved.
//
// 1. Find the voiced parts of the recording and cut them into one piece per
//    expected syllable, at pauses or dips in loudness.
// 2. Scale each piece's pitch to the learner's own voice range (so a low male
//    voice and a high child's voice are judged the same way).
// 3. Compare each piece's shape with the four tone shapes and pick the closest.
//
// Limits (shown in the UI too): pitch says nothing about the sounds themselves
// (zh/sh/ü), syllables that run together are hard to split, and background
// noise confuses the pitch tracker.
import type { PitchFrame } from "../audio/pitch";
import type { ExpectedSyllable, SyllableResult, Tone, ToneResult, ToneWarning } from "./types";

/** Points each syllable's contour is resampled to, for comparison and drawing. */
export const CONTOUR_POINTS = 12;

type Template = { tone: Exclude<Tone, 0>; half?: boolean; points: [number, number][] };

// Standard tone shapes on a 0 (bottom of the speaker's range) – 1 (top) scale,
// from the usual 1–5 tone-letter values: 1st 55, 2nd 35, 3rd 214 (half third
// 21 before another syllable), 4th 51. Points are (time 0–1, height 0–1).
const TEMPLATES: Template[] = [
  { tone: 1, points: [[0, 0.95], [1, 0.95]] },
  { tone: 2, points: [[0, 0.5], [0.25, 0.45], [1, 1]] },
  { tone: 3, points: [[0, 0.3], [0.5, 0.02], [1, 0.7]] },
  { tone: 3, half: true, points: [[0, 0.3], [0.6, 0.02], [1, 0.05]] },
  { tone: 4, points: [[0, 1], [0.15, 1], [1, 0.05]] },
];

function sample(points: [number, number][], n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    let k = 0;
    while (k < points.length - 2 && t > points[k + 1][0]) k++;
    const [t0, v0] = points[k];
    const [t1, v1] = points[k + 1] ?? points[k];
    const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
    out.push(v0 + (v1 - v0) * Math.min(1, Math.max(0, f)));
  }
  return out;
}

/** The ideal shape for a syllable, for drawing under the learner's line. */
export function idealContour(tone: Tone, halfThird: boolean, n = CONTOUR_POINTS): number[] | null {
  if (tone === 0) return null;
  const t = TEMPLATES.find((tp) => tp.tone === tone && !!tp.half === (tone === 3 && halfThird));
  return t ? sample(t.points, n) : null;
}

const SAMPLED = TEMPLATES.map((t) => ({ ...t, values: sample(t.points, CONTOUR_POINTS) }));

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
}

function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return 0;
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

function median(xs: number[]): number {
  return percentile(xs, 0.5);
}

/** Overall rise (positive) or fall (negative) across a contour, from a straight-line fit. */
function slope(c: number[]): number {
  const n = c.length;
  const xm = (n - 1) / 2;
  const ym = mean(c);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - xm) * (c[i] - ym);
    den += (i - xm) ** 2;
  }
  return den === 0 ? 0 : (num / den) * (n - 1);
}

/**
 * Distance between a learner contour and a template: how far apart they sit
 * (level), how different their shapes are once lined up (shape), and whether
 * both rise, fall or stay flat overall (slope — keeps a flat contour from
 * matching the rising 2nd tone when the learner's range is narrow).
 */
function distance(c: number[], t: number[], levelWeight = 0.4): number {
  let raw = 0;
  for (let i = 0; i < c.length; i++) raw += (c[i] - t[i]) ** 2;
  raw /= c.length;
  const offset = mean(c) - mean(t);
  let shape = 0;
  for (let i = 0; i < c.length; i++) shape += (c[i] - offset - t[i]) ** 2;
  shape /= c.length;
  return levelWeight * raw + 0.4 * shape + 0.2 * (slope(c) - slope(t)) ** 2;
}

function resample(values: number[], n: number): number[] {
  if (values.length === 0) return [];
  if (values.length === 1) return Array(n).fill(values[0]);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const pos = (i / (n - 1)) * (values.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(values.length - 1, lo + 1);
    out.push(values[lo] + (values[hi] - values[lo]) * (pos - lo));
  }
  return out;
}

type Segment = { start: number; end: number }; // frame indices, end exclusive

/**
 * Cut the recording into exactly `n` pieces. Returns the pieces and how many
 * times we had to guess (split evenly or merge across a pause) — many guesses
 * means the result is unreliable, usually because the speech was fast.
 */
export function segmentSyllables(
  voiced: boolean[],
  loudnessDb: number[],
  n: number,
  frameSec: number
): { segments: Segment[]; forced: number } {
  const minLen = Math.max(3, Math.round(0.06 / frameSec)); // shortest syllable piece, ~60ms
  const maxGap = Math.max(1, Math.round(0.03 / frameSec)); // bridge gaps under ~30ms
  const minRegion = Math.max(2, Math.round(0.04 / frameSec)); // drop blips under ~40ms

  // Voiced regions, bridging tiny gaps.
  let regions: Segment[] = [];
  let i = 0;
  while (i < voiced.length) {
    if (!voiced[i]) {
      i++;
      continue;
    }
    let end = i + 1;
    let gap = 0;
    let j = i + 1;
    while (j < voiced.length) {
      if (voiced[j]) {
        end = j + 1;
        gap = 0;
      } else if (++gap > maxGap) break;
      j++;
    }
    regions.push({ start: i, end });
    i = end;
  }
  regions = regions.filter((r) => r.end - r.start >= minRegion);

  let forced = 0;
  if (regions.length === 0 || n <= 0) return { segments: [], forced };

  // Smoothed loudness, for finding dips between syllables.
  const smooth = loudnessDb.map((_, k) => {
    const lo = Math.max(0, k - 2);
    const hi = Math.min(loudnessDb.length, k + 3);
    return mean(loudnessDb.slice(lo, hi));
  });

  // Too few pieces: split at the deepest loudness dips inside regions.
  if (regions.length < n) {
    type Cut = { at: number; depth: number };
    const cuts: Cut[] = [];
    const reach = Math.max(4, Math.round(0.08 / frameSec));
    for (const r of regions) {
      for (let k = r.start + minLen; k <= r.end - minLen; k++) {
        if (!(smooth[k] <= smooth[k - 1] && smooth[k] <= smooth[k + 1])) continue;
        const left = Math.max(...smooth.slice(Math.max(r.start, k - reach), k));
        const right = Math.max(...smooth.slice(k + 1, Math.min(r.end, k + reach + 1)));
        const depth = Math.min(left, right) - smooth[k];
        if (depth >= 1.5) cuts.push({ at: k, depth }); // a dip of at least 1.5 dB
      }
    }
    cuts.sort((a, b) => b.depth - a.depth);
    for (const cut of cuts) {
      if (regions.length >= n) break;
      const idx = regions.findIndex((r) => cut.at > r.start && cut.at < r.end);
      if (idx < 0) continue;
      const r = regions[idx];
      if (cut.at - r.start < minLen || r.end - cut.at < minLen) continue;
      regions.splice(idx, 1, { start: r.start, end: cut.at }, { start: cut.at, end: r.end });
    }
    // Still short: split the longest piece in half (a guess).
    while (regions.length < n) {
      let longest = 0;
      regions.forEach((r, k) => {
        if (r.end - r.start > regions[longest].end - regions[longest].start) longest = k;
      });
      const r = regions[longest];
      if (r.end - r.start < 2) break;
      const mid = Math.floor((r.start + r.end) / 2);
      regions.splice(longest, 1, { start: r.start, end: mid }, { start: mid, end: r.end });
      forced++;
    }
  }

  // Too many pieces: drop short blips, then merge across the smallest gaps.
  while (regions.length > n) {
    let shortest = 0;
    regions.forEach((r, k) => {
      if (r.end - r.start < regions[shortest].end - regions[shortest].start) shortest = k;
    });
    if (regions[shortest].end - regions[shortest].start < minLen) {
      regions.splice(shortest, 1);
      continue;
    }
    let best = 0;
    for (let k = 1; k < regions.length - 1; k++) {
      if (regions[k + 1].start - regions[k].end < regions[best + 1].start - regions[best].end) best = k;
    }
    const gapSec = (regions[best + 1].start - regions[best].end) * frameSec;
    if (gapSec > 0.12) forced++;
    regions.splice(best, 2, { start: regions[best].start, end: regions[best + 1].end });
  }

  return { segments: regions, forced };
}

function hintFor(s: ExpectedSyllable, c: number[]): string {
  const q = Math.max(1, Math.floor(c.length / 4));
  const start = mean(c.slice(0, q));
  const end = mean(c.slice(-q));
  const low = Math.min(...c);
  const avg = mean(c);
  const rise = end - start;
  switch (s.tone) {
    case 1:
      if (rise < -0.2) return "1st tone: keep it level, it dropped at the end.";
      if (rise > 0.2) return "1st tone: keep it level, don't let it rise.";
      if (avg < 0.6) return "1st tone: start higher and hold it there.";
      return "1st tone: hold it high and steady.";
    case 2:
      if (rise < 0) return "2nd tone: it should rise, not fall.";
      if (rise < 0.3) return "2nd tone: rise more, like asking “huh?”";
      return "2nd tone: start in the middle, then rise.";
    case 3:
      if (s.halfThird) {
        if (avg > 0.45) return "3rd tone: dip lower and stay low.";
        if (rise > 0.25) return "3rd tone: stay low here, no need to rise before the next syllable.";
        return "3rd tone: keep it low.";
      }
      if (low > 0.3) return "3rd tone: dip lower.";
      if (end < low + 0.2) return "3rd tone: dip low, then let it come back up.";
      return "3rd tone: start low, dip lower, then rise.";
    case 4:
      if (start < 0.6) return "4th tone: start higher, then drop.";
      if (start - end < 0.4) return "4th tone: fall further and faster.";
      return "4th tone: drop sharply from high to low.";
    default:
      return "";
  }
}

/**
 * Grade every expected syllable's tone from the recording's pitch frames.
 * `frames` come from detectPitchFrames().
 */
export function gradeTones(frames: PitchFrame[], expected: ExpectedSyllable[]): ToneResult {
  const empty = (warning: ToneWarning | null): ToneResult => ({
    score: null,
    warning,
    syllables: expected.map((s) => ({
      index: s.index,
      char: s.char,
      pinyin: s.pinyin,
      tone: s.tone,
      halfThird: s.halfThird,
      heard: null,
      status: s.tone === 0 ? "neutral" : "unclear",
    })),
  });

  if (expected.length === 0 || frames.length < 4) return empty("too_short");
  const frameSec = frames.length > 1 ? frames[1].tSec - frames[0].tSec : 0.01;

  // Loudness in dB, relative to the loud parts of the recording.
  const db = frames.map((f) => 20 * Math.log10(f.rms + 1e-9));
  const loud = percentile(db, 0.95);
  if (loud < -55) return empty("too_quiet");
  const active = db.map((d) => d > loud - 30);

  // Pitch in semitones, with octave errors and stray jumps removed.
  const st: (number | null)[] = frames.map((f) => (f.hz ? 12 * Math.log2(f.hz / 100) : null));
  const cleaned: (number | null)[] = st.map((v, k) => {
    if (v === null || !active[k]) return null;
    const near = st.slice(Math.max(0, k - 3), k + 4).filter((x): x is number => x !== null);
    return Math.abs(v - median(near)) > 6 ? null : v;
  });
  const smoothed: (number | null)[] = cleaned.map((v, k) => {
    if (v === null) return null;
    const near = cleaned.slice(Math.max(0, k - 2), k + 3).filter((x): x is number => x !== null);
    return median(near);
  });

  const voiced = smoothed.map((v) => v !== null);
  const voicedValues = smoothed.filter((v): v is number => v !== null);
  if (voicedValues.length < Math.max(6, expected.length * 3)) return empty("too_short");

  // The learner's own range: 10th–90th percentile, at least 5 semitones wide.
  let lo = percentile(voicedValues, 0.1);
  let hi = percentile(voicedValues, 0.9);
  // A near-monotone reading (under 3 semitones) gives no sense of where
  // "high" and "low" are, so judge only shapes, not levels.
  const levelWeight = hi - lo < 3 ? 0 : 0.4;
  if (hi - lo < 5) {
    const mid = (hi + lo) / 2;
    lo = mid - 2.5;
    hi = mid + 2.5;
  }
  const norm = (v: number) => Math.min(1.2, Math.max(-0.2, (v - lo) / (hi - lo)));

  const { segments, forced } = segmentSyllables(voiced, db, expected.length, frameSec);
  if (segments.length < expected.length) return empty("too_short");

  let total = 0;
  let graded = 0;
  const syllables: SyllableResult[] = expected.map((s, k) => {
    const seg = segments[k];
    const values = smoothed.slice(seg.start, seg.end).filter((v): v is number => v !== null);
    const base = { index: s.index, char: s.char, pinyin: s.pinyin, tone: s.tone, halfThird: s.halfThird };

    // Trim the edges, where consonants and the voice starting/stopping bend pitch.
    const trim = values.length >= 8 ? Math.floor(values.length * 0.1) : 0;
    const core = values.slice(trim, values.length - trim);
    if (core.length < 3) {
      if (s.tone !== 0) graded++;
      return {
        ...base,
        heard: null,
        status: s.tone === 0 ? "neutral" : "unclear",
        hint: s.tone === 0 ? undefined : "I couldn't hear this syllable clearly. Try saying it a little longer.",
      };
    }
    const contour = resample(core.map(norm), CONTOUR_POINTS);
    if (s.tone === 0) return { ...base, heard: null, status: "neutral", contour };

    const scored = SAMPLED.map((t) => ({ tone: t.tone, d: distance(contour, t.values, levelWeight) }));
    const bestPerTone = new Map<Tone, number>();
    for (const { tone, d } of scored) bestPerTone.set(tone, Math.min(d, bestPerTone.get(tone) ?? Infinity));
    let heard: Tone = 1;
    for (const [tone, d] of bestPerTone) if (d < (bestPerTone.get(heard) ?? Infinity)) heard = tone;
    const dExpected = bestPerTone.get(s.tone) ?? Infinity;
    const dBest = bestPerTone.get(heard) ?? Infinity;

    graded++;
    if (heard === s.tone) {
      total += 1;
      return { ...base, heard, status: "correct", contour };
    }
    const close = (dExpected - dBest) / Math.max(dExpected, 1e-6) < 0.15;
    if (close) total += 0.5;
    return { ...base, heard, status: close ? "close" : "wrong", hint: hintFor(s, contour), contour };
  });

  const warning: ToneWarning | null = forced >= Math.max(1, Math.ceil(expected.length * 0.25)) ? "segmentation" : null;
  return { score: graded > 0 ? Math.round((100 * total) / graded) : null, syllables, warning };
}
