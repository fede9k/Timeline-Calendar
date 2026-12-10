package calendarstore

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"sync"

	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

const (
	tableCalendarTracks = "calendar_tracks"
	tableCalendarEvents = "calendar_events"

	maxIDBytes          = 128
	maxTitleBytes       = 512
	maxLocationBytes    = 512
	maxDescriptionBytes = 8192
	maxAttendeesCount   = 128
	maxTracksPerTenant  = 64
	maxEventsPerTenant  = 5000

	minAllowedEpochMin = -50_000_000 // ~100 years before 1970
	maxAllowedEpochMin = 150_000_000 // ~285 years after 1970
)

var hexColorPattern = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)

type trackPII struct {
	Name string `json:"name"`
}

type eventPII struct {
	Title       string   `json:"title"`
	Location    string   `json:"location"`
	Description string   `json:"description"`
	Attendees   []string `json:"attendees"`
}

type storedTrack struct {
	id           string
	recordID     string
	color        string
	visible      bool
	sortOrder    int
	isReadonly   bool
	piiContainer ports.EncryptedContainer
}

type storedEvent struct {
	id             string
	recordID       string
	uid            string
	trackID        string
	startMin       int64
	endMin         int64
	isAllDay       bool
	recurrence     string
	sourceReadonly bool
	piiContainer   ports.EncryptedContainer
}

type tenantCalendar struct {
	revision         int64
	tracks           []storedTrack
	events           []storedEvent
	appliedMutations map[string]struct{}
}

// Store implements ports.CalendarStore with per-tenant AES-256-GCM + canonical AAD encryption at rest.
// Zero plaintext PII (track names, event titles, locations, descriptions, attendees) is retained in Go structs.
type Store struct {
	mu      sync.Mutex
	cipher  ports.EnvelopeCipher
	tenants map[string]*tenantCalendar
}

// NewStore creates an encrypted multi-track horizontal calendar store.
func NewStore(cipher ports.EnvelopeCipher) *Store {
	if cipher == nil {
		panic("calendarstore.NewStore: nil EnvelopeCipher")
	}
	return &Store{
		cipher:  cipher,
		tenants: make(map[string]*tenantCalendar),
	}
}

// GetCalendar decrypts and returns the tenant's multi-track calendar snapshot.
func (s *Store) GetCalendar(ctx context.Context, tenantID string) (ports.CalendarSnapshot, error) {
	if err := ctx.Err(); err != nil {
		return ports.CalendarSnapshot{}, err
	}
	if strings.TrimSpace(tenantID) == "" {
		return ports.CalendarSnapshot{}, ports.ErrInvalidCommand
	}

	// Probe cipher key liveness so shredded tenants fail closed with ErrTenantKeyShredded (HTTP 410 Gone).
	probeAAD := ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableCalendarTracks,
		RecordID: "probe-liveness",
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}
	if _, err := s.cipher.SealRecord(ctx, probeAAD, []byte("{}")); err != nil {
		return ports.CalendarSnapshot{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	tc, ok := s.tenants[tenantID]
	if !ok {
		return ports.CalendarSnapshot{
			Revision: 0,
			Tracks:   []ports.CalendarTrackDTO{},
			Events:   []ports.CalendarEventDTO{},
		}, nil
	}
	return s.projectSnapshotLocked(ctx, tenantID, tc, false)
}

// ApplyMutation validates, encrypts, and applies an idempotent multi-track calendar mutation.
func (s *Store) ApplyMutation(ctx context.Context, tenantID string, mut ports.CalendarMutation) (ports.CalendarSnapshot, error) {
	if err := ctx.Err(); err != nil {
		return ports.CalendarSnapshot{}, err
	}
	mutID := strings.TrimSpace(mut.MutationID)
	if strings.TrimSpace(tenantID) == "" || mutID == "" || len(mutID) > maxIDBytes {
		return ports.CalendarSnapshot{}, ports.ErrInvalidCommand
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	tc, exists := s.tenants[tenantID]
	if !exists {
		tc = &tenantCalendar{
			revision:         0,
			tracks:           make([]storedTrack, 0, 4),
			events:           make([]storedEvent, 0, 32),
			appliedMutations: make(map[string]struct{}),
		}
	}

	if _, already := tc.appliedMutations[mutID]; already {
		return s.projectSnapshotLocked(ctx, tenantID, tc, true)
	}

	switch mut.Type {
	case ports.CalendarMutationBatchSeed:
		if len(tc.tracks) == 0 && len(tc.events) == 0 {
			if err := s.replaceAllLocked(ctx, tenantID, tc, mut.Tracks, mut.Events); err != nil {
				return ports.CalendarSnapshot{}, err
			}
		}
	case ports.CalendarMutationReplaceSnapshot:
		if err := s.replaceAllLocked(ctx, tenantID, tc, mut.Tracks, mut.Events); err != nil {
			return ports.CalendarSnapshot{}, err
		}
	case ports.CalendarMutationUpsertTrack:
		if mut.Track == nil {
			return ports.CalendarSnapshot{}, ports.ErrInvalidCommand
		}
		if err := s.upsertTrackLocked(ctx, tenantID, tc, *mut.Track); err != nil {
			return ports.CalendarSnapshot{}, err
		}
	case ports.CalendarMutationDeleteTrack:
		if err := s.deleteTrackLocked(tc, mut.TrackID); err != nil {
			return ports.CalendarSnapshot{}, err
		}
	case ports.CalendarMutationUpsertEvent:
		if mut.Event == nil {
			return ports.CalendarSnapshot{}, ports.ErrInvalidCommand
		}
		if err := s.upsertEventLocked(ctx, tenantID, tc, *mut.Event); err != nil {
			return ports.CalendarSnapshot{}, err
		}
	case ports.CalendarMutationDeleteEvent:
		if err := s.deleteEventLocked(tc, mut.EventID); err != nil {
			return ports.CalendarSnapshot{}, err
		}
	case ports.CalendarMutationSplitEvent:
		if err := s.splitEventLocked(ctx, tenantID, tc, mut.EventID, mut.CutMin, mut.SecondID); err != nil {
			return ports.CalendarSnapshot{}, err
		}
	default:
		return ports.CalendarSnapshot{}, fmt.Errorf("%w: unknown calendar mutation %q", ports.ErrInvalidCommand, mut.Type)
	}

	if !exists {
		s.tenants[tenantID] = tc
	}
	tc.appliedMutations[mutID] = struct{}{}
	tc.revision++
	return s.projectSnapshotLocked(ctx, tenantID, tc, false)
}

// EraseTenant removes all in-memory encrypted containers for tenantID during GDPR Art. 17 erasure.
func (s *Store) EraseTenant(ctx context.Context, tenantID string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	s.mu.Lock()
	delete(s.tenants, tenantID)
	s.mu.Unlock()
	return nil
}

// InspectRawContainersForAudit returns copies of all encrypted containers for security unit tests.
func (s *Store) InspectRawContainersForAudit(tenantID string) []ports.SealedRecordSnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()

	tc, ok := s.tenants[tenantID]
	if !ok {
		return nil
	}
	out := make([]ports.SealedRecordSnapshot, 0, len(tc.tracks)+len(tc.events))
	for _, tr := range tc.tracks {
		out = append(out, ports.SealedRecordSnapshot{
			AAD: ports.RecordAAD{
				TenantID: tenantID,
				Table:    tableCalendarTracks,
				RecordID: tr.recordID,
				Scheme:   tr.piiContainer.Scheme,
			},
			Container: cloneContainer(tr.piiContainer),
		})
	}
	for _, ev := range tc.events {
		out = append(out, ports.SealedRecordSnapshot{
			AAD: ports.RecordAAD{
				TenantID: tenantID,
				Table:    tableCalendarEvents,
				RecordID: ev.recordID,
				Scheme:   ev.piiContainer.Scheme,
			},
			Container: cloneContainer(ev.piiContainer),
		})
	}
	return out
}

func (s *Store) replaceAllLocked(
	ctx context.Context,
	tenantID string,
	tc *tenantCalendar,
	tracks []ports.CalendarTrackDTO,
	events []ports.CalendarEventDTO,
) error {
	if len(tracks) == 0 || len(tracks) > maxTracksPerTenant || len(events) > maxEventsPerTenant {
		return ports.ErrInvalidCommand
	}

	nextTracks := make([]storedTrack, 0, len(tracks))
	trackSet := make(map[string]struct{}, len(tracks))

	for i, dto := range tracks {
		st, err := s.buildStoredTrackLocked(ctx, tenantID, dto, i)
		if err != nil {
			return err
		}
		if _, dup := trackSet[st.id]; dup {
			return ports.ErrDuplicateItemID
		}
		trackSet[st.id] = struct{}{}
		nextTracks = append(nextTracks, st)
	}

	nextEvents := make([]storedEvent, 0, len(events))
	eventSet := make(map[string]struct{}, len(events))

	for _, dto := range events {
		if _, ok := trackSet[strings.TrimSpace(dto.TrackID)]; !ok {
			return ports.ErrInvalidCommand
		}
		se, err := s.buildStoredEventLocked(ctx, tenantID, dto)
		if err != nil {
			return err
		}
		if _, dup := eventSet[se.id]; dup {
			return ports.ErrDuplicateItemID
		}
		eventSet[se.id] = struct{}{}
		nextEvents = append(nextEvents, se)
	}

	tc.tracks = nextTracks
	tc.events = nextEvents
	return nil
}

func (s *Store) upsertTrackLocked(ctx context.Context, tenantID string, tc *tenantCalendar, dto ports.CalendarTrackDTO) error {
	st, err := s.buildStoredTrackLocked(ctx, tenantID, dto, len(tc.tracks))
	if err != nil {
		return err
	}
	for i := range tc.tracks {
		if tc.tracks[i].id == st.id {
			tc.tracks[i] = st
			return nil
		}
	}
	if len(tc.tracks) >= maxTracksPerTenant {
		return ports.ErrInvalidCommand
	}
	tc.tracks = append(tc.tracks, st)
	return nil
}

func (s *Store) deleteTrackLocked(tc *tenantCalendar, rawTrackID string) error {
	trackID := strings.TrimSpace(rawTrackID)
	if trackID == "" || len(tc.tracks) <= 1 {
		return ports.ErrInvalidCommand
	}
	nextTracks := make([]storedTrack, 0, len(tc.tracks))
	found := false
	for _, tr := range tc.tracks {
		if tr.id == trackID {
			found = true
			continue
		}
		nextTracks = append(nextTracks, tr)
	}
	if !found {
		return ports.ErrItemNotFound
	}
	nextEvents := make([]storedEvent, 0, len(tc.events))
	for _, ev := range tc.events {
		if ev.trackID != trackID {
			nextEvents = append(nextEvents, ev)
		}
	}
	tc.tracks = nextTracks
	tc.events = nextEvents
	return nil
}

func (s *Store) upsertEventLocked(ctx context.Context, tenantID string, tc *tenantCalendar, dto ports.CalendarEventDTO) error {
	trackFound := false
	for _, tr := range tc.tracks {
		if tr.id == strings.TrimSpace(dto.TrackID) {
			trackFound = true
			break
		}
	}
	if !trackFound {
		return ports.ErrInvalidCommand
	}
	se, err := s.buildStoredEventLocked(ctx, tenantID, dto)
	if err != nil {
		return err
	}
	for i := range tc.events {
		if tc.events[i].id == se.id {
			tc.events[i] = se
			return nil
		}
	}
	if len(tc.events) >= maxEventsPerTenant {
		return ports.ErrInvalidCommand
	}
	tc.events = append(tc.events, se)
	return nil
}

func (s *Store) deleteEventLocked(tc *tenantCalendar, rawEventID string) error {
	eventID := strings.TrimSpace(rawEventID)
	if eventID == "" {
		return ports.ErrInvalidCommand
	}
	next := make([]storedEvent, 0, len(tc.events))
	found := false
	for _, ev := range tc.events {
		if ev.id == eventID {
			found = true
			continue
		}
		next = append(next, ev)
	}
	if !found {
		return ports.ErrItemNotFound
	}
	tc.events = next
	return nil
}

func (s *Store) splitEventLocked(
	ctx context.Context,
	tenantID string,
	tc *tenantCalendar,
	rawEventID string,
	cutMin int64,
	rawSecondID string,
) error {
	eventID := strings.TrimSpace(rawEventID)
	secondID := strings.TrimSpace(rawSecondID)
	if eventID == "" || secondID == "" || len(secondID) > maxIDBytes || strings.Contains(secondID, ":") {
		return ports.ErrInvalidCommand
	}
	idx := -1
	for i, ev := range tc.events {
		if ev.id == secondID {
			return ports.ErrDuplicateItemID
		}
		if ev.id == eventID {
			idx = i
		}
	}
	if idx == -1 {
		return ports.ErrItemNotFound
	}
	target := tc.events[idx]
	if target.isAllDay || target.sourceReadonly || cutMin < target.startMin+15 || cutMin > target.endMin-15 {
		return ports.ErrInvalidCommand
	}

	pii, err := s.openEventPIILocked(ctx, tenantID, target.recordID, target.piiContainer)
	if err != nil {
		return err
	}

	secondRecID := makeSafeRecordID("event", secondID)
	secondSealed, err := s.sealEventPIILocked(ctx, tenantID, secondRecID, eventPII{
		Title:       pii.Title + " (2)",
		Location:    pii.Location,
		Description: pii.Description,
		Attendees:   pii.Attendees,
	})
	if err != nil {
		return err
	}

	tc.events[idx].endMin = cutMin
	secondStored := storedEvent{
		id:             secondID,
		recordID:       secondRecID,
		uid:            secondID + "@timeline-calendar.local",
		trackID:        target.trackID,
		startMin:       cutMin,
		endMin:         target.endMin,
		isAllDay:       false,
		recurrence:     target.recurrence,
		sourceReadonly: false,
		piiContainer:   secondSealed,
	}
	tc.events = append(tc.events, secondStored)
	return nil
}

func (s *Store) buildStoredTrackLocked(
	ctx context.Context,
	tenantID string,
	dto ports.CalendarTrackDTO,
	fallbackOrder int,
) (storedTrack, error) {
	id := strings.TrimSpace(dto.ID)
	name := strings.TrimSpace(dto.Name)
	color := strings.TrimSpace(dto.Color)
	if id == "" || len(id) > maxIDBytes || strings.Contains(id, ":") || name == "" || len(name) > maxTitleBytes {
		return storedTrack{}, ports.ErrInvalidCommand
	}
	if !hexColorPattern.MatchString(color) {
		color = "#3b82f6"
	}
	recID := makeSafeRecordID("track", id)
	sealed, err := s.sealTrackPIILocked(ctx, tenantID, recID, trackPII{Name: name})
	if err != nil {
		return storedTrack{}, err
	}
	order := dto.SortOrder
	if order < 0 {
		order = fallbackOrder
	}
	return storedTrack{
		id:           id,
		recordID:     recID,
		color:        color,
		visible:      dto.Visible,
		sortOrder:    order,
		isReadonly:   dto.IsReadonly,
		piiContainer: sealed,
	}, nil
}

func (s *Store) buildStoredEventLocked(
	ctx context.Context,
	tenantID string,
	dto ports.CalendarEventDTO,
) (storedEvent, error) {
	id := strings.TrimSpace(dto.ID)
	trackID := strings.TrimSpace(dto.TrackID)
	title := strings.TrimSpace(dto.Title)
	if id == "" || len(id) > maxIDBytes || strings.Contains(id, ":") || trackID == "" {
		return storedEvent{}, ports.ErrInvalidCommand
	}
	if title == "" {
		title = "Nuovo evento"
	}
	if len(title) > maxTitleBytes || len(dto.Location) > maxLocationBytes || len(dto.Description) > maxDescriptionBytes || len(dto.Attendees) > maxAttendeesCount {
		return storedEvent{}, ports.ErrInvalidCommand
	}
	if dto.StartMin < minAllowedEpochMin || dto.EndMin > maxAllowedEpochMin || dto.EndMin <= dto.StartMin {
		return storedEvent{}, ports.ErrInvalidCommand
	}

	freq := strings.ToUpper(strings.TrimSpace(dto.Recurrence))
	if freq == "" {
		freq = "NONE"
	}
	switch freq {
	case "NONE", "DAILY", "WEEKLY", "MONTHLY", "YEARLY":
	default:
		return storedEvent{}, ports.ErrInvalidCommand
	}

	uid := strings.TrimSpace(dto.UID)
	if uid == "" || len(uid) > 255 {
		uid = id + "@timeline-calendar.local"
	}

	cleanAttendees := make([]string, 0, len(dto.Attendees))
	for _, att := range dto.Attendees {
		trimmed := strings.TrimSpace(att)
		if trimmed != "" && len(trimmed) <= 254 {
			cleanAttendees = append(cleanAttendees, trimmed)
		}
	}

	recID := makeSafeRecordID("event", id)
	sealed, err := s.sealEventPIILocked(ctx, tenantID, recID, eventPII{
		Title:       title,
		Location:    strings.TrimSpace(dto.Location),
		Description: dto.Description,
		Attendees:   cleanAttendees,
	})
	if err != nil {
		return storedEvent{}, err
	}

	return storedEvent{
		id:             id,
		recordID:       recID,
		uid:            uid,
		trackID:        trackID,
		startMin:       dto.StartMin,
		endMin:         dto.EndMin,
		isAllDay:       dto.IsAllDay,
		recurrence:     freq,
		sourceReadonly: dto.SourceReadonly,
		piiContainer:   sealed,
	}, nil
}

func (s *Store) projectSnapshotLocked(
	ctx context.Context,
	tenantID string,
	tc *tenantCalendar,
	replay bool,
) (ports.CalendarSnapshot, error) {
	tracks := make([]ports.CalendarTrackDTO, 0, len(tc.tracks))
	for _, tr := range tc.tracks {
		pii, err := s.openTrackPIILocked(ctx, tenantID, tr.recordID, tr.piiContainer)
		if err != nil {
			return ports.CalendarSnapshot{}, err
		}
		tracks = append(tracks, ports.CalendarTrackDTO{
			ID:         tr.id,
			Name:       pii.Name,
			Color:      tr.color,
			Visible:    tr.visible,
			SortOrder:  tr.sortOrder,
			IsReadonly: tr.isReadonly,
		})
	}
	sort.Slice(tracks, func(i, j int) bool {
		if tracks[i].SortOrder != tracks[j].SortOrder {
			return tracks[i].SortOrder < tracks[j].SortOrder
		}
		return tracks[i].ID < tracks[j].ID
	})

	events := make([]ports.CalendarEventDTO, 0, len(tc.events))
	for _, ev := range tc.events {
		pii, err := s.openEventPIILocked(ctx, tenantID, ev.recordID, ev.piiContainer)
		if err != nil {
			return ports.CalendarSnapshot{}, err
		}
		attendees := pii.Attendees
		if attendees == nil {
			attendees = []string{}
		}
		events = append(events, ports.CalendarEventDTO{
			ID:             ev.id,
			UID:            ev.uid,
			TrackID:        ev.trackID,
			Title:          pii.Title,
			StartMin:       ev.startMin,
			EndMin:         ev.endMin,
			IsAllDay:       ev.isAllDay,
			Location:       pii.Location,
			Description:    pii.Description,
			Recurrence:     ev.recurrence,
			Attendees:      attendees,
			SourceReadonly: ev.sourceReadonly,
		})
	}
	sort.Slice(events, func(i, j int) bool {
		if events[i].StartMin != events[j].StartMin {
			return events[i].StartMin < events[j].StartMin
		}
		return events[i].ID < events[j].ID
	})

	return ports.CalendarSnapshot{
		Revision:         tc.revision,
		IdempotentReplay: replay,
		Tracks:           tracks,
		Events:           events,
	}, nil
}

func (s *Store) sealTrackPIILocked(ctx context.Context, tenantID, recordID string, pii trackPII) (ports.EncryptedContainer, error) {
	raw, err := json.Marshal(pii)
	if err != nil {
		return ports.EncryptedContainer{}, err
	}
	return s.cipher.SealRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableCalendarTracks,
		RecordID: recordID,
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}, raw)
}

func (s *Store) openTrackPIILocked(ctx context.Context, tenantID, recordID string, c ports.EncryptedContainer) (trackPII, error) {
	raw, err := s.cipher.OpenRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableCalendarTracks,
		RecordID: recordID,
		Scheme:   c.Scheme,
	}, c)
	if err != nil {
		return trackPII{}, err
	}
	var out trackPII
	if err := json.Unmarshal(raw, &out); err != nil {
		return trackPII{}, err
	}
	return out, nil
}

func (s *Store) sealEventPIILocked(ctx context.Context, tenantID, recordID string, pii eventPII) (ports.EncryptedContainer, error) {
	raw, err := json.Marshal(pii)
	if err != nil {
		return ports.EncryptedContainer{}, err
	}
	return s.cipher.SealRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableCalendarEvents,
		RecordID: recordID,
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}, raw)
}

func (s *Store) openEventPIILocked(ctx context.Context, tenantID, recordID string, c ports.EncryptedContainer) (eventPII, error) {
	raw, err := s.cipher.OpenRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableCalendarEvents,
		RecordID: recordID,
		Scheme:   c.Scheme,
	}, c)
	if err != nil {
		return eventPII{}, err
	}
	var out eventPII
	if err := json.Unmarshal(raw, &out); err != nil {
		return eventPII{}, err
	}
	return out, nil
}

func makeSafeRecordID(kind string, id string) string {
	return kind + "-" + strings.ReplaceAll(id, ":", "_")
}

func cloneContainer(c ports.EncryptedContainer) ports.EncryptedContainer {
	nonce := make([]byte, len(c.Nonce))
	copy(nonce, c.Nonce)
	ct := make([]byte, len(c.Ciphertext))
	copy(ct, c.Ciphertext)
	return ports.EncryptedContainer{
		Scheme:     c.Scheme,
		DEKVersion: c.DEKVersion,
		Nonce:      nonce,
		Ciphertext: ct,
	}
}
