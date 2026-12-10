package ports

import "context"

// CalendarMutationType enumerates idempotent multi-track calendar mutations.
type CalendarMutationType string

const (
	CalendarMutationBatchSeed       CalendarMutationType = "BATCH_SEED"
	CalendarMutationUpsertTrack     CalendarMutationType = "UPSERT_TRACK"
	CalendarMutationDeleteTrack     CalendarMutationType = "DELETE_TRACK"
	CalendarMutationUpsertEvent     CalendarMutationType = "UPSERT_EVENT"
	CalendarMutationDeleteEvent     CalendarMutationType = "DELETE_EVENT"
	CalendarMutationSplitEvent      CalendarMutationType = "SPLIT_EVENT"
	CalendarMutationReplaceSnapshot CalendarMutationType = "REPLACE_SNAPSHOT"
)

// CalendarTrackDTO represents a decrypted tenant-scoped horizontal calendar track.
type CalendarTrackDTO struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Color      string `json:"color"`
	Visible    bool   `json:"visible"`
	SortOrder  int    `json:"sortOrder"`
	IsReadonly bool   `json:"isReadonly,omitempty"`
}

// CalendarEventDTO represents a decrypted tenant-scoped fixed-time calendar event.
type CalendarEventDTO struct {
	ID             string   `json:"id"`
	UID            string   `json:"uid"`
	TrackID        string   `json:"trackId"`
	Title          string   `json:"title"`
	StartMin       int64    `json:"startMin"`
	EndMin         int64    `json:"endMin"`
	IsAllDay       bool     `json:"isAllDay"`
	Location       string   `json:"location"`
	Description    string   `json:"description"`
	Recurrence     string   `json:"recurrence"`
	Attendees      []string `json:"attendees"`
	SourceReadonly bool     `json:"sourceReadonly,omitempty"`
}

// CalendarMutation carries an idempotent multi-track calendar mutation command.
type CalendarMutation struct {
	MutationID string               `json:"mutationId"`
	Type       CalendarMutationType `json:"type"`
	Track      *CalendarTrackDTO    `json:"track,omitempty"`
	TrackID    string               `json:"trackId,omitempty"`
	Event      *CalendarEventDTO    `json:"event,omitempty"`
	EventID    string               `json:"eventId,omitempty"`
	CutMin     int64                `json:"cutMin,omitempty"`
	SecondID   string               `json:"secondId,omitempty"`
	Tracks     []CalendarTrackDTO   `json:"tracks,omitempty"`
	Events     []CalendarEventDTO   `json:"events,omitempty"`
}

// CalendarSnapshot is the decrypted multi-track calendar projection for a tenant.
type CalendarSnapshot struct {
	Revision         int64              `json:"revision"`
	IdempotentReplay bool               `json:"idempotentReplay"`
	Tracks           []CalendarTrackDTO `json:"tracks"`
	Events           []CalendarEventDTO `json:"events"`
}

// CalendarStore defines the encrypted multi-track horizontal calendar port.
type CalendarStore interface {
	GetCalendar(ctx context.Context, tenantID string) (CalendarSnapshot, error)
	ApplyMutation(ctx context.Context, tenantID string, mut CalendarMutation) (CalendarSnapshot, error)
	EraseTenant(ctx context.Context, tenantID string) error
}
