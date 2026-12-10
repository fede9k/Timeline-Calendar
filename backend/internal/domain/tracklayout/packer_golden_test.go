package tracklayout_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/tracklayout"
)

type goldenPackingFile struct {
	Version string              `json:"version"`
	Cases   []goldenPackingCase `json:"cases"`
}

type goldenPackingCase struct {
	Name     string                  `json:"name"`
	Events   []tracklayout.SpanInput `json:"events"`
	Expected tracklayout.PackResult  `json:"expected"`
}

func TestGoldenTrackSubLanePacking(t *testing.T) {
	t.Parallel()

	specPath := filepath.Join("..", "..", "..", "..", "specs", "track-lane-packing-cases.json")
	raw, err := os.ReadFile(specPath)
	if err != nil {
		t.Fatalf("read golden spec %s: %v", specPath, err)
	}

	var spec goldenPackingFile
	if err := json.Unmarshal(raw, &spec); err != nil {
		t.Fatalf("parse golden spec: %v", err)
	}
	if len(spec.Cases) == 0 {
		t.Fatal("expected non-empty golden track-lane-packing cases")
	}

	for _, tc := range spec.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			t.Parallel()
			got := tracklayout.PackSubLanes(tc.Events)
			if !reflect.DeepEqual(got, tc.Expected) {
				t.Fatalf("PackSubLanes(%s) mismatch:\ngot:  %+v\nwant: %+v", tc.Name, got, tc.Expected)
			}
		})
	}
}
