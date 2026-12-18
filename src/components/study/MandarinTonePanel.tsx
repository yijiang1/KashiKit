"use client";

import { useEffect, useState } from "react";
import { speak } from "@/components/shared/SentenceExamples";
import { wordAt } from "@/lib/tones/words";
import type { ExpectedSyllable, LineWord, SyllableResult, ToneResult } from "@/lib/tones/types";
import ToneChart from "./ToneChart";

interface Props {
  text: string;
  ttsLang: string;
  expected: ExpectedSyllable[];
  words: LineWord[];
  /** Latest tone result for this line (with contours right after a try; without them from history). */
  result: ToneResult | null;
}

const SLOW_RATE = 0.55;
const NORMAL_RATE = 0.9;

const STATUS_CLASS: Record<SyllableResult["status"], string> = {
  correct: "text-green-700 bg-green-50 border-green-200",
  close: "text-amber-700 bg-amber-50 border-amber-200",
  wrong: "text-red-700 bg-red-50 border-red-200",
  neutral: "text-gray-500 bg-gray-50 border-gray-200",
  unclear: "text-gray-500 bg-gray-50 border-gray-200",
};

const WARNING_TEXT: Record<NonNullable<ToneResult["warning"]>, string> = {
  segmentation: "I had trouble telling the syllables apart, so this result may be off. Try reading a little slower, with a tiny gap between words.",
  too_quiet: "That was too quiet to check. Try again a little closer to the microphone.",
  too_short: "I couldn't hear enough of your voice to check each syllable. Read the whole line slowly and clearly.",
};

/** "yes" once a Mandarin voice is found, "no" if the device lists voices but none are Mandarin. */
function useMandarinVoice(ttsLang: string): "unknown" | "yes" | "no" {
  const [state, setState] = useState<"unknown" | "yes" | "no">("unknown");
  useEffect(() => {
    if (typeof window === "undefined" || !window.speechSynthesis) {
      setState("no");
      return;
    }
    const prefix = ttsLang.slice(0, 2).toLowerCase();
    const check = () => {
      const voices = window.speechSynthesis.getVoices();
      if (voices.length === 0) return; // not loaded yet
      setState(voices.some((v) => v.lang.toLowerCase().replace("_", "-").startsWith(prefix)) ? "yes" : "no");
    };
    check();
    window.speechSynthesis.addEventListener("voiceschanged", check);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", check);
  }, [ttsLang]);
  return state;
}

export default function MandarinTonePanel({ text, ttsLang, expected, words, result }: Props) {
  const [slow, setSlow] = useState(false);
  const voice = useMandarinVoice(ttsLang);
  const rate = slow ? SLOW_RATE : NORMAL_RATE;
  const play = (t: string) => speak(t, ttsLang, rate);

  const byIndex = new Map<number, SyllableResult>();
  for (const s of result?.syllables ?? []) byIndex.set(s.index, s);
  const needsWork = (result?.syllables ?? []).filter(
    (s) => s.status === "wrong" || s.status === "close" || s.status === "unclear"
  );
  const zhWords = words.filter((w) => w.isZh);

  return (
    <div className="space-y-3">
      {/* Listen first */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => play(text)}
          className="text-xs font-medium px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
        >
          ▶ Hear the line
        </button>
        <div className="inline-flex rounded-full border border-gray-200 overflow-hidden text-xs" role="group" aria-label="Playback speed">
          <button
            type="button"
            onClick={() => setSlow(false)}
            aria-pressed={!slow}
            className={`px-2.5 py-1 ${!slow ? "bg-gray-800 text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
          >
            Normal
          </button>
          <button
            type="button"
            onClick={() => setSlow(true)}
            aria-pressed={slow}
            className={`px-2.5 py-1 ${slow ? "bg-gray-800 text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
          >
            Slow
          </button>
        </div>
      </div>
      {zhWords.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {zhWords.map((w, i) => (
            <button
              key={i}
              type="button"
              onClick={() => play(w.text)}
              title="Hear this word"
              className="text-sm px-2 py-0.5 rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
            >
              {w.text}
            </button>
          ))}
        </div>
      )}
      {voice === "no" && (
        <p className="text-xs text-gray-400">
          This device has no Mandarin voice installed, so playback may not work. The tone checker still works.
        </p>
      )}

      {/* Characters, colored after a try. Tap one to hear its word. */}
      {expected.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {expected.map((s) => {
            const r = byIndex.get(s.index);
            const cls = r ? STATUS_CLASS[r.status] : "text-gray-800 bg-white border-gray-200";
            return (
              <button
                key={s.index}
                type="button"
                onClick={() => play(wordAt(words, s.index, text))}
                title={r?.hint ?? "Hear this word"}
                className={`flex flex-col items-center min-w-[2.25rem] px-1 py-0.5 rounded border ${cls}`}
              >
                <span className="text-[10px] leading-tight opacity-80">{s.pinyin}</span>
                <span className="text-lg leading-tight">{s.char}</span>
              </button>
            );
          })}
        </div>
      )}

      {result?.warning && <p className="text-xs text-amber-600">{WARNING_TEXT[result.warning]}</p>}

      {needsWork.length > 0 && (
        <ul className="text-xs text-gray-600 space-y-0.5">
          {needsWork.map((s) => (
            <li key={s.index}>
              <span className="font-medium text-gray-800">
                {s.char} {s.pinyin}
              </span>
              {s.hint ? `: ${s.hint}` : ""}
            </li>
          ))}
          <li className="text-gray-400">Tap a colored character to hear its word, then try again.</li>
        </ul>
      )}

      {result && result.syllables.some((s) => s.contour) && (
        <div>
          <ToneChart syllables={result.syllables} />
          <p className="text-[10px] text-gray-400">Dashed: the ideal tone shape. Solid: your voice.</p>
        </div>
      )}

      <details className="text-[11px] text-gray-400">
        <summary className="cursor-pointer">About the tone check</summary>
        <p className="mt-1">
          Read the line aloud rather than singing it, since a melody hides the tones. The check listens to your pitch
          only, so it can&apos;t tell whether sounds like zh, sh or ü were right. Fast speech can blur syllables
          together, and background noise makes results less reliable. Unstressed (neutral tone) syllables aren&apos;t
          graded.
        </p>
      </details>
    </div>
  );
}
