package model

import "errors"

// AnchorClass categorizes an RFC 5545 calendar entity inside the 1D Magnetic Timeline.
type AnchorClass string

const (
	AnchorClassReferenceHeader  AnchorClass = "REFERENCE_HEADER"
	AnchorClassHardLockedAnchor AnchorClass = "HARD_LOCKED_ANCHOR"
	AnchorClassSoftLockedAnchor AnchorClass = "SOFT_LOCKED_ANCHOR"
	AnchorClassMagneticClip     AnchorClass = "MAGNETIC_CLIP"
)

// SplitPolicy controls how a storyline clip behaves when encountering a blocking anchor.
type SplitPolicy string

const (
	SplitPolicyAutoSplit SplitPolicy = "AUTO_SPLIT"
	SplitPolicyJumpOver  SplitPolicy = "JUMP_OVER"
)

var (
	ErrHardLockedRippleForbidden = errors.New("automatic magnetic ripple is forbidden on HARD_LOCKED_ANCHOR items")
	ErrInvalidDayBounds          = errors.New("dayOutPointMin must be strictly greater than dayInPointMin")
	ErrInvalidAnchorBounds       = errors.New("anchor endMin must be >= startMin with non-negative J/L buffers")
	ErrInvalidClipSpec           = errors.New("clip must have positive targetDurationMin, minViableSliceMin >= 1, and valid splitPolicy")
)

// RFC5545ItemMeta captures the protocol-level attributes used for deterministic Zero-Tagging classification (ADR-03).
type RFC5545ItemMeta struct {
	ComponentType        string
	IsAllDay             bool
	Transp               string
	HasExternalAttendees bool
	SourceReadonly       bool
}

// ClassifyRFC5545Item deterministically maps an RFC 5545 item without user manual tagging.
func ClassifyRFC5545Item(meta RFC5545ItemMeta) AnchorClass {
	if meta.IsAllDay || meta.Transp == "TRANSPARENT" {
		return AnchorClassReferenceHeader
	}
	if meta.ComponentType == "VTODO" {
		return AnchorClassMagneticClip
	}
	if meta.HasExternalAttendees || meta.SourceReadonly {
		return AnchorClassHardLockedAnchor
	}
	return AnchorClassSoftLockedAnchor
}

// ValidateAutomaticRipple enforces the inviolable backend domain policy forbidding automatic ripple on external/read-only meetings.
func ValidateAutomaticRipple(class AnchorClass) error {
	if class == AnchorClassHardLockedAnchor {
		return ErrHardLockedRippleForbidden
	}
	return nil
}

// Anchor represents a time-bound item or reference event on a given day.
type Anchor struct {
	ID            string      `json:"id"`
	Class         AnchorClass `json:"class"`
	StartMin      int64       `json:"startMin"`
	EndMin        int64       `json:"endMin"`
	PreBufferMin  int64       `json:"preBufferMin"`
	PostBufferMin int64       `json:"postBufferMin"`
	IsAllDay      bool        `json:"isAllDay"`
	IsTransparent bool        `json:"isTransparent"`
}

// StorylineClip represents a flexible block ordered along the 1D Primary Magnetic Storyline.
type StorylineClip struct {
	ID                string      `json:"id"`
	TargetDurationMin int64       `json:"targetDurationMin"`
	MinViableSliceMin int64       `json:"minViableSliceMin"`
	SplitPolicy       SplitPolicy `json:"splitPolicy"`
	EarliestStartMin  int64       `json:"earliestStartMin,omitempty"`
}

// ScheduledSlice is a materialized time segment assigned to a storyline clip.
type ScheduledSlice struct {
	ClipID      string `json:"clipId"`
	SliceIndex  int    `json:"sliceIndex"`
	StartMin    int64  `json:"startMin"`
	EndMin      int64  `json:"endMin"`
	DurationMin int64  `json:"durationMin"`
}

// OverflowItem captures unscheduled duration returned non-punitively to the Overflow Pool past dayOutPointMin.
type OverflowItem struct {
	ClipID               string `json:"clipId"`
	RemainingDurationMin int64  `json:"remainingDurationMin"`
	HadPartialSchedule   bool   `json:"hadPartialSchedule"`
}

// SolveInput is the pure input contract for the 1D Magnetic Layout Solver.
type SolveInput struct {
	DayInPointMin  int64           `json:"dayInPointMin"`
	DayOutPointMin int64           `json:"dayOutPointMin"`
	PlayheadMin    int64           `json:"playheadMin"`
	Anchors        []Anchor        `json:"anchors"`
	Clips          []StorylineClip `json:"clips"`
}

// SolveOutput is the deterministic output produced by the 1D Magnetic Layout Solver.
type SolveOutput struct {
	ReferenceHeaderIDs []string         `json:"referenceHeaderIds"`
	ScheduledSlices    []ScheduledSlice `json:"scheduledSlices"`
	OverflowPool       []OverflowItem   `json:"overflowPool"`
}
