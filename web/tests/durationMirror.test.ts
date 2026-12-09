import { describe, expect, it } from "vitest";
import {
  computeDurationMirrorEstimate,
  type DurationObservation,
  extractNormalizedKeywords,
  getDurationMirrorHint,
} from "../src/domain/durationMirror";

describe("Empirical Duration Mirror (Private Neutral Advisory Helper)", () => {
  const history: readonly DurationObservation[] = [
    {
      taskId: "t-1",
      title: "Schema Migration Verification",
      plannedDurationMin: 30,
      actualDurationMin: 40,
    },
    {
      taskId: "t-2",
      title: "PostgreSQL Migration Rollback Check",
      plannedDurationMin: 45,
      actualDurationMin: 60,
    },
    {
      taskId: "t-3",
      title: "Canvas Playhead Skimmer Polish",
      plannedDurationMin: 30,
      actualDurationMin: 35,
    },
  ];

  it("extracts unique lowercase keywords (>= 3 chars, including Italian accented chars) excluding trivial conjunctions", () => {
    expect(extractNormalizedKeywords("Scrivi la Migrazione & Attività per lo Schema!")).toEqual([
      "scrivi",
      "migrazione",
      "attività",
      "schema",
    ]);
  });

  it("computes rounded observed average and neutral Italian advisory string for matching title keywords", () => {
    const estimate = computeDurationMirrorEstimate("Draft Migration Script", history);
    expect(estimate).toEqual({
      matchedObservationCount: 2,
      observedAverageMin: 50, // (40 + 60) / 2 = 50
      matchedKeywords: ["migration"],
      advisoryText: "Durata media osservata per blocchi simili: ~50m",
    });

    expect(getDurationMirrorHint("Canvas Playhead Tuning", history)).toBe(
      "Durata media osservata per blocchi simili: ~35m",
    );

    expect(getDurationMirrorHint("Canvas Renderer Check", history)).toBe(
      "Durata media osservata per blocchi simili: ~48m",
    );
  });

  it("returns undefined when no keywords (>= 3 chars) overlap or history is empty", () => {
    expect(computeDurationMirrorEstimate("Go", history)).toBeUndefined();
    expect(computeDurationMirrorEstimate("Unrelated Documentation", history)).toBeUndefined();
    expect(computeDurationMirrorEstimate("Schema Migration", [])).toBeUndefined();
  });
});
