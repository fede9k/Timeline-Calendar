import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { type PackResult, packSubLanes, type SpanInput } from "../src/domain/trackLayout";

interface GoldenPackingSpec {
  readonly version: string;
  readonly cases: readonly {
    readonly name: string;
    readonly events: readonly SpanInput[];
    readonly expected: PackResult;
  }[];
}

describe("Cross-Language Multi-Track Sub-Lane Packing Golden Parity", () => {
  const raw = readFileSync(
    resolve(__dirname, "..", "..", "specs", "track-lane-packing-cases.json"),
    "utf-8",
  );
  const spec = JSON.parse(raw) as GoldenPackingSpec;

  for (const tc of spec.cases) {
    it(`matches golden packing vector: ${tc.name}`, () => {
      const actual = packSubLanes(tc.events);
      expect(actual).toEqual(tc.expected);
    });
  }
});
