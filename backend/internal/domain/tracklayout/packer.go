package tracklayout

import "sort"

// SpanInput represents a calendar event interval on a single track prior to sub-lane allocation.
type SpanInput struct {
	ID       string `json:"id"`
	TrackID  string `json:"trackId"`
	StartMin int64  `json:"startMin"`
	EndMin   int64  `json:"endMin"`
	IsAllDay bool   `json:"isAllDay"`
}

// Placement assigns a deterministic 0-based vertical sub-lane within a horizontal calendar track.
type Placement struct {
	ID      string `json:"id"`
	SubLane int    `json:"subLane"`
}

// PackResult describes the allocated sub-lanes and total vertical sub-lane height count (minimum 1).
type PackResult struct {
	LaneCount  int         `json:"laneCount"`
	Placements []Placement `json:"placements"`
}

// PackSubLanes deterministically assigns non-overlapping vertical sub-lanes to horizontal calendar events.
// Events keep their exact fixed start/end timestamps (100% Google Calendar time fidelity on an FCPX multi-track layout).
func PackSubLanes(events []SpanInput) PackResult {
	if len(events) == 0 {
		return PackResult{
			LaneCount:  1,
			Placements: []Placement{},
		}
	}

	sorted := make([]SpanInput, len(events))
	copy(sorted, events)
	sort.Slice(sorted, func(i, j int) bool {
		a, b := sorted[i], sorted[j]
		if a.StartMin != b.StartMin {
			return a.StartMin < b.StartMin
		}
		durA := effectiveDuration(a)
		durB := effectiveDuration(b)
		if durA != durB {
			return durA > durB
		}
		return a.ID < b.ID
	})

	laneEnds := make([]int64, 0, 4)
	placements := make([]Placement, 0, len(sorted))

	for _, ev := range sorted {
		effEnd := ev.StartMin + effectiveDuration(ev)
		assigned := -1
		for idx, endMin := range laneEnds {
			if endMin <= ev.StartMin {
				assigned = idx
				laneEnds[idx] = effEnd
				break
			}
		}
		if assigned == -1 {
			assigned = len(laneEnds)
			laneEnds = append(laneEnds, effEnd)
		}
		placements = append(placements, Placement{
			ID:      ev.ID,
			SubLane: assigned,
		})
	}

	laneCount := len(laneEnds)
	if laneCount < 1 {
		laneCount = 1
	}
	return PackResult{
		LaneCount:  laneCount,
		Placements: placements,
	}
}

func effectiveDuration(ev SpanInput) int64 {
	dur := ev.EndMin - ev.StartMin
	if dur < 1 {
		return 1
	}
	return dur
}
