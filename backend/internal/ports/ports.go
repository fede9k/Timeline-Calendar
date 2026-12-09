package ports

import (
	"context"
	"errors"
	"time"

	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
)

// EncryptionScheme identifies whether PII ciphertext was sealed by Server Envelope AEAD or Client WebCrypto Vault.
type EncryptionScheme int16

const (
	EncryptionSchemeServerEnvelopeAEAD EncryptionScheme = 1
	EncryptionSchemeClientVaultE2EE    EncryptionScheme = 2
)

// EncryptedContainer mirrors the PostgreSQL typed ciphertext columns.
type EncryptedContainer struct {
	Scheme     EncryptionScheme
	DEKVersion int
	Nonce      []byte
	Ciphertext []byte
}

// RecordAAD binds ciphertext to a specific tenant, table, and primary key to defeat ciphertext transplanting.
type RecordAAD struct {
	TenantID string
	Table    string
	RecordID string
	Scheme   EncryptionScheme
}

// EnvelopeCipher seals and opens tenant PII payloads and executes GDPR Art. 17 Crypto-Shredding.
type EnvelopeCipher interface {
	SealRecord(ctx context.Context, aad RecordAAD, plaintext []byte) (EncryptedContainer, error)
	OpenRecord(ctx context.Context, aad RecordAAD, container EncryptedContainer) ([]byte, error)
	CryptoShredTenant(ctx context.Context, tenantID string) error
}

// ParsedICSItem carries transient RFC 5545 attributes produced by the read-only .ics parser prior to envelope encryption.
type ParsedICSItem struct {
	Meta        model.RFC5545ItemMeta
	Class       model.AnchorClass
	UID         string
	Summary     string
	Description string
	Location    string
	RRule       string
	StartUTC    time.Time
	EndUTC      time.Time
	HasStart    bool
	HasEnd      bool
	DurationMin int64
}

// ICSFeedImporter defines the Phase 1 read-only .ics / webcal import boundary.
type ICSFeedImporter interface {
	ParseReadOnlyFeed(ctx context.Context, rawICS []byte) ([]model.RFC5545ItemMeta, error)
	ParseItems(ctx context.Context, rawICS []byte) ([]ParsedICSItem, error)
}

// CommandType enumerates idempotent Layer-B workspace intent commands.
type CommandType string

const (
	CommandAddPoolItem         CommandType = "ADD_POOL_ITEM"
	CommandSchedulePoolItem    CommandType = "SCHEDULE_POOL_ITEM"
	CommandUnscheduleToPool    CommandType = "UNSCHEDULE_TO_POOL"
	CommandPushRipple15M       CommandType = "PUSH_RIPPLE_15M"
	CommandCompleteActiveEarly CommandType = "COMPLETE_ACTIVE_EARLY"
	CommandMicroSlice5M        CommandType = "MICRO_SLICE_5M"
	CommandSetSplitPolicy      CommandType = "SET_SPLIT_POLICY"
	CommandAdjustAnchorBuffer  CommandType = "ADJUST_ANCHOR_BUFFER"
	CommandRippleAnchor        CommandType = "RIPPLE_ANCHOR"
	CommandScrubPlayhead       CommandType = "SCRUB_PLAYHEAD"
	CommandConfigureHorizon    CommandType = "CONFIGURE_HORIZON"
)

var (
	ErrRevisionConflict = errors.New("workspace revision conflict: stale baseRevision")
	ErrInvalidDayDate   = errors.New("day must be a valid YYYY-MM-DD calendar date")
	ErrInvalidCommand   = errors.New("invalid workspace intent command parameters")
	ErrItemNotFound     = errors.New("target workspace item not found")
	ErrDuplicateItemID  = errors.New("workspace item ID already exists")
)

// WorkspaceCommand represents an idempotent Layer-B intent mutation request.
type WorkspaceCommand struct {
	CommandID         string            `json:"commandId"`
	BaseRevision      int64             `json:"baseRevision"`
	Type              CommandType       `json:"type"`
	Kind              CommandType       `json:"kind,omitempty"`
	ItemID            string            `json:"itemId,omitempty"`
	PoolItemID        string            `json:"poolItemId,omitempty"`
	ClipID            string            `json:"clipId,omitempty"`
	AnchorID          string            `json:"anchorId,omitempty"`
	Title             string            `json:"title,omitempty"`
	FirstFrame        string            `json:"firstFrame,omitempty"`
	DurationMin       int64             `json:"durationMin,omitempty"`
	MinViableSliceMin int64             `json:"minViableSliceMin,omitempty"`
	SplitPolicy       model.SplitPolicy `json:"splitPolicy,omitempty"`
	EarliestStartMin  int64             `json:"earliestStartMin,omitempty"`
	HorizonDays       int               `json:"horizonDays,omitempty"`
	CompletedAtMin    *int64            `json:"completedAtMin,omitempty"`
	PreBufferMin      *int64            `json:"preBufferMin,omitempty"`
	PostBufferMin     *int64            `json:"postBufferMin,omitempty"`
	PlayheadMin       *int64            `json:"playheadMin,omitempty"`
	DeltaMin          *int64            `json:"deltaMin,omitempty"`
}

// WorkspaceAnchor is the decrypted tenant-scoped projection of a Dual-Layer anchor.
type WorkspaceAnchor struct {
	ID                   string            `json:"id"`
	UID                  string            `json:"uid"`
	Class                model.AnchorClass `json:"class"`
	Title                string            `json:"title"`
	Description          string            `json:"description,omitempty"`
	Location             string            `json:"location,omitempty"`
	StartMin             int64             `json:"startMin"`
	EndMin               int64             `json:"endMin"`
	PreBufferMin         int64             `json:"preBufferMin"`
	PostBufferMin        int64             `json:"postBufferMin"`
	IsAllDay             bool              `json:"isAllDay"`
	IsTransparent        bool              `json:"isTransparent"`
	HasExternalAttendees bool              `json:"hasExternalAttendees"`
	SourceReadonly       bool              `json:"sourceReadonly"`
	RRule                string            `json:"rrule,omitempty"`
}

// WorkspaceStorylineItem is the decrypted tenant-scoped projection of a scheduled Layer-B storyline clip.
type WorkspaceStorylineItem struct {
	ID                string            `json:"id"`
	Title             string            `json:"title"`
	FirstFrame        string            `json:"firstFrame"`
	TargetDurationMin int64             `json:"targetDurationMin"`
	MinViableSliceMin int64             `json:"minViableSliceMin"`
	SplitPolicy       model.SplitPolicy `json:"splitPolicy"`
	EarliestStartMin  int64             `json:"earliestStartMin,omitempty"`
}

// WorkspacePoolItem is the decrypted tenant-scoped projection of an unscheduled Media Pool item.
type WorkspacePoolItem struct {
	ID           string `json:"id"`
	ParentTaskID string `json:"parentTaskId"`
	Title        string `json:"title"`
	FirstFrame   string `json:"firstFrame"`
	DurationMin  int64  `json:"durationMin"`
}

// WorkspaceSnapshot is the full tenant-isolated day state returned by workspace queries and mutations.
type WorkspaceSnapshot struct {
	Day                 string                   `json:"day"`
	HorizonDays         int                      `json:"horizonDays,omitempty"`
	Revision            int64                    `json:"revision"`
	IdempotentReplay    bool                     `json:"idempotentReplay"`
	DayInPointMin       int64                    `json:"dayInPointMin"`
	DayOutPointMin      int64                    `json:"dayOutPointMin"`
	PlayheadMin         int64                    `json:"playheadMin"`
	Anchors             []WorkspaceAnchor        `json:"anchors"`
	Storyline           []WorkspaceStorylineItem `json:"storyline"`
	MediaPool           []WorkspacePoolItem      `json:"mediaPool"`
	DurationMirrorHints map[string]int64         `json:"durationMirrorHints"`
	Layout              model.SolveOutput        `json:"layout"`
}

// SealedRecordSnapshot captures a copy of an at-rest ciphertext container and its associated AAD for audit/erasure verification.
type SealedRecordSnapshot struct {
	AAD       RecordAAD
	Container EncryptedContainer
}

// WorkspaceStore defines the encrypted Dual-Layer workspace and idempotent command port.
type WorkspaceStore interface {
	GetSnapshot(ctx context.Context, tenantID string, day string) (WorkspaceSnapshot, error)
	ApplyCommand(ctx context.Context, tenantID string, day string, cmd WorkspaceCommand) (WorkspaceSnapshot, error)
	ImportICS(ctx context.Context, tenantID string, day string, rawICS []byte) (WorkspaceSnapshot, error)
	EraseTenant(ctx context.Context, tenantID string) error
}
