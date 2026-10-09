import {
  sortBands,
  validateBands,
  type BandIssue,
  type Parameter,
  type RiskLevel,
  type ThresholdBand,
} from '@/shared/risk';

/** Editable band: numbers stay strings while typing; '' means open-ended. */
export interface DraftBand {
  key: string;
  risk_level: RiskLevel;
  min: string;
  max: string;
}

let nextKey = 0;
const newKey = () => `b${++nextKey}`;

export function toDraft(bands: readonly ThresholdBand[], parameter: Parameter): DraftBand[] {
  return sortBands(bands.filter((b) => b.parameter === parameter)).map((b) => ({
    key: newKey(),
    risk_level: b.risk_level,
    min: b.min_value === null ? '' : String(b.min_value),
    max: b.max_value === null ? '' : String(b.max_value),
  }));
}

export function emptyDraft(level: RiskLevel = 'high'): DraftBand {
  return { key: newKey(), risk_level: level, min: '', max: '' };
}

const parse = (s: string): number | null | 'bad' => {
  const v = s.trim();
  if (v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : 'bad';
};

export interface DraftResult {
  bands: ThresholdBand[];
  issues: BandIssue[];
}

/**
 * Convert the draft to bands and validate it with the SAME rules the server
 * enforces (replace_thresholds). Issue indexes refer to the draft order.
 */
export function checkDraft(parameter: Parameter, draft: DraftBand[]): DraftResult {
  const issues: BandIssue[] = [];
  const bands: ThresholdBand[] = draft.map((d, i) => {
    const min = parse(d.min);
    const max = parse(d.max);
    if (min === 'bad' || max === 'bad') issues.push({ index: i, message: 'Enter numbers only' });
    return {
      parameter,
      risk_level: d.risk_level,
      min_value: min === 'bad' ? null : min,
      max_value: max === 'bad' ? null : max,
    };
  });
  if (issues.length) return { bands, issues };

  // validateBands reports indexes in sorted order; map them back to draft rows.
  const sorted = sortBands(bands);
  const toDraftIndex = (i: number | null) => (i === null ? null : bands.indexOf(sorted[i]));
  return {
    bands,
    issues: validateBands(parameter, bands).map((iss) => ({ ...iss, index: toDraftIndex(iss.index) })),
  };
}
