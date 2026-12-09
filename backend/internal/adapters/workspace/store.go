package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/crypto"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/ics"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/solver"
	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

const (
	DefaultDayInPointMin  int64 = 540
	DefaultDayOutPointMin int64 = 1140
	DefaultPlayheadMin    int64 = 540

	tableRFC5545Items   = "rfc5545_items"
	tableStorylineNodes = "magnetic_storyline_nodes"

	defaultFirstFrameText     = "Apri l'elemento ed esegui il primo passo concreto"
	defaultVTODODurationMin   = 30
	defaultMinViableSliceMin  = 15
	maxAnchorBufferMin        = 240
	minutesPerDay             = 1440
	microSliceDurationMin     = 5
	microSliceTitleAnnotation = " (Micro-Taglio Avvio 5m)"

	maxCommandIDBytes     = 128
	maxEntityIDBytes      = 256
	maxTitleBytes         = 512
	maxFirstFrameBytes    = 1024
	maxTenantObservations = 256
)

type anchorPIIPayload struct {
	Title       string `json:"title"`
	Description string `json:"description,omitempty"`
	Location    string `json:"location,omitempty"`
}

type nodePIIPayload struct {
	Title      string `json:"title"`
	FirstFrame string `json:"firstFrame"`
}

type observationPIIPayload struct {
	Token string `json:"token"`
}

type bufferPair struct {
	preBufferMin  int64
	postBufferMin int64
}

// storedAnchor holds scheduling metadata and an AEAD-sealed PII container (zero plaintext PII fields at rest).
type storedAnchor struct {
	id                   string
	uid                  string
	recordID             string
	class                model.AnchorClass
	startMin             int64
	endMin               int64
	isAllDay             bool
	isTransparent        bool
	hasExternalAttendees bool
	sourceReadonly       bool
	rrule                string
	piiContainer         ports.EncryptedContainer
}

// storedStorylineNode holds scheduled Layer-B clip parameters and an AEAD-sealed PII container.
type storedStorylineNode struct {
	id                string
	recordID          string
	targetDurationMin int64
	minViableSliceMin int64
	splitPolicy       model.SplitPolicy
	earliestStartMin  int64
	piiContainer      ports.EncryptedContainer
}

// storedPoolItem holds unscheduled Media Pool item sizing and an AEAD-sealed PII container.
type storedPoolItem struct {
	id           string
	recordID     string
	parentTaskID string
	durationMin  int64
	piiContainer ports.EncryptedContainer
}

// storedRawFeed holds the last imported raw .ics payload sealed via EnvelopeCipher.
type storedRawFeed struct {
	recordID     string
	piiContainer ports.EncryptedContainer
}

// storedDurationObservation holds private per-tenant completed block duration telemetry with AEAD-sealed token.
type storedDurationObservation struct {
	recordID     string
	elapsedMin   int64
	piiContainer ports.EncryptedContainer
}

type dayWorkspace struct {
	day             string
	horizonDays     int
	revision        int64
	dayInPointMin   int64
	dayOutPointMin  int64
	playheadMin     int64
	appliedCommands map[string]struct{}
	anchorBuffers   map[string]bufferPair
	anchors         []storedAnchor
	storyline       []storedStorylineNode
	mediaPool       []storedPoolItem
	lastFeed        *storedRawFeed
}

func (ws *dayWorkspace) effectiveHorizonDays() int {
	if ws.horizonDays < 1 {
		return 1
	}
	return ws.horizonDays
}

func (ws *dayWorkspace) maxHorizonMinutes() int64 {
	return int64(ws.effectiveHorizonDays()) * minutesPerDay
}

type tenantState struct {
	days         map[string]*dayWorkspace
	observations []storedDurationObservation
	nextObsSeq   int64
}

// Store provides thread-safe, tenant-isolated Dual-Layer workspace state with mandatory AEAD encryption at rest.
type Store struct {
	mu       sync.RWMutex
	cipher   ports.EnvelopeCipher
	importer ports.ICSFeedImporter
	tenants  map[string]*tenantState
}

var _ ports.WorkspaceStore = (*Store)(nil)

// NewStore creates a new encrypted Dual-Layer workspace store.
func NewStore(cipher ports.EnvelopeCipher) *Store {
	return NewStoreWithImporter(cipher, ics.NewParser())
}

// NewStoreWithImporter creates a workspace store with an explicit RFC 5545 feed importer.
func NewStoreWithImporter(cipher ports.EnvelopeCipher, importer ports.ICSFeedImporter) *Store {
	if importer == nil {
		importer = ics.NewParser()
	}
	return &Store{
		cipher:   cipher,
		importer: importer,
		tenants:  make(map[string]*tenantState),
	}
}

// ParseDayUTC validates a strict YYYY-MM-DD calendar date and returns its 00:00:00 UTC instant.
func ParseDayUTC(day string) (time.Time, error) {
	if len(day) != 10 {
		return time.Time{}, ports.ErrInvalidDayDate
	}
	parsed, err := time.Parse("2006-01-02", day)
	if err != nil || parsed.Format("2006-01-02") != day {
		return time.Time{}, ports.ErrInvalidDayDate
	}
	return parsed.UTC(), nil
}

// GetSnapshot decrypts and returns the current workspace snapshot for (tenantID, day).
func (s *Store) GetSnapshot(ctx context.Context, tenantID string, day string) (ports.WorkspaceSnapshot, error) {
	if err := ctx.Err(); err != nil {
		return ports.WorkspaceSnapshot{}, err
	}
	if strings.TrimSpace(tenantID) == "" {
		return ports.WorkspaceSnapshot{}, ports.ErrInvalidCommand
	}
	if _, err := ParseDayUTC(day); err != nil {
		return ports.WorkspaceSnapshot{}, err
	}

	s.mu.RLock()
	defer s.mu.RUnlock()

	ts := s.tenants[tenantID]
	var ws *dayWorkspace
	if ts != nil {
		ws = ts.days[day]
	}
	if ws == nil {
		emptyWS := newDefaultDayWorkspace(day)
		return s.projectSnapshotLocked(ctx, tenantID, ts, emptyWS, false)
	}
	return s.projectSnapshotLocked(ctx, tenantID, ts, ws, false)
}

// ApplyCommand applies an idempotent Layer-B intent command with optimistic revision checking.
func (s *Store) ApplyCommand(ctx context.Context, tenantID string, day string, cmd ports.WorkspaceCommand) (ports.WorkspaceSnapshot, error) {
	if err := ctx.Err(); err != nil {
		return ports.WorkspaceSnapshot{}, err
	}
	if strings.TrimSpace(tenantID) == "" {
		return ports.WorkspaceSnapshot{}, ports.ErrInvalidCommand
	}
	if _, err := ParseDayUTC(day); err != nil {
		return ports.WorkspaceSnapshot{}, err
	}

	cmdID := strings.TrimSpace(cmd.CommandID)
	if cmdID == "" || len(cmdID) > maxCommandIDBytes || cmd.BaseRevision < 0 {
		return ports.WorkspaceSnapshot{}, ports.ErrInvalidCommand
	}
	if len(cmd.ItemID) > maxEntityIDBytes ||
		len(cmd.PoolItemID) > maxEntityIDBytes ||
		len(cmd.ClipID) > maxEntityIDBytes ||
		len(cmd.AnchorID) > maxEntityIDBytes ||
		len(cmd.Title) > maxTitleBytes ||
		len(cmd.FirstFrame) > maxFirstFrameBytes {
		return ports.WorkspaceSnapshot{}, ports.ErrInvalidCommand
	}
	cmdType := cmd.Type
	if cmdType == "" {
		cmdType = cmd.Kind
	}
	if cmdType == "" {
		return ports.WorkspaceSnapshot{}, ports.ErrInvalidCommand
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	ts, hadTenant := s.tenants[tenantID]
	if !hadTenant {
		ts = newTenantState()
	}
	ws, hadDay := ts.days[day]
	if !hadDay {
		ws = newDefaultDayWorkspace(day)
	}

	// 1. Idempotent command replay takes precedence over baseRevision comparison for safe network retries.
	if _, alreadyApplied := ws.appliedCommands[cmdID]; alreadyApplied {
		return s.projectSnapshotLocked(ctx, tenantID, ts, ws, true)
	}

	// 2. Optimistic concurrency control check.
	if cmd.BaseRevision > 0 && cmd.BaseRevision != ws.revision {
		return ports.WorkspaceSnapshot{}, fmt.Errorf(
			"%w: got baseRevision %d, current revision is %d",
			ports.ErrRevisionConflict,
			cmd.BaseRevision,
			ws.revision,
		)
	}

	switch cmdType {
	case ports.CommandAddPoolItem:
		if err := s.applyAddPoolItemLocked(ctx, tenantID, ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandSchedulePoolItem:
		if err := s.applySchedulePoolItemLocked(ctx, tenantID, ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandUnscheduleToPool:
		if err := s.applyUnscheduleToPoolLocked(ctx, tenantID, ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandPushRipple15M:
		if err := s.applyPushRipple15MLocked(ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandCompleteActiveEarly:
		if err := s.applyCompleteActiveEarlyLocked(ctx, tenantID, ts, ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandMicroSlice5M:
		if err := s.applyMicroSlice5MLocked(ctx, tenantID, ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandSetSplitPolicy:
		if err := s.applySetSplitPolicyLocked(ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandAdjustAnchorBuffer:
		if err := s.applyAdjustAnchorBufferLocked(ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandRippleAnchor:
		if err := s.applyRippleAnchorLocked(ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandScrubPlayhead:
		if err := s.applyScrubPlayheadLocked(ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	case ports.CommandConfigureHorizon:
		if err := s.applyConfigureHorizonLocked(ws, cmd); err != nil {
			return ports.WorkspaceSnapshot{}, err
		}
	default:
		return ports.WorkspaceSnapshot{}, fmt.Errorf("%w: unsupported command type %q", ports.ErrInvalidCommand, cmdType)
	}

	if !hadTenant {
		s.tenants[tenantID] = ts
	}
	if !hadDay {
		ts.days[day] = ws
	}
	ws.appliedCommands[cmdID] = struct{}{}
	ws.revision++
	return s.projectSnapshotLocked(ctx, tenantID, ts, ws, false)
}

// ImportICS parses a read-only RFC 5545 .ics payload, seals all PII via EnvelopeCipher, preserves local J/L buffers, and recomputes layout.
func (s *Store) ImportICS(ctx context.Context, tenantID string, day string, rawICS []byte) (ports.WorkspaceSnapshot, error) {
	if err := ctx.Err(); err != nil {
		return ports.WorkspaceSnapshot{}, err
	}
	if strings.TrimSpace(tenantID) == "" {
		return ports.WorkspaceSnapshot{}, ports.ErrInvalidCommand
	}
	dayStartUTC, err := ParseDayUTC(day)
	if err != nil {
		return ports.WorkspaceSnapshot{}, err
	}

	parsedItems, err := s.importer.ParseItems(ctx, rawICS)
	if err != nil {
		return ports.WorkspaceSnapshot{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	ts, hadTenant := s.tenants[tenantID]
	if !hadTenant {
		ts = newTenantState()
	}
	ws, hadDay := ts.days[day]
	if !hadDay {
		ws = newDefaultDayWorkspace(day)
	}
	horizonDays := ws.effectiveHorizonDays()
	dayEndUTC := dayStartUTC.Add(time.Duration(horizonDays) * 24 * time.Hour)
	totalHorizonMin := int64(horizonDays) * minutesPerDay

	feedRecID := fmt.Sprintf("feed:%s:rev:%d", day, ws.revision+1)
	sealedFeed, err := s.cipher.SealRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableRFC5545Items,
		RecordID: feedRecID,
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}, rawICS)
	if err != nil {
		return ports.WorkspaceSnapshot{}, err
	}

	nextAnchors := make([]storedAnchor, 0)
	usedAnchorIDs := make(map[string]struct{})
	// Retain any native non-readonly anchors if present while replacing imported readonly feed anchors.
	for _, existing := range ws.anchors {
		if !existing.sourceReadonly {
			nextAnchors = append(nextAnchors, existing)
			usedAnchorIDs[existing.id] = struct{}{}
		}
	}

	nextPool := make([]storedPoolItem, len(ws.mediaPool))
	copy(nextPool, ws.mediaPool)

	uidNextSeq := make(map[string]int)

	for _, item := range parsedItems {
		if item.Meta.ComponentType == "VTODO" {
			title := strings.TrimSpace(item.Summary)
			if title == "" {
				title = "Untitled Item"
			}
			firstFrame := extractFirstFrame(item.Description)
			dur := item.DurationMin
			if dur <= 0 {
				dur = defaultVTODODurationMin
			}

			itemID := item.UID
			if hasStorylineID(ws.storyline, itemID) {
				// Already scheduled onto storyline by user; preserve Layer-B placement without duplicating into pool.
				continue
			}

			recID := makeNodeRecordID(day, itemID)
			sealedNode, sErr := s.sealNodePIILocked(ctx, tenantID, recID, nodePIIPayload{
				Title:      title,
				FirstFrame: firstFrame,
			})
			if sErr != nil {
				return ports.WorkspaceSnapshot{}, sErr
			}

			replaced := false
			for i := range nextPool {
				if nextPool[i].id == itemID {
					nextPool[i] = storedPoolItem{
						id:           itemID,
						recordID:     recID,
						parentTaskID: nextPool[i].parentTaskID,
						durationMin:  dur,
						piiContainer: sealedNode,
					}
					replaced = true
					break
				}
			}
			if !replaced {
				nextPool = append(nextPool, storedPoolItem{
					id:           itemID,
					recordID:     recID,
					parentTaskID: "",
					durationMin:  dur,
					piiContainer: sealedNode,
				})
			}
			continue
		}

		if item.Meta.ComponentType != "VEVENT" || !item.HasStart {
			continue
		}

		if !eventOccursOnDay(item, dayStartUTC, dayEndUTC) {
			continue
		}

		var startMin, endMin int64
		if item.Meta.IsAllDay {
			if horizonDays == 1 {
				startMin = 0
				endMin = minutesPerDay
			} else {
				effStart := item.StartUTC
				if effStart.Before(dayStartUTC) {
					effStart = dayStartUTC
				}
				effEnd := item.EndUTC
				if !item.HasEnd || !effEnd.After(effStart) {
					effEnd = effStart.Add(24 * time.Hour)
				}
				if effEnd.After(dayEndUTC) {
					effEnd = dayEndUTC
				}
				startMin = int64(effStart.Sub(dayStartUTC) / time.Minute)
				endMin = int64(effEnd.Sub(dayStartUTC) / time.Minute)
				if endMin <= startMin {
					endMin = startMin + minutesPerDay
					if endMin > totalHorizonMin {
						endMin = totalHorizonMin
					}
				}
			}
		} else {
			effStart := item.StartUTC
			if effStart.Before(dayStartUTC) {
				effStart = dayStartUTC
			}
			effEnd := item.EndUTC
			if !item.HasEnd || effEnd.Before(effStart) {
				effEnd = effStart
			}
			if effEnd.After(dayEndUTC) {
				effEnd = dayEndUTC
			}
			startMin = int64(effStart.Sub(dayStartUTC) / time.Minute)
			endMin = int64(effEnd.Sub(dayStartUTC) / time.Minute)
		}

		anchorID := allocateAnchorID(item.UID, usedAnchorIDs, uidNextSeq)

		title := strings.TrimSpace(item.Summary)
		if title == "" {
			title = "Untitled Event"
		}
		recID := makeAnchorRecordID(day, anchorID)
		sealedAnchor, sErr := s.sealAnchorPIILocked(ctx, tenantID, recID, anchorPIIPayload{
			Title:       title,
			Description: item.Description,
			Location:    item.Location,
		})
		if sErr != nil {
			return ports.WorkspaceSnapshot{}, sErr
		}

		nextAnchors = append(nextAnchors, storedAnchor{
			id:                   anchorID,
			uid:                  item.UID,
			recordID:             recID,
			class:                item.Class,
			startMin:             startMin,
			endMin:               endMin,
			isAllDay:             item.Meta.IsAllDay,
			isTransparent:        item.Meta.Transp == "TRANSPARENT",
			hasExternalAttendees: item.Meta.HasExternalAttendees,
			sourceReadonly:       item.Meta.SourceReadonly,
			rrule:                item.RRule,
			piiContainer:         sealedAnchor,
		})
	}

	sort.SliceStable(nextAnchors, func(i, j int) bool {
		if nextAnchors[i].isAllDay != nextAnchors[j].isAllDay {
			return nextAnchors[i].isAllDay
		}
		if nextAnchors[i].startMin != nextAnchors[j].startMin {
			return nextAnchors[i].startMin < nextAnchors[j].startMin
		}
		if nextAnchors[i].endMin != nextAnchors[j].endMin {
			return nextAnchors[i].endMin < nextAnchors[j].endMin
		}
		return nextAnchors[i].id < nextAnchors[j].id
	})

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, nextAnchors, ws.anchorBuffers, ws.storyline)); err != nil {
		return ports.WorkspaceSnapshot{}, err
	}

	if !hadTenant {
		s.tenants[tenantID] = ts
	}
	if !hadDay {
		ts.days[day] = ws
	}
	ws.anchors = nextAnchors
	ws.mediaPool = nextPool
	ws.lastFeed = &storedRawFeed{
		recordID:     feedRecID,
		piiContainer: sealedFeed,
	}
	ws.revision++

	return s.projectSnapshotLocked(ctx, tenantID, ts, ws, false)
}

// EraseTenant wipes all in-memory Dual-Layer records for tenantID and executes GDPR Art. 17 DEK Crypto-Shredding.
func (s *Store) EraseTenant(ctx context.Context, tenantID string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if strings.TrimSpace(tenantID) == "" {
		return ports.ErrInvalidCommand
	}

	s.mu.Lock()
	delete(s.tenants, tenantID)
	s.mu.Unlock()

	if err := s.cipher.CryptoShredTenant(ctx, tenantID); err != nil {
		if errors.Is(err, crypto.ErrTenantKeyNotFound) {
			return nil
		}
		return err
	}
	return nil
}

// InspectSealedRecords returns deep-copied at-rest EncryptedContainers and AADs for security and crypto-shredding audit tests.
func (s *Store) InspectSealedRecords(tenantID string, day string) []ports.SealedRecordSnapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()

	ts, ok := s.tenants[tenantID]
	if !ok {
		return nil
	}

	out := make([]ports.SealedRecordSnapshot, 0)
	if ws, hasDay := ts.days[day]; hasDay {
		if ws.lastFeed != nil {
			out = append(out, ports.SealedRecordSnapshot{
				AAD: ports.RecordAAD{
					TenantID: tenantID,
					Table:    tableRFC5545Items,
					RecordID: ws.lastFeed.recordID,
					Scheme:   ws.lastFeed.piiContainer.Scheme,
				},
				Container: cloneContainer(ws.lastFeed.piiContainer),
			})
		}
		for _, anc := range ws.anchors {
			out = append(out, ports.SealedRecordSnapshot{
				AAD: ports.RecordAAD{
					TenantID: tenantID,
					Table:    tableRFC5545Items,
					RecordID: anc.recordID,
					Scheme:   anc.piiContainer.Scheme,
				},
				Container: cloneContainer(anc.piiContainer),
			})
		}
		for _, node := range ws.storyline {
			out = append(out, ports.SealedRecordSnapshot{
				AAD: ports.RecordAAD{
					TenantID: tenantID,
					Table:    tableStorylineNodes,
					RecordID: node.recordID,
					Scheme:   node.piiContainer.Scheme,
				},
				Container: cloneContainer(node.piiContainer),
			})
		}
		for _, item := range ws.mediaPool {
			out = append(out, ports.SealedRecordSnapshot{
				AAD: ports.RecordAAD{
					TenantID: tenantID,
					Table:    tableStorylineNodes,
					RecordID: item.recordID,
					Scheme:   item.piiContainer.Scheme,
				},
				Container: cloneContainer(item.piiContainer),
			})
		}
	}

	for _, obs := range ts.observations {
		out = append(out, ports.SealedRecordSnapshot{
			AAD: ports.RecordAAD{
				TenantID: tenantID,
				Table:    tableStorylineNodes,
				RecordID: obs.recordID,
				Scheme:   obs.piiContainer.Scheme,
			},
			Container: cloneContainer(obs.piiContainer),
		})
	}
	return out
}

func (s *Store) applyAddPoolItemLocked(ctx context.Context, tenantID string, ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	itemID := strings.TrimSpace(cmd.ItemID)
	if itemID == "" {
		itemID = uniqueItemID(ws, "pool-"+strings.TrimSpace(cmd.CommandID))
	}
	title := strings.TrimSpace(cmd.Title)
	if itemID == "" || len(itemID) > maxEntityIDBytes || title == "" || cmd.DurationMin <= 0 || cmd.DurationMin > minutesPerDay {
		return ports.ErrInvalidCommand
	}
	if hasPoolID(ws.mediaPool, itemID) || hasStorylineID(ws.storyline, itemID) {
		return ports.ErrDuplicateItemID
	}

	firstFrame := strings.TrimSpace(cmd.FirstFrame)
	if firstFrame == "" {
		firstFrame = defaultFirstFrameText
	}

	recID := makeNodeRecordID(ws.day, itemID)
	sealed, err := s.sealNodePIILocked(ctx, tenantID, recID, nodePIIPayload{
		Title:      title,
		FirstFrame: firstFrame,
	})
	if err != nil {
		return err
	}

	ws.mediaPool = append(ws.mediaPool, storedPoolItem{
		id:           itemID,
		recordID:     recID,
		parentTaskID: "",
		durationMin:  cmd.DurationMin,
		piiContainer: sealed,
	})
	return nil
}

func (s *Store) applySchedulePoolItemLocked(ctx context.Context, tenantID string, ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	poolID := strings.TrimSpace(cmd.PoolItemID)
	if poolID == "" {
		poolID = strings.TrimSpace(cmd.ItemID)
	}
	if poolID == "" {
		return ports.ErrInvalidCommand
	}

	idx := -1
	for i, item := range ws.mediaPool {
		if item.id == poolID {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ports.ErrItemNotFound
	}
	poolItem := ws.mediaPool[idx]

	minSlice := cmd.MinViableSliceMin
	if minSlice == 0 {
		minSlice = defaultMinViableSliceMin
		if poolItem.durationMin < minSlice {
			minSlice = poolItem.durationMin
		}
	}
	if minSlice < 1 {
		return model.ErrInvalidClipSpec
	}

	policy := cmd.SplitPolicy
	if policy == "" {
		policy = model.SplitPolicyAutoSplit
	}
	if policy != model.SplitPolicyAutoSplit && policy != model.SplitPolicyJumpOver {
		return model.ErrInvalidClipSpec
	}

	openedPII, err := s.openNodePIILocked(ctx, tenantID, poolItem.recordID, poolItem.piiContainer)
	if err != nil {
		return err
	}
	recID := makeNodeRecordID(ws.day, poolItem.id)
	resealed, err := s.sealNodePIILocked(ctx, tenantID, recID, openedPII)
	if err != nil {
		return err
	}

	if cmd.EarliestStartMin < 0 || cmd.EarliestStartMin >= ws.dayOutPointMin {
		return ports.ErrInvalidCommand
	}

	nextStoryline := make([]storedStorylineNode, len(ws.storyline)+1)
	copy(nextStoryline, ws.storyline)
	nextStoryline[len(ws.storyline)] = storedStorylineNode{
		id:                poolItem.id,
		recordID:          recID,
		targetDurationMin: poolItem.durationMin,
		minViableSliceMin: minSlice,
		splitPolicy:       policy,
		earliestStartMin:  cmd.EarliestStartMin,
		piiContainer:      resealed,
	}

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, nextStoryline)); err != nil {
		return err
	}

	nextPool := make([]storedPoolItem, 0, len(ws.mediaPool)-1)
	nextPool = append(nextPool, ws.mediaPool[:idx]...)
	nextPool = append(nextPool, ws.mediaPool[idx+1:]...)

	ws.storyline = nextStoryline
	ws.mediaPool = nextPool
	return nil
}

func (s *Store) applyUnscheduleToPoolLocked(ctx context.Context, tenantID string, ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	clipID := strings.TrimSpace(cmd.ClipID)
	if clipID == "" {
		return ports.ErrInvalidCommand
	}

	idx := -1
	for i, node := range ws.storyline {
		if node.id == clipID {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ports.ErrItemNotFound
	}
	node := ws.storyline[idx]

	openedPII, err := s.openNodePIILocked(ctx, tenantID, node.recordID, node.piiContainer)
	if err != nil {
		return err
	}
	recID := makeNodeRecordID(ws.day, node.id)
	resealed, err := s.sealNodePIILocked(ctx, tenantID, recID, openedPII)
	if err != nil {
		return err
	}

	nextStoryline := make([]storedStorylineNode, 0, len(ws.storyline)-1)
	nextStoryline = append(nextStoryline, ws.storyline[:idx]...)
	nextStoryline = append(nextStoryline, ws.storyline[idx+1:]...)

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, nextStoryline)); err != nil {
		return err
	}

	ws.storyline = nextStoryline
	ws.mediaPool = append(ws.mediaPool, storedPoolItem{
		id:           node.id,
		recordID:     recID,
		parentTaskID: "",
		durationMin:  node.targetDurationMin,
		piiContainer: resealed,
	})
	return nil
}

func (s *Store) applyPushRipple15MLocked(ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	// Reject any attempt to auto-ripple a HARD_LOCKED_ANCHOR.
	if targetAnchorID := strings.TrimSpace(cmd.AnchorID); targetAnchorID != "" {
		anc, found := findAnchor(ws.anchors, targetAnchorID)
		if !found {
			return ports.ErrItemNotFound
		}
		return model.ValidateAutomaticRipple(anc.class)
	}
	if candidateClipID := strings.TrimSpace(cmd.ClipID); candidateClipID != "" {
		if anc, isAnchor := findAnchor(ws.anchors, candidateClipID); isAnchor {
			return model.ValidateAutomaticRipple(anc.class)
		}
	}

	currentLayout, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, ws.storyline))
	if err != nil {
		return err
	}

	targetClipID := strings.TrimSpace(cmd.ClipID)
	if targetClipID == "" {
		if len(currentLayout.ScheduledSlices) == 0 {
			return ports.ErrItemNotFound
		}
		targetClipID = currentLayout.ScheduledSlices[0].ClipID
	}

	idx := -1
	for i, node := range ws.storyline {
		if node.id == targetClipID {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ports.ErrItemNotFound
	}

	nextStoryline := make([]storedStorylineNode, len(ws.storyline))
	copy(nextStoryline, ws.storyline)
	nextStoryline[idx].targetDurationMin += 15

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, nextStoryline)); err != nil {
		return err
	}

	ws.storyline = nextStoryline
	return nil
}

func (s *Store) applyCompleteActiveEarlyLocked(ctx context.Context, tenantID string, ts *tenantState, ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	if cmd.CompletedAtMin == nil {
		return ports.ErrInvalidCommand
	}
	rawCompletedAt := *cmd.CompletedAtMin
	if rawCompletedAt < 0 || rawCompletedAt > ws.maxHorizonMinutes() {
		return ports.ErrInvalidCommand
	}

	currentLayout, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, ws.storyline))
	if err != nil {
		return err
	}
	if len(currentLayout.ScheduledSlices) == 0 {
		return ports.ErrItemNotFound
	}

	activeID := currentLayout.ScheduledSlices[0].ClipID
	idx := -1
	for i, node := range ws.storyline {
		if node.id == activeID {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ports.ErrItemNotFound
	}
	completedNode := ws.storyline[idx]

	openedPII, err := s.openNodePIILocked(ctx, tenantID, completedNode.recordID, completedNode.piiContainer)
	if err != nil {
		return err
	}

	var elapsedMin int64
	for _, sl := range currentLayout.ScheduledSlices {
		if sl.ClipID != activeID {
			continue
		}
		if rawCompletedAt > sl.StartMin {
			end := rawCompletedAt
			if sl.EndMin < end {
				end = sl.EndMin
			}
			elapsedMin += end - sl.StartMin
		}
	}
	if elapsedMin < 1 {
		elapsedMin = 1
	}

	nextPlayhead := clampInt64(rawCompletedAt, ws.dayInPointMin, ws.dayOutPointMin)
	nextStoryline := make([]storedStorylineNode, 0, len(ws.storyline)-1)
	nextStoryline = append(nextStoryline, ws.storyline[:idx]...)
	nextStoryline = append(nextStoryline, ws.storyline[idx+1:]...)

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, nextPlayhead, ws.anchors, ws.anchorBuffers, nextStoryline)); err != nil {
		return err
	}

	token := normalizeTitleToken(openedPII.Title)
	if token != "" {
		obsSeq := ts.nextObsSeq + 1
		obsRecID := fmt.Sprintf("obs:%d", obsSeq)
		obsBytes, mErr := json.Marshal(observationPIIPayload{Token: token})
		if mErr != nil {
			return fmt.Errorf("marshal observation token: %w", mErr)
		}
		sealedObs, sErr := s.cipher.SealRecord(ctx, ports.RecordAAD{
			TenantID: tenantID,
			Table:    tableStorylineNodes,
			RecordID: obsRecID,
			Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
		}, obsBytes)
		if sErr != nil {
			return sErr
		}
		ts.nextObsSeq = obsSeq
		ts.observations = append(ts.observations, storedDurationObservation{
			recordID:     obsRecID,
			elapsedMin:   elapsedMin,
			piiContainer: sealedObs,
		})
		if len(ts.observations) > maxTenantObservations {
			excess := len(ts.observations) - maxTenantObservations
			trimmed := make([]storedDurationObservation, maxTenantObservations)
			copy(trimmed, ts.observations[excess:])
			ts.observations = trimmed
		}
	}

	ws.playheadMin = nextPlayhead
	ws.storyline = nextStoryline
	return nil
}

func (s *Store) applyMicroSlice5MLocked(ctx context.Context, tenantID string, ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	currentLayout, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, ws.storyline))
	if err != nil {
		return err
	}

	targetID := strings.TrimSpace(cmd.ClipID)
	if targetID == "" {
		if len(currentLayout.ScheduledSlices) > 0 {
			targetID = currentLayout.ScheduledSlices[0].ClipID
		} else if len(ws.storyline) > 0 {
			targetID = ws.storyline[0].id
		}
	}
	if targetID == "" {
		return ports.ErrItemNotFound
	}

	idx := -1
	for i, node := range ws.storyline {
		if node.id == targetID {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ports.ErrItemNotFound
	}

	targetNode := ws.storyline[idx]
	if targetNode.targetDurationMin <= microSliceDurationMin {
		return ports.ErrInvalidCommand
	}

	openedPII, err := s.openNodePIILocked(ctx, tenantID, targetNode.recordID, targetNode.piiContainer)
	if err != nil {
		return err
	}

	microID := uniqueItemID(ws, targetNode.id+"-micro5m")
	poolID := uniqueItemID(ws, targetNode.id+"-pool")
	remainderMin := targetNode.targetDurationMin - microSliceDurationMin

	microRecID := makeNodeRecordID(ws.day, microID)
	sealedMicro, err := s.sealNodePIILocked(ctx, tenantID, microRecID, nodePIIPayload{
		Title:      openedPII.Title + microSliceTitleAnnotation,
		FirstFrame: openedPII.FirstFrame,
	})
	if err != nil {
		return err
	}

	poolRecID := makeNodeRecordID(ws.day, poolID)
	sealedPool, err := s.sealNodePIILocked(ctx, tenantID, poolRecID, nodePIIPayload{
		Title:      openedPII.Title,
		FirstFrame: openedPII.FirstFrame,
	})
	if err != nil {
		return err
	}

	nextStoryline := make([]storedStorylineNode, len(ws.storyline))
	copy(nextStoryline, ws.storyline)
	nextStoryline[idx] = storedStorylineNode{
		id:                microID,
		recordID:          microRecID,
		targetDurationMin: microSliceDurationMin,
		minViableSliceMin: microSliceDurationMin,
		splitPolicy:       model.SplitPolicyJumpOver,
		piiContainer:      sealedMicro,
	}

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, nextStoryline)); err != nil {
		return err
	}

	ws.storyline = nextStoryline
	ws.mediaPool = append(ws.mediaPool, storedPoolItem{
		id:           poolID,
		recordID:     poolRecID,
		parentTaskID: targetNode.id,
		durationMin:  remainderMin,
		piiContainer: sealedPool,
	})
	return nil
}

func (s *Store) applySetSplitPolicyLocked(ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	clipID := strings.TrimSpace(cmd.ClipID)
	if clipID == "" {
		return ports.ErrInvalidCommand
	}
	if cmd.SplitPolicy != model.SplitPolicyAutoSplit && cmd.SplitPolicy != model.SplitPolicyJumpOver {
		return model.ErrInvalidClipSpec
	}

	idx := -1
	for i, node := range ws.storyline {
		if node.id == clipID {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ports.ErrItemNotFound
	}

	nextStoryline := make([]storedStorylineNode, len(ws.storyline))
	copy(nextStoryline, ws.storyline)
	nextStoryline[idx].splitPolicy = cmd.SplitPolicy

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, nextStoryline)); err != nil {
		return err
	}

	ws.storyline = nextStoryline
	return nil
}

func (s *Store) applyAdjustAnchorBufferLocked(ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	anchorID := strings.TrimSpace(cmd.AnchorID)
	if anchorID == "" || cmd.PreBufferMin == nil || cmd.PostBufferMin == nil {
		return ports.ErrInvalidCommand
	}
	pre := *cmd.PreBufferMin
	post := *cmd.PostBufferMin
	if pre < 0 || pre > maxAnchorBufferMin || post < 0 || post > maxAnchorBufferMin {
		return model.ErrInvalidAnchorBounds
	}

	anc, found := findAnchor(ws.anchors, anchorID)
	if !found {
		return ports.ErrItemNotFound
	}

	nextBuffers := make(map[string]bufferPair, len(ws.anchorBuffers)+1)
	for k, v := range ws.anchorBuffers {
		nextBuffers[k] = v
	}
	nextBuffers[anc.uid] = bufferPair{
		preBufferMin:  pre,
		postBufferMin: post,
	}

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, nextBuffers, ws.storyline)); err != nil {
		return err
	}

	ws.anchorBuffers = nextBuffers
	return nil
}

func (s *Store) applyRippleAnchorLocked(ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	anchorID := strings.TrimSpace(cmd.AnchorID)
	if anchorID == "" || cmd.DeltaMin == nil {
		return ports.ErrInvalidCommand
	}

	idx := -1
	for i, anc := range ws.anchors {
		if anc.id == anchorID || anc.uid == anchorID {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ports.ErrItemNotFound
	}

	if err := model.ValidateAutomaticRipple(ws.anchors[idx].class); err != nil {
		return err
	}

	delta := *cmd.DeltaMin
	nextStart := ws.anchors[idx].startMin + delta
	nextEnd := ws.anchors[idx].endMin + delta
	if nextStart < 0 || nextEnd > ws.maxHorizonMinutes() || nextEnd < nextStart {
		return model.ErrInvalidAnchorBounds
	}

	nextAnchors := make([]storedAnchor, len(ws.anchors))
	copy(nextAnchors, ws.anchors)
	nextAnchors[idx].startMin = nextStart
	nextAnchors[idx].endMin = nextEnd

	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, nextAnchors, ws.anchorBuffers, ws.storyline)); err != nil {
		return err
	}

	ws.anchors = nextAnchors
	return nil
}

func (s *Store) applyScrubPlayheadLocked(ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	if cmd.PlayheadMin == nil {
		return ports.ErrInvalidCommand
	}
	rawPlayhead := *cmd.PlayheadMin
	if rawPlayhead < 0 || rawPlayhead > ws.maxHorizonMinutes() {
		return ports.ErrInvalidCommand
	}

	clamped := clampInt64(rawPlayhead, ws.dayInPointMin, ws.dayOutPointMin)
	if _, err := solver.Solve(buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, clamped, ws.anchors, ws.anchorBuffers, ws.storyline)); err != nil {
		return err
	}

	ws.playheadMin = clamped
	return nil
}

func (s *Store) applyConfigureHorizonLocked(ws *dayWorkspace, cmd ports.WorkspaceCommand) error {
	if cmd.HorizonDays < 1 || cmd.HorizonDays > 14 {
		return ports.ErrInvalidCommand
	}
	nextIn := DefaultDayInPointMin
	nextOut := int64(cmd.HorizonDays-1)*minutesPerDay + DefaultDayOutPointMin
	nextPlayhead := clampInt64(ws.playheadMin, nextIn, nextOut)

	if _, err := solver.Solve(buildSolveInput(nextIn, nextOut, nextPlayhead, ws.anchors, ws.anchorBuffers, ws.storyline)); err != nil {
		return err
	}

	ws.horizonDays = cmd.HorizonDays
	ws.dayInPointMin = nextIn
	ws.dayOutPointMin = nextOut
	ws.playheadMin = nextPlayhead
	return nil
}

func (s *Store) projectSnapshotLocked(
	ctx context.Context,
	tenantID string,
	ts *tenantState,
	ws *dayWorkspace,
	idempotentReplay bool,
) (ports.WorkspaceSnapshot, error) {
	solveInput := buildSolveInput(ws.dayInPointMin, ws.dayOutPointMin, ws.playheadMin, ws.anchors, ws.anchorBuffers, ws.storyline)
	layout, err := solver.Solve(solveInput)
	if err != nil {
		return ports.WorkspaceSnapshot{}, err
	}

	projectedAnchors := make([]ports.WorkspaceAnchor, len(ws.anchors))
	for i, anc := range ws.anchors {
		pii, oErr := s.openAnchorPIILocked(ctx, tenantID, anc.recordID, anc.piiContainer)
		if oErr != nil {
			return ports.WorkspaceSnapshot{}, oErr
		}
		buf := ws.anchorBuffers[anc.uid]
		projectedAnchors[i] = ports.WorkspaceAnchor{
			ID:                   anc.id,
			UID:                  anc.uid,
			Class:                anc.class,
			Title:                pii.Title,
			Description:          pii.Description,
			Location:             pii.Location,
			StartMin:             anc.startMin,
			EndMin:               anc.endMin,
			PreBufferMin:         buf.preBufferMin,
			PostBufferMin:        buf.postBufferMin,
			IsAllDay:             anc.isAllDay,
			IsTransparent:        anc.isTransparent,
			HasExternalAttendees: anc.hasExternalAttendees,
			SourceReadonly:       anc.sourceReadonly,
			RRule:                anc.rrule,
		}
	}

	projectedStoryline := make([]ports.WorkspaceStorylineItem, len(ws.storyline))
	for i, node := range ws.storyline {
		pii, oErr := s.openNodePIILocked(ctx, tenantID, node.recordID, node.piiContainer)
		if oErr != nil {
			return ports.WorkspaceSnapshot{}, oErr
		}
		projectedStoryline[i] = ports.WorkspaceStorylineItem{
			ID:                node.id,
			Title:             pii.Title,
			FirstFrame:        pii.FirstFrame,
			TargetDurationMin: node.targetDurationMin,
			MinViableSliceMin: node.minViableSliceMin,
			SplitPolicy:       node.splitPolicy,
			EarliestStartMin:  node.earliestStartMin,
		}
	}

	projectedPool := make([]ports.WorkspacePoolItem, len(ws.mediaPool))
	for i, item := range ws.mediaPool {
		pii, oErr := s.openNodePIILocked(ctx, tenantID, item.recordID, item.piiContainer)
		if oErr != nil {
			return ports.WorkspaceSnapshot{}, oErr
		}
		projectedPool[i] = ports.WorkspacePoolItem{
			ID:           item.id,
			ParentTaskID: item.parentTaskID,
			Title:        pii.Title,
			FirstFrame:   pii.FirstFrame,
			DurationMin:  item.durationMin,
		}
	}

	hints := make(map[string]int64)
	if ts != nil && len(ts.observations) > 0 {
		type agg struct {
			sum   int64
			count int64
		}
		totals := make(map[string]agg)
		for _, obs := range ts.observations {
			raw, oErr := s.cipher.OpenRecord(ctx, ports.RecordAAD{
				TenantID: tenantID,
				Table:    tableStorylineNodes,
				RecordID: obs.recordID,
				Scheme:   obs.piiContainer.Scheme,
			}, obs.piiContainer)
			if oErr != nil {
				return ports.WorkspaceSnapshot{}, oErr
			}
			var payload observationPIIPayload
			if uErr := json.Unmarshal(raw, &payload); uErr != nil {
				return ports.WorkspaceSnapshot{}, fmt.Errorf("decode observation token: %w", uErr)
			}
			if payload.Token == "" {
				continue
			}
			cur := totals[payload.Token]
			cur.sum += obs.elapsedMin
			cur.count++
			totals[payload.Token] = cur
		}
		for token, a := range totals {
			hints[token] = (a.sum + a.count/2) / a.count
		}
	}

	return ports.WorkspaceSnapshot{
		Day:                 ws.day,
		HorizonDays:         ws.effectiveHorizonDays(),
		Revision:            ws.revision,
		IdempotentReplay:    idempotentReplay,
		DayInPointMin:       ws.dayInPointMin,
		DayOutPointMin:      ws.dayOutPointMin,
		PlayheadMin:         ws.playheadMin,
		Anchors:             projectedAnchors,
		Storyline:           projectedStoryline,
		MediaPool:           projectedPool,
		DurationMirrorHints: hints,
		Layout:              layout,
	}, nil
}

func (s *Store) sealAnchorPIILocked(ctx context.Context, tenantID string, recordID string, pii anchorPIIPayload) (ports.EncryptedContainer, error) {
	raw, err := json.Marshal(pii)
	if err != nil {
		return ports.EncryptedContainer{}, fmt.Errorf("marshal anchor PII: %w", err)
	}
	return s.cipher.SealRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableRFC5545Items,
		RecordID: recordID,
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}, raw)
}

func (s *Store) openAnchorPIILocked(ctx context.Context, tenantID string, recordID string, container ports.EncryptedContainer) (anchorPIIPayload, error) {
	raw, err := s.cipher.OpenRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableRFC5545Items,
		RecordID: recordID,
		Scheme:   container.Scheme,
	}, container)
	if err != nil {
		return anchorPIIPayload{}, err
	}
	var out anchorPIIPayload
	if err := json.Unmarshal(raw, &out); err != nil {
		return anchorPIIPayload{}, fmt.Errorf("unmarshal anchor PII: %w", err)
	}
	return out, nil
}

func (s *Store) sealNodePIILocked(ctx context.Context, tenantID string, recordID string, pii nodePIIPayload) (ports.EncryptedContainer, error) {
	raw, err := json.Marshal(pii)
	if err != nil {
		return ports.EncryptedContainer{}, fmt.Errorf("marshal node PII: %w", err)
	}
	return s.cipher.SealRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableStorylineNodes,
		RecordID: recordID,
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}, raw)
}

func (s *Store) openNodePIILocked(ctx context.Context, tenantID string, recordID string, container ports.EncryptedContainer) (nodePIIPayload, error) {
	raw, err := s.cipher.OpenRecord(ctx, ports.RecordAAD{
		TenantID: tenantID,
		Table:    tableStorylineNodes,
		RecordID: recordID,
		Scheme:   container.Scheme,
	}, container)
	if err != nil {
		return nodePIIPayload{}, err
	}
	var out nodePIIPayload
	if err := json.Unmarshal(raw, &out); err != nil {
		return nodePIIPayload{}, fmt.Errorf("unmarshal node PII: %w", err)
	}
	return out, nil
}

func newTenantState() *tenantState {
	return &tenantState{
		days:         make(map[string]*dayWorkspace),
		observations: make([]storedDurationObservation, 0),
	}
}

func newDefaultDayWorkspace(day string) *dayWorkspace {
	return &dayWorkspace{
		day:             day,
		horizonDays:     1,
		revision:        1,
		dayInPointMin:   DefaultDayInPointMin,
		dayOutPointMin:  DefaultDayOutPointMin,
		playheadMin:     DefaultPlayheadMin,
		appliedCommands: make(map[string]struct{}),
		anchorBuffers:   make(map[string]bufferPair),
		anchors:         make([]storedAnchor, 0),
		storyline:       make([]storedStorylineNode, 0),
		mediaPool:       make([]storedPoolItem, 0),
	}
}

func buildSolveInput(
	dayIn int64,
	dayOut int64,
	playhead int64,
	anchors []storedAnchor,
	buffers map[string]bufferPair,
	storyline []storedStorylineNode,
) model.SolveInput {
	horizonDays := 1
	if dayOut > minutesPerDay {
		horizonDays = int((dayOut-1)/minutesPerDay) + 1
	}
	modelAnchors := make([]model.Anchor, 0, len(anchors)+horizonDays)
	for _, anc := range anchors {
		buf := buffers[anc.uid]
		modelAnchors = append(modelAnchors, model.Anchor{
			ID:            anc.id,
			Class:         anc.class,
			StartMin:      anc.startMin,
			EndMin:        anc.endMin,
			PreBufferMin:  buf.preBufferMin,
			PostBufferMin: buf.postBufferMin,
			IsAllDay:      anc.isAllDay,
			IsTransparent: anc.isTransparent,
		})
	}
	for d := 0; d < horizonDays-1; d++ {
		nightStart := int64(d)*minutesPerDay + DefaultDayOutPointMin
		nightEnd := int64(d+1)*minutesPerDay + DefaultDayInPointMin
		modelAnchors = append(modelAnchors, model.Anchor{
			ID:       fmt.Sprintf("__offhours_night_%d", d),
			Class:    model.AnchorClassHardLockedAnchor,
			StartMin: nightStart,
			EndMin:   nightEnd,
		})
	}

	modelClips := make([]model.StorylineClip, len(storyline))
	for i, node := range storyline {
		modelClips[i] = model.StorylineClip{
			ID:                node.id,
			TargetDurationMin: node.targetDurationMin,
			MinViableSliceMin: node.minViableSliceMin,
			SplitPolicy:       node.splitPolicy,
			EarliestStartMin:  node.earliestStartMin,
		}
	}

	return model.SolveInput{
		DayInPointMin:  dayIn,
		DayOutPointMin: dayOut,
		PlayheadMin:    playhead,
		Anchors:        modelAnchors,
		Clips:          modelClips,
	}
}

func eventOccursOnDay(item ports.ParsedICSItem, dayStartUTC time.Time, dayEndUTC time.Time) bool {
	if !item.HasStart {
		return false
	}
	if !item.HasEnd || item.EndUTC.Equal(item.StartUTC) {
		return !item.StartUTC.Before(dayStartUTC) && item.StartUTC.Before(dayEndUTC)
	}
	return item.StartUTC.Before(dayEndUTC) && item.EndUTC.After(dayStartUTC)
}

func extractFirstFrame(description string) string {
	for _, line := range strings.Split(description, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed != "" {
			return trimmed
		}
	}
	return defaultFirstFrameText
}

func normalizeTitleToken(title string) string {
	cleaned := strings.TrimSpace(title)
	lower := strings.ToLower(cleaned)
	lower = strings.TrimSuffix(lower, strings.ToLower(microSliceTitleAnnotation))

	var sb strings.Builder
	prevSpace := true
	for _, r := range lower {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			sb.WriteRune(r)
			prevSpace = false
		} else if !prevSpace {
			sb.WriteByte(' ')
			prevSpace = true
		}
	}
	token := strings.TrimSpace(sb.String())
	if token == "" {
		return strings.TrimSpace(lower)
	}
	return token
}

func findAnchor(anchors []storedAnchor, idOrUID string) (storedAnchor, bool) {
	for _, anc := range anchors {
		if anc.id == idOrUID || anc.uid == idOrUID {
			return anc, true
		}
	}
	return storedAnchor{}, false
}

func hasPoolID(pool []storedPoolItem, id string) bool {
	for _, item := range pool {
		if item.id == id {
			return true
		}
	}
	return false
}

func hasStorylineID(storyline []storedStorylineNode, id string) bool {
	for _, node := range storyline {
		if node.id == id {
			return true
		}
	}
	return false
}

func uniqueItemID(ws *dayWorkspace, candidate string) string {
	if !hasPoolID(ws.mediaPool, candidate) && !hasStorylineID(ws.storyline, candidate) {
		return candidate
	}
	for seq := 2; ; seq++ {
		alt := fmt.Sprintf("%s-%d", candidate, seq)
		if !hasPoolID(ws.mediaPool, alt) && !hasStorylineID(ws.storyline, alt) {
			return alt
		}
	}
}

func allocateAnchorID(uid string, used map[string]struct{}, nextSeq map[string]int) string {
	if _, taken := used[uid]; !taken {
		used[uid] = struct{}{}
		if nextSeq[uid] < 2 {
			nextSeq[uid] = 2
		}
		return uid
	}
	seq := nextSeq[uid]
	if seq < 2 {
		seq = 2
	}
	for {
		candidate := fmt.Sprintf("%s#%d", uid, seq)
		seq++
		if _, taken := used[candidate]; !taken {
			used[candidate] = struct{}{}
			nextSeq[uid] = seq
			return candidate
		}
	}
}

func makeAnchorRecordID(day string, anchorID string) string {
	return fmt.Sprintf("anchor:%s:%s", day, anchorID)
}

func makeNodeRecordID(day string, nodeID string) string {
	return fmt.Sprintf("node:%s:%s", day, nodeID)
}

func clampInt64(v int64, minVal int64, maxVal int64) int64 {
	if v < minVal {
		return minVal
	}
	if v > maxVal {
		return maxVal
	}
	return v
}

func cloneContainer(c ports.EncryptedContainer) ports.EncryptedContainer {
	return ports.EncryptedContainer{
		Scheme:     c.Scheme,
		DEKVersion: c.DEKVersion,
		Nonce:      append([]byte(nil), c.Nonce...),
		Ciphertext: append([]byte(nil), c.Ciphertext...),
	}
}
