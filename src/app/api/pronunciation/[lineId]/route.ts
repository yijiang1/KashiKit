import { NextRequest, NextResponse } from "next/server";
import { SchemaType, type ResponseSchema, type GenerationConfig } from "@google/generative-ai";
import { query, queryOne, run, uuid } from "@/lib/db";
import { geminiModel as model } from "@/lib/ai/client";
import { withRateLimitRetry } from "@/lib/ai/pipeline";
import { logApiUsage } from "@/lib/ai/usage-tracker";
import { getLanguageConfig, isLanguageId } from "@/lib/languages";
import { requireUser } from "@/lib/auth";
import { sanitizeToneResult } from "@/lib/tones/stored";
import type { ToneResult } from "@/lib/tones/types";
import type { PitchAttempt, PitchAttemptFeedback } from "@/types";

export const maxDuration = 60;

// ~6MB decoded — a short a-cappella line clip is nowhere near this; it's just
// a fail-fast guard against a runaway or mistagged recording before spending
// a Gemini call on it.
const MAX_BASE64_LENGTH = 8_000_000;

const FEEDBACK_SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    overallScore: { type: SchemaType.INTEGER },
    summary: { type: SchemaType.STRING },
    tips: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    wordNotes: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          word: { type: SchemaType.STRING },
          note: { type: SchemaType.STRING },
        },
        required: ["word", "note"],
      },
    },
  },
  required: ["overallScore", "summary", "tips", "wordNotes"],
};

type LineRow = {
  japanese_text: string;
  english_text: string;
  language: string;
};

type VocabRow = { word: string; furigana: string };

type AttemptRow = {
  id: string;
  created_at: string;
  score: number | null;
  feedback: string;
  tone_score: number | null;
  tone_detail: string | null;
};

const ATTEMPT_COLUMNS = "id, created_at, score, feedback, tone_score, tone_detail";

type RawFeedback = {
  overallScore: number;
  summary: string;
  tips: string[];
  wordNotes: { word: string; note: string }[];
};

function toAttempt(row: AttemptRow): PitchAttempt {
  let feedback: PitchAttemptFeedback;
  try {
    feedback = JSON.parse(row.feedback);
  } catch {
    feedback = { summary: "", tips: [], wordNotes: [] };
  }
  let tone: ToneResult | null = null;
  if (row.tone_detail) {
    try {
      tone = sanitizeToneResult(JSON.parse(row.tone_detail));
    } catch {
      tone = null;
    }
  }
  return { id: row.id, created_at: row.created_at, score: row.score, feedback, toneScore: row.tone_score, tone };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ lineId: string }> }) {
  // Keyed by lyric line; reads lyric_lines and returns AI feedback that can
  // quote the line. Gated with the rest of the lyric-bearing read endpoints.
  const gate = await requireUser();
  if (gate instanceof NextResponse) return gate;

  // Each learner sees only their own attempts.
  const { lineId } = await params;
  const rows = await query<AttemptRow>(
    `SELECT ${ATTEMPT_COLUMNS} FROM pitch_attempts WHERE lyric_line_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 20`,
    [lineId, gate.uid]
  );
  return NextResponse.json({ attempts: rows.map(toAttempt) });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ lineId: string }> }) {
  // Reads the lyric line into the AI prompt and writes a pitch_attempts row +
  // spends a Gemini call — require a session.
  const gate = await requireUser();
  if (gate instanceof NextResponse) return gate;

  const { lineId } = await params;
  const body = await req.json().catch(() => ({}));
  const audioBase64: unknown = body?.audioBase64;
  // Mandarin only: the tone result graded in the browser (free, no AI). Saved
  // with the attempt so the learner has a score to beat next time.
  const tone = sanitizeToneResult(body?.tone);

  if (typeof audioBase64 !== "string" || !audioBase64) {
    return NextResponse.json({ error: "Missing audioBase64" }, { status: 400 });
  }
  if (audioBase64.length > MAX_BASE64_LENGTH) {
    return NextResponse.json({ error: "Recording too large" }, { status: 400 });
  }

  const line = await queryOne<LineRow>(
    `SELECT ll.japanese_text, ll.english_text, s.language
     FROM lyric_lines ll
     JOIN lessons le ON ll.lesson_id = le.id
     JOIN songs s ON le.song_id = s.id
     WHERE ll.id = ?`,
    [lineId]
  );
  if (!line) {
    return NextResponse.json({ error: "Line not found" }, { status: 404 });
  }

  const language = isLanguageId(line.language) ? line.language : "ja";
  const langConfig = getLanguageConfig(language);

  const vocab = await query<VocabRow>("SELECT word, furigana FROM vocabulary WHERE lyric_line_id = ?", [lineId]);
  const readingHints = vocab
    .filter((v) => v.furigana)
    .map((v) => `${v.word} (${v.furigana})`)
    .join(", ");

  const prompt = `${langConfig.ai.pronunciationRules}

Target line (${langConfig.label}): "${line.japanese_text}"
${readingHints ? `Reference readings for key words: ${readingHints}` : ""}
English meaning: ${line.english_text}

The attached audio is a learner speaking or singing this line a cappella (the backing track was paused while recording). Assess ONLY pronunciation and tone/pitch-accent correctness — do not evaluate singing melody, rhythm, or musicality.`;

  let parsed: RawFeedback;
  let aiError: string | undefined;
  try {
    const result = await withRateLimitRetry(() =>
      model.generateContent({
        contents: [
          {
            role: "user",
            parts: [{ text: prompt }, { inlineData: { mimeType: "audio/wav", data: audioBase64 } }],
          },
        ],
        // Deliberately NOT fully disabling thinking here (unlike line
        // analysis, which is pure extraction) — judging pronunciation/tone
        // from audio is a genuine perceptual+linguistic judgment call. But
        // dynamic thinking with no cap was observed burning the *entire*
        // token budget on thoughtsTokenCount and truncating the JSON output
        // (finishReason MAX_TOKENS with the response cut off mid-string) —
        // maxOutputTokens caps thinking + output tokens together, not just
        // the visible response. Capping the thinking budget guarantees room
        // for the (small) JSON output regardless of how long the model wants
        // to deliberate.
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: FEEDBACK_SCHEMA,
          maxOutputTokens: 2048,
          thinkingConfig: { thinkingBudget: 512 },
        } as unknown as GenerationConfig,
      })
    );

    const usage = result.response.usageMetadata;
    if (usage) {
      await logApiUsage({
        prompt_tokens: usage.promptTokenCount ?? 0,
        completion_tokens: usage.candidatesTokenCount ?? 0,
        total_tokens: usage.totalTokenCount ?? 0,
        purpose: "pronunciation_feedback",
      });
    }

    parsed = JSON.parse(result.response.text());
  } catch (err) {
    console.error("Pronunciation analysis failed:", err);
    // Without a tone result there's nothing worth saving. With one, keep the
    // attempt (the tone score is still real) and just note the AI part failed.
    if (!tone) {
      return NextResponse.json({ error: "Analysis failed — please try again." }, { status: 502 });
    }
    parsed = { overallScore: NaN, summary: "", tips: [], wordNotes: [] };
    aiError = "AI feedback isn't available right now. Your tone result was still saved.";
  }

  const score = Number.isInteger(parsed.overallScore) ? Math.max(0, Math.min(100, parsed.overallScore)) : null;
  const feedback: PitchAttemptFeedback = {
    summary: parsed.summary ?? "",
    tips: Array.isArray(parsed.tips) ? parsed.tips : [],
    wordNotes: Array.isArray(parsed.wordNotes) ? parsed.wordNotes : [],
    ...(aiError ? { aiError } : {}),
  };

  const id = uuid();
  await run(
    "INSERT INTO pitch_attempts (id, lyric_line_id, user_id, score, feedback, tone_score, tone_detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, lineId, gate.uid, score, JSON.stringify(feedback), tone?.score ?? null, tone ? JSON.stringify(tone) : null]
  );
  const saved = await queryOne<AttemptRow>(`SELECT ${ATTEMPT_COLUMNS} FROM pitch_attempts WHERE id = ?`, [id]);

  return NextResponse.json(toAttempt(saved!));
}
