package solver_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/solver"
)

type goldenSuite struct {
	SchemaVersion string       `json:"schemaVersion"`
	Cases         []goldenCase `json:"cases"`
}

type goldenCase struct {
	Name     string            `json:"name"`
	Input    model.SolveInput  `json:"input"`
	Expected model.SolveOutput `json:"expected"`
}

func TestGoldenSolverCases(t *testing.T) {
	t.Parallel()

	specPath := filepath.Join("..", "..", "..", "..", "specs", "magnetic-solver-cases.json")
	raw, err := os.ReadFile(specPath)
	if err != nil {
		t.Fatalf("read golden solver spec %s: %v", specPath, err)
	}

	var suite goldenSuite
	if err := json.Unmarshal(raw, &suite); err != nil {
		t.Fatalf("parse golden solver spec: %v", err)
	}
	if len(suite.Cases) == 0 {
		t.Fatal("golden solver spec must contain at least 1 test case")
	}

	for _, tc := range suite.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			t.Parallel()

			got, err := solver.Solve(tc.Input)
			if err != nil {
				t.Fatalf("Solve() unexpected error: %v", err)
			}

			if !reflect.DeepEqual(got, tc.Expected) {
				gotJSON, _ := json.MarshalIndent(got, "", "  ")
				wantJSON, _ := json.MarshalIndent(tc.Expected, "", "  ")
				t.Fatalf("Solve() mismatch:\ngot:\n%s\nwant:\n%s", string(gotJSON), string(wantJSON))
			}

			assertSolverInvariants(t, tc.Input, got)
		})
	}
}

func assertSolverInvariants(t *testing.T, in model.SolveInput, out model.SolveOutput) {
	t.Helper()

	// 1. Monotonic non-overlapping scheduled slices strictly inside [max(dayIn, playhead), dayOut].
	floor := in.DayInPointMin
	if in.PlayheadMin > floor {
		floor = in.PlayheadMin
	}
	prevEnd := floor
	for i, s := range out.ScheduledSlices {
		if s.EndMin-s.StartMin != s.DurationMin || s.DurationMin <= 0 {
			t.Fatalf("slice[%d] invalid duration: %+v", i, s)
		}
		if s.StartMin < prevEnd || s.EndMin > in.DayOutPointMin {
			t.Fatalf("slice[%d] violates bounds or overlaps previous slice: %+v (prevEnd=%d)", i, s, prevEnd)
		}
		prevEnd = s.EndMin

		// Verify zero intersection with buffered blocking anchors.
		for _, anc := range in.Anchors {
			if anc.IsAllDay || anc.IsTransparent || anc.Class == model.AnchorClassReferenceHeader {
				continue
			}
			effStart := anc.StartMin - anc.PreBufferMin
			effEnd := anc.EndMin + anc.PostBufferMin
			if s.StartMin < effEnd && s.EndMin > effStart {
				t.Fatalf("slice %+v overlaps buffered anchor %q [%d, %d)", s, anc.ID, effStart, effEnd)
			}
		}
	}

	// 2. Conservation of duration across scheduled slices + overflow pool.
	sumByClip := make(map[string]int64, len(in.Clips))
	for _, s := range out.ScheduledSlices {
		sumByClip[s.ClipID] += s.DurationMin
	}
	for _, ov := range out.OverflowPool {
		sumByClip[ov.ClipID] += ov.RemainingDurationMin
	}
	for _, clip := range in.Clips {
		if sumByClip[clip.ID] != clip.TargetDurationMin {
			t.Fatalf("duration conservation violated for clip %q: got %d, want %d", clip.ID, sumByClip[clip.ID], clip.TargetDurationMin)
		}
	}
}
