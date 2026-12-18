import { PitchDetector } from "pitchy";

export type PitchPoint = { tSec: number; hz: number | null };

const WINDOW_SIZE = 2048;
const HOP_SIZE = 512;
// Below this clarity, findPitch's autocorrelation candidate is not trustworthy
// (silence, noise, unvoiced consonants) — pitchy's own docs recommend 0.8-1.
const CLARITY_THRESHOLD = 0.8;
// Human speaking/singing voice range; filters out low-frequency rumble and
// spurious high-frequency detections outside anything a voice produces.
const MIN_HZ = 60;
const MAX_HZ = 500;

/** One analysis window: pitch (null when unvoiced/unclear) and loudness (RMS). */
export type PitchFrame = { tSec: number; hz: number | null; rms: number };

/**
 * Pitch and loudness over time from decoded mono PCM. Loudness is what the
 * Mandarin tone checker uses to find syllable boundaries (pauses and dips).
 */
export function detectPitchFrames(channelData: Float32Array, sampleRate: number): PitchFrame[] {
  if (channelData.length < WINDOW_SIZE) return [];

  const detector = PitchDetector.forFloat32Array(WINDOW_SIZE);
  const window = new Float32Array(WINDOW_SIZE);
  const frames: PitchFrame[] = [];

  for (let start = 0; start + WINDOW_SIZE <= channelData.length; start += HOP_SIZE) {
    window.set(channelData.subarray(start, start + WINDOW_SIZE));
    const [hz, clarity] = detector.findPitch(window, sampleRate);
    let sumSq = 0;
    for (let i = 0; i < WINDOW_SIZE; i++) sumSq += window[i] * window[i];
    const tSec = (start + WINDOW_SIZE / 2) / sampleRate;
    const valid = clarity >= CLARITY_THRESHOLD && hz >= MIN_HZ && hz <= MAX_HZ;
    frames.push({ tSec, hz: valid ? hz : null, rms: Math.sqrt(sumSq / WINDOW_SIZE) });
  }

  return frames;
}

/**
 * Extracts an F0-over-time contour from decoded mono PCM, for visualizing the
 * rise/fall shape of a recorded line (directly meaningful for tone/pitch-accent
 * correctness). Windows with low clarity or an out-of-voice-range pitch are
 * reported as `hz: null` so the chart can render them as a gap rather than a
 * misleading interpolated line.
 */
export function detectPitchContour(channelData: Float32Array, sampleRate: number): PitchPoint[] {
  return toContour(detectPitchFrames(channelData, sampleRate));
}

export function toContour(frames: PitchFrame[]): PitchPoint[] {
  return frames.map(({ tSec, hz }) => ({ tSec, hz }));
}
