export interface DurationObservation {
  readonly taskId: string;
  readonly title: string;
  readonly plannedDurationMin: number;
  readonly actualDurationMin: number;
}

export interface DurationMirrorEstimate {
  readonly matchedObservationCount: number;
  readonly observedAverageMin: number;
  readonly matchedKeywords: readonly string[];
  readonly advisoryText: string;
}

const IGNORED_KEYWORDS: ReadonlySet<string> = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "that",
  "this",
  "slice",
  "initiation",
  "del",
  "della",
  "dei",
  "degli",
  "delle",
  "con",
  "per",
  "tra",
  "fra",
  "nel",
  "nella",
  "sul",
  "sulla",
  "che",
  "non",
  "una",
  "uno",
  "gli",
  "micro",
  "taglio",
  "avvio",
]);

export function extractNormalizedKeywords(title: string): string[] {
  const rawTokens = title.toLowerCase().split(/[^a-zàèéìíîòóùú0-9]+/i);
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const token of rawTokens) {
    if (token.length < 3 || IGNORED_KEYWORDS.has(token) || seen.has(token)) {
      continue;
    }
    seen.add(token);
    unique.push(token);
  }
  return unique;
}

export function computeDurationMirrorEstimate(
  draftTitle: string,
  observations: readonly DurationObservation[],
): DurationMirrorEstimate | undefined {
  if (observations.length === 0) {
    return undefined;
  }

  const draftKeywords = extractNormalizedKeywords(draftTitle);
  if (draftKeywords.length === 0) {
    return undefined;
  }

  const draftKeywordSet = new Set(draftKeywords);
  const matchedKeywordsSet = new Set<string>();
  let totalActualMin = 0;
  let matchedCount = 0;

  for (const obs of observations) {
    if (!Number.isFinite(obs.actualDurationMin) || obs.actualDurationMin <= 0) {
      continue;
    }
    const obsKeywords = extractNormalizedKeywords(obs.title);
    let hasOverlap = false;
    for (const kw of obsKeywords) {
      if (draftKeywordSet.has(kw)) {
        hasOverlap = true;
        matchedKeywordsSet.add(kw);
      }
    }
    if (hasOverlap) {
      totalActualMin += obs.actualDurationMin;
      matchedCount += 1;
    }
  }

  if (matchedCount === 0) {
    return undefined;
  }

  const observedAverageMin = Math.max(1, Math.round(totalActualMin / matchedCount));
  const matchedKeywords = Array.from(matchedKeywordsSet);

  return {
    matchedObservationCount: matchedCount,
    observedAverageMin,
    matchedKeywords,
    advisoryText: `Durata media osservata per blocchi simili: ~${observedAverageMin}m`,
  };
}

export function getDurationMirrorHint(
  draftTitle: string,
  observations: readonly DurationObservation[],
): string | undefined {
  return computeDurationMirrorEstimate(draftTitle, observations)?.advisoryText;
}
