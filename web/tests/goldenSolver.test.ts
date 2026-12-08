import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type SolveInput,
  type SolveOutput,
  classifyRFC5545Item,
  solveTimeline,
  validateAutomaticRipple,
} from "../src/domain/solver";

interface GoldenSuite {
  readonly schemaVersion: string;
  readonly cases: readonly {
    readonly name: string;
    readonly input: SolveInput;
    readonly expected: SolveOutput;
  }[];
}

describe("1D Magnetic Layout Solver — Cross-Language Golden Parity", () => {
  const specPath = resolve(__dirname, "..", "..", "specs", "magnetic-solver-cases.json");
  const suite = JSON.parse(readFileSync(specPath, "utf-8")) as GoldenSuite;

  for (const tc of suite.cases) {
    it(`matches golden contract: ${tc.name}`, () => {
      const actual = solveTimeline(tc.input);
      expect(actual).toEqual(tc.expected);
    });
  }

  it("enforces RFC 5545 Zero-Tagging classification and Hard-Locked Anchor ripple guard", () => {
    const externalMeeting = classifyRFC5545Item({
      componentType: "VEVENT",
      isAllDay: false,
      transp: "OPAQUE",
      hasExternalAttendees: true,
      sourceReadonly: false,
    });
    expect(externalMeeting).toBe("HARD_LOCKED_ANCHOR");
    expect(() => validateAutomaticRipple(externalMeeting)).toThrow(/forbidden/);
  });
});
