package solver

import (
	"fmt"
	"sort"

	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
)

type blockedInterval struct {
	startMin int64
	endMin   int64
}

// Solve computes the deterministic 1D Magnetic Storyline schedule in O(M log M + N + M) time with zero I/O.
func Solve(input model.SolveInput) (model.SolveOutput, error) {
	if input.DayOutPointMin <= input.DayInPointMin {
		return model.SolveOutput{}, model.ErrInvalidDayBounds
	}

	referenceIDs := make([]string, 0)
	rawObstacles := make([]blockedInterval, 0, len(input.Anchors))

	for _, anc := range input.Anchors {
		if anc.EndMin < anc.StartMin || anc.PreBufferMin < 0 || anc.PostBufferMin < 0 {
			return model.SolveOutput{}, fmt.Errorf("anchor %q: %w", anc.ID, model.ErrInvalidAnchorBounds)
		}
		if anc.IsAllDay || anc.IsTransparent || anc.Class == model.AnchorClassReferenceHeader {
			referenceIDs = append(referenceIDs, anc.ID)
			continue
		}
		effStart := anc.StartMin - anc.PreBufferMin
		effEnd := anc.EndMin + anc.PostBufferMin
		if effEnd > effStart {
			rawObstacles = append(rawObstacles, blockedInterval{
				startMin: effStart,
				endMin:   effEnd,
			})
		}
	}

	obstacles := mergeBlockedIntervals(rawObstacles)

	for _, clip := range input.Clips {
		if clip.TargetDurationMin <= 0 || clip.MinViableSliceMin < 1 || clip.EarliestStartMin < 0 {
			return model.SolveOutput{}, fmt.Errorf("clip %q: %w", clip.ID, model.ErrInvalidClipSpec)
		}
		if clip.SplitPolicy != model.SplitPolicyAutoSplit && clip.SplitPolicy != model.SplitPolicyJumpOver {
			return model.SolveOutput{}, fmt.Errorf("clip %q: %w", clip.ID, model.ErrInvalidClipSpec)
		}
	}

	cursor := input.DayInPointMin
	if input.PlayheadMin > cursor {
		cursor = input.PlayheadMin
	}

	scheduled := make([]model.ScheduledSlice, 0, len(input.Clips))
	overflow := make([]model.OverflowItem, 0)

	for _, clip := range input.Clips {
		if clip.EarliestStartMin > cursor {
			cursor = clip.EarliestStartMin
		}
		remaining := clip.TargetDurationMin
		sliceIndex := 0

		for remaining > 0 {
			cursor = advancePastObstacles(cursor, obstacles)

			if cursor >= input.DayOutPointMin {
				overflow = append(overflow, model.OverflowItem{
					ClipID:               clip.ID,
					RemainingDurationMin: remaining,
					HadPartialSchedule:   sliceIndex > 0,
				})
				cursor = input.DayOutPointMin
				break
			}

			nextObs, hasNextObs := findNextObstacleBefore(cursor, input.DayOutPointMin, obstacles)
			boundaryEnd := input.DayOutPointMin
			if hasNextObs {
				boundaryEnd = nextObs.startMin
			}

			gap := boundaryEnd - cursor

			if gap >= remaining {
				scheduled = append(scheduled, model.ScheduledSlice{
					ClipID:      clip.ID,
					SliceIndex:  sliceIndex,
					StartMin:    cursor,
					EndMin:      cursor + remaining,
					DurationMin: remaining,
				})
				cursor += remaining
				break
			}

			canSplit := clip.SplitPolicy == model.SplitPolicyAutoSplit &&
				gap >= clip.MinViableSliceMin &&
				(remaining-gap) >= clip.MinViableSliceMin

			if canSplit {
				scheduled = append(scheduled, model.ScheduledSlice{
					ClipID:      clip.ID,
					SliceIndex:  sliceIndex,
					StartMin:    cursor,
					EndMin:      cursor + gap,
					DurationMin: gap,
				})
				sliceIndex++
				remaining -= gap
				if hasNextObs {
					cursor = nextObs.endMin
				} else {
					cursor = input.DayOutPointMin
				}
				continue
			}

			if hasNextObs {
				cursor = nextObs.endMin
			} else {
				cursor = input.DayOutPointMin
			}
		}
	}

	return model.SolveOutput{
		ReferenceHeaderIDs: referenceIDs,
		ScheduledSlices:    scheduled,
		OverflowPool:       overflow,
	}, nil
}

func mergeBlockedIntervals(intervals []blockedInterval) []blockedInterval {
	if len(intervals) == 0 {
		return nil
	}
	sorted := make([]blockedInterval, len(intervals))
	copy(sorted, intervals)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].startMin != sorted[j].startMin {
			return sorted[i].startMin < sorted[j].startMin
		}
		return sorted[i].endMin < sorted[j].endMin
	})

	merged := make([]blockedInterval, 0, len(sorted))
	curr := sorted[0]
	for _, next := range sorted[1:] {
		if next.startMin <= curr.endMin {
			if next.endMin > curr.endMin {
				curr.endMin = next.endMin
			}
		} else {
			merged = append(merged, curr)
			curr = next
		}
	}
	merged = append(merged, curr)
	return merged
}

func advancePastObstacles(cursor int64, obstacles []blockedInterval) int64 {
	for _, obs := range obstacles {
		if obs.endMin <= cursor {
			continue
		}
		if obs.startMin <= cursor && cursor < obs.endMin {
			cursor = obs.endMin
			continue
		}
		if obs.startMin > cursor {
			break
		}
	}
	return cursor
}

func findNextObstacleBefore(cursor int64, limit int64, obstacles []blockedInterval) (blockedInterval, bool) {
	for _, obs := range obstacles {
		if obs.startMin > cursor {
			if obs.startMin < limit {
				return obs, true
			}
			return blockedInterval{}, false
		}
	}
	return blockedInterval{}, false
}
