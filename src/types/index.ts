import type { ToneResult } from "@/lib/tones/types";

import type { LanguageId } from "@/lib/languages";

export type Song = {
  id: string;
  title: string;
  title_en: string | null;
  artist: string;
  youtube_id: string;
  total_days: number;
  created_at: string;
  difficulty: number | null;
  difficulty_reason: string | null;
  language: LanguageId;
  user_id: string | null;
  /** Populated only where the songs query LEFT JOINs users. */
  owner_username?: string | null;
};

export type Lesson = {
  id: string;
  song_id: string;
  day_number: number;
};

export type Vocabulary = {
  id: string;
  lyric_line_id: string;
  word: string;
  furigana: string;
  english_meaning: string;
  grammar_notes: string;
  part_of_speech: string; // noun, verb, adjective, adverb, expression, other
  example_sentence: string;
  example_sentence_english: string;
};

export type GrammarPoint = {
  id: string;
  lyric_line_id: string;
  structure: string;
  explanation: string;
  example_sentence_jp: string;
  example_sentence_en: string;
};

export type PitchAttemptFeedback = {
  summary: string;
  tips: string[];
  wordNotes: Array<{ word: string; note: string }>;
  /** Set when the AI feedback couldn't be produced but the attempt was still saved (e.g. with a tone result). */
  aiError?: string;
};

export type PitchAttempt = {
  id: string;
  created_at: string;
  /** Gemini's overall pronunciation score. */
  score: number | null;
  feedback: PitchAttemptFeedback;
  /** Free pitch-based Mandarin tone score (src/lib/tones); null for Japanese. */
  toneScore: number | null;
  tone: ToneResult | null;
};

export type LyricLine = {
  id: string;
  lesson_id: string;
  start_time: number;
  end_time: number;
  japanese_text: string;
  english_text: string;
  natural_translation: string;
  trim: number;
  vocabulary: Vocabulary[];
  grammar_points?: GrammarPoint[];
};

export type AILineResult = {
  line_analysis: {
    literal_translation: string;
    natural_translation: string;
  };
  vocabulary: Array<{
    word: string;
    furigana: string;
    english_meaning: string;
    part_of_speech: string;
    grammar_notes: string; // populated from the dictionary cache, not the LLM
    example_sentence: string;
    example_sentence_english: string;
  }>;
  grammar_points: Array<{
    structure: string;
    explanation: string;
    example_sentence_jp: string;
    example_sentence_en: string;
  }>;
};

export type ImportPayload = {
  youtubeUrl: string;
  lrcContent: string;
  title: string;
  title_en?: string;
  artist: string;
  dayCount: number;
  translations?: string[]; // parallel to LRC lines, from YouTube EN captions
  language: LanguageId;
};

// Lyrics Editor types
export type EditorLine = LyricLine & {
  _status?: "modified" | "added";
};

export type EditorLesson = Lesson & {
  lines: EditorLine[];
};

export type EditorSongData = {
  song: Song;
  lessons: EditorLesson[];
};

export type EditorSavePayload = {
  updates: Array<{
    id: string;
    lesson_id?: string;
    japanese_text?: string;
    english_text?: string;
    start_time?: number;
    end_time?: number;
  }>;
  deletes: string[];
  additions: Array<{
    id: string;
    lesson_id: string;
    start_time: number;
    end_time: number;
    japanese_text: string;
    english_text: string;
  }>;
  vocabMoves?: Array<{
    targetLineId: string;
    sourceLineIds: string[];
  }>;
};
