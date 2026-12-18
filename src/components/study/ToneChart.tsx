import { idealContour } from "@/lib/tones/grade";
import type { SyllableResult } from "@/lib/tones/types";

interface Props {
  syllables: SyllableResult[];
}

const SLOT = 44;
const HEIGHT = 96;
const TOP = 8;
const PLOT = 60; // plot height; pinyin labels go below
const LABEL_Y = TOP + PLOT + 20;

export const STATUS_STROKE: Record<SyllableResult["status"], string> = {
  correct: "#16a34a",
  close: "#d97706",
  wrong: "#dc2626",
  neutral: "#9ca3af",
  unclear: "#9ca3af",
};

/**
 * One slot per syllable: the ideal tone shape (dashed) with the learner's own
 * pitch drawn over it, both on the learner's own 0 (low) – 1 (high) range.
 */
export default function ToneChart({ syllables }: Props) {
  const width = Math.max(1, syllables.length) * SLOT;
  const y = (v: number) => TOP + (1 - Math.min(1.1, Math.max(-0.1, v))) * PLOT;

  const path = (values: number[], slot: number) =>
    values
      .map((v, i) => {
        const x = slot * SLOT + 6 + (i / Math.max(1, values.length - 1)) * (SLOT - 12);
        return `${x.toFixed(1)},${y(v).toFixed(1)}`;
      })
      .join(" ");

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`}
        width={width}
        height={HEIGHT}
        className="max-w-none"
        role="img"
        aria-label="Your pitch for each syllable, drawn over the ideal tone shape"
      >
        <line x1={0} x2={width} y1={y(1)} y2={y(1)} stroke="#f3f4f6" />
        <line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke="#f3f4f6" />
        {syllables.map((s, i) => {
          const ideal = idealContour(s.tone, s.halfThird);
          return (
            <g key={i}>
              {i > 0 && <line x1={i * SLOT} x2={i * SLOT} y1={TOP} y2={TOP + PLOT} stroke="#f3f4f6" />}
              {ideal && (
                <polyline
                  points={path(ideal, i)}
                  fill="none"
                  stroke="#c7d2fe"
                  strokeWidth={4}
                  strokeDasharray="4 3"
                  strokeLinecap="round"
                />
              )}
              {s.contour && s.contour.length > 1 && (
                <polyline
                  points={path(s.contour, i)}
                  fill="none"
                  stroke={STATUS_STROKE[s.status]}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              <text x={i * SLOT + SLOT / 2} y={LABEL_Y} textAnchor="middle" fontSize={11} fill="#6b7280">
                {s.pinyin}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
