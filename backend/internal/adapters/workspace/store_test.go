package workspace_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/crypto"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/workspace"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

func int64Ptr(v int64) *int64 {
	return &v
}

func newTestCipherAndStore(t *testing.T) (*crypto.EnvelopeService, *workspace.Store) {
	t.Helper()
	kek := make([]byte, crypto.KeySizeBytes)
	for i := range kek {
		kek[i] = byte(0xA0 + i)
	}
	cipherSvc, err := crypto.NewEnvelopeService(kek, nil)
	if err != nil {
		t.Fatalf("NewEnvelopeService: %v", err)
	}
	return cipherSvc, workspace.NewStore(cipherSvc)
}

func TestWorkspaceCommandLifecycleIdempotencyAndDurationMirror(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, store := newTestCipherAndStore(t)

	tenantID := "11111111-1111-1111-1111-111111111111"
	day := "2026-03-02"

	// Initial empty snapshot starts at revision 1, bounds 540..1140, playhead 540.
	initSnap, err := store.GetSnapshot(ctx, tenantID, day)
	if err != nil {
		t.Fatalf("GetSnapshot initial: %v", err)
	}
	if initSnap.Revision != 1 || initSnap.DayInPointMin != 540 || initSnap.DayOutPointMin != 1140 || initSnap.PlayheadMin != 540 {
		t.Fatalf("unexpected initial snapshot: %+v", initSnap)
	}

	// 1. ADD_POOL_ITEM #1
	addCmd1 := ports.WorkspaceCommand{
		CommandID:    "cmd-add-1",
		BaseRevision: 1,
		Type:         ports.CommandAddPoolItem,
		ItemID:       "task-arch",
		Title:        "Design Storage Engine",
		FirstFrame:   "Open schema migration SQL file",
		DurationMin:  60,
	}
	snap, err := store.ApplyCommand(ctx, tenantID, day, addCmd1)
	if err != nil {
		t.Fatalf("ADD_POOL_ITEM #1: %v", err)
	}
	if snap.Revision != 2 || snap.IdempotentReplay || len(snap.MediaPool) != 1 {
		t.Fatalf("unexpected post-add snapshot: %+v", snap)
	}

	// Idempotent replay of cmd-add-1 with original BaseRevision=1 must succeed without double-applying.
	replaySnap, err := store.ApplyCommand(ctx, tenantID, day, addCmd1)
	if err != nil {
		t.Fatalf("idempotent replay: %v", err)
	}
	if !replaySnap.IdempotentReplay || replaySnap.Revision != 2 || len(replaySnap.MediaPool) != 1 {
		t.Fatalf("expected idempotent replay at rev 2, got %+v", replaySnap)
	}

	// Stale BaseRevision=1 on a NEW commandId must fail with ErrRevisionConflict.
	_, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:    "cmd-stale",
		BaseRevision: 1,
		Type:         ports.CommandAddPoolItem,
		ItemID:       "task-stale",
		Title:        "Stale Item",
		DurationMin:  30,
	})
	if !errors.Is(err, ports.ErrRevisionConflict) {
		t.Fatalf("stale revision error = %v, want ErrRevisionConflict", err)
	}

	// 2. ADD_POOL_ITEM #2
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:    "cmd-add-2",
		BaseRevision: snap.Revision,
		Type:         ports.CommandAddPoolItem,
		ItemID:       "task-review",
		Title:        "Review Pull Request",
		FirstFrame:   "Open PR diff tab",
		DurationMin:  40,
	})
	if err != nil {
		t.Fatalf("ADD_POOL_ITEM #2: %v", err)
	}

	// 3. SCHEDULE_POOL_ITEM for both items
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:         "cmd-sched-1",
		BaseRevision:      snap.Revision,
		Type:              ports.CommandSchedulePoolItem,
		PoolItemID:        "task-arch",
		MinViableSliceMin: 15,
		SplitPolicy:       model.SplitPolicyAutoSplit,
	})
	if err != nil {
		t.Fatalf("SCHEDULE_POOL_ITEM #1: %v", err)
	}
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:         "cmd-sched-2",
		BaseRevision:      snap.Revision,
		Type:              ports.CommandSchedulePoolItem,
		PoolItemID:        "task-review",
		MinViableSliceMin: 10,
		SplitPolicy:       model.SplitPolicyAutoSplit,
	})
	if err != nil {
		t.Fatalf("SCHEDULE_POOL_ITEM #2: %v", err)
	}
	if len(snap.Storyline) != 2 || len(snap.MediaPool) != 0 {
		t.Fatalf("expected 2 storyline clips and 0 pool items, got %+v", snap)
	}

	// 4. PUSH_RIPPLE_15M extends active clip ("task-arch") from 60m to 75m (540..615), pushing "task-review" to 615..655.
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:    "cmd-push-15",
		BaseRevision: snap.Revision,
		Type:         ports.CommandPushRipple15M,
	})
	if err != nil {
		t.Fatalf("PUSH_RIPPLE_15M: %v", err)
	}
	if snap.Storyline[0].TargetDurationMin != 75 || snap.Layout.ScheduledSlices[1].StartMin != 615 {
		t.Fatalf("unexpected ripple result: storyline=%+v slices=%+v", snap.Storyline, snap.Layout.ScheduledSlices)
	}

	// 5. SET_SPLIT_POLICY toggles "task-review" to JUMP_OVER without mutating TargetDurationMin.
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:    "cmd-policy",
		BaseRevision: snap.Revision,
		Type:         ports.CommandSetSplitPolicy,
		ClipID:       "task-review",
		SplitPolicy:  model.SplitPolicyJumpOver,
	})
	if err != nil {
		t.Fatalf("SET_SPLIT_POLICY: %v", err)
	}
	if snap.Storyline[1].SplitPolicy != model.SplitPolicyJumpOver || snap.Storyline[1].TargetDurationMin != 40 {
		t.Fatalf("unexpected split policy state: %+v", snap.Storyline[1])
	}

	// 6. COMPLETE_ACTIVE_EARLY at 585 (45m elapsed on "Design Storage Engine"):
	//    - removes "task-arch"
	//    - advances playheadMin to 585
	//    - pulls "task-review" earlier to 585..625
	//    - records private duration observation: durationMirrorHints["design storage engine"] == 45
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:      "cmd-complete-1",
		BaseRevision:   snap.Revision,
		Type:           ports.CommandCompleteActiveEarly,
		CompletedAtMin: int64Ptr(585),
	})
	if err != nil {
		t.Fatalf("COMPLETE_ACTIVE_EARLY: %v", err)
	}
	if snap.PlayheadMin != 585 || len(snap.Storyline) != 1 || snap.Layout.ScheduledSlices[0].StartMin != 585 {
		t.Fatalf("expected pull-ripple to 585, got playhead=%d slices=%+v", snap.PlayheadMin, snap.Layout.ScheduledSlices)
	}
	if gotHint := snap.DurationMirrorHints["design storage engine"]; gotHint != 45 {
		t.Fatalf("durationMirrorHints['design storage engine'] = %d, want 45 (map=%v)", gotHint, snap.DurationMirrorHints)
	}

	// 7. MICRO_SLICE_5M splits active "task-review" (40m) into 5m JUMP_OVER storyline slice + 35m remainder in mediaPool.
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:    "cmd-micro",
		BaseRevision: snap.Revision,
		Type:         ports.CommandMicroSlice5M,
	})
	if err != nil {
		t.Fatalf("MICRO_SLICE_5M: %v", err)
	}
	if len(snap.Storyline) != 1 || snap.Storyline[0].TargetDurationMin != 5 || snap.Storyline[0].SplitPolicy != model.SplitPolicyJumpOver {
		t.Fatalf("unexpected micro-slice storyline: %+v", snap.Storyline)
	}
	if len(snap.MediaPool) != 1 || snap.MediaPool[0].DurationMin != 35 || snap.MediaPool[0].ParentTaskID != "task-review" {
		t.Fatalf("unexpected micro-slice mediaPool: %+v", snap.MediaPool)
	}

	// 8. UNSCHEDULE_TO_POOL moves the 5m slice back to mediaPool.
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:    "cmd-unsched",
		BaseRevision: snap.Revision,
		Type:         ports.CommandUnscheduleToPool,
		ClipID:       snap.Storyline[0].ID,
	})
	if err != nil {
		t.Fatalf("UNSCHEDULE_TO_POOL: %v", err)
	}
	if len(snap.Storyline) != 0 || len(snap.MediaPool) != 2 {
		t.Fatalf("expected empty storyline and 2 pool items, got %+v", snap)
	}

	// 9. SCRUB_PLAYHEAD moves playhead to 630.
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:    "cmd-scrub",
		BaseRevision: snap.Revision,
		Type:         ports.CommandScrubPlayhead,
		PlayheadMin:  int64Ptr(630),
	})
	if err != nil {
		t.Fatalf("SCRUB_PLAYHEAD: %v", err)
	}
	if snap.PlayheadMin != 630 {
		t.Fatalf("PlayheadMin = %d, want 630", snap.PlayheadMin)
	}
}

func TestICSImportBufferPreservationAndHardLockedAnchorGuard(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, store := newTestCipherAndStore(t)

	tenantID := "11111111-1111-1111-1111-111111111111"
	day := "2026-03-02"

	icsV1 := strings.Join([]string{
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"BEGIN:VEVENT",
		"UID:anchor-board-call",
		"SUMMARY:Board Sync",
		"LOCATION:Conference Room A",
		"ORGANIZER:mailto:chair@example.com",
		"ATTENDEE:mailto:guest@example.com",
		"DTSTART:20260302T100000Z",
		"DTEND:20260302T110000Z",
		"END:VEVENT",
		"BEGIN:VEVENT",
		"UID:other-day-event",
		"SUMMARY:Tomorrow Event",
		"DTSTART:20260303T100000Z",
		"DTEND:20260303T110000Z",
		"END:VEVENT",
		"BEGIN:VTODO",
		"UID:todo-spec",
		"SUMMARY:Write API Contract",
		"DESCRIPTION:\\n  Open docs/API.md in editor\\nAdd examples",
		"DURATION:PT50M",
		"END:VTODO",
		"BEGIN:VTODO",
		"UID:todo-no-desc",
		"SUMMARY:Quick Cleanup",
		"END:VTODO",
		"END:VCALENDAR",
	}, "\r\n")

	snap, err := store.ImportICS(ctx, tenantID, day, []byte(icsV1))
	if err != nil {
		t.Fatalf("ImportICS v1: %v", err)
	}
	if snap.Revision != 2 {
		t.Fatalf("expected revision 2 after import, got %d", snap.Revision)
	}
	if len(snap.Anchors) != 1 || snap.Anchors[0].UID != "anchor-board-call" {
		t.Fatalf("expected 1 matching day anchor, got %+v", snap.Anchors)
	}
	if snap.Anchors[0].StartMin != 600 || snap.Anchors[0].EndMin != 660 || snap.Anchors[0].Class != model.AnchorClassHardLockedAnchor {
		t.Fatalf("unexpected imported anchor: %+v", snap.Anchors[0])
	}
	if len(snap.MediaPool) != 2 {
		t.Fatalf("expected 2 VTODO items in mediaPool, got %+v", snap.MediaPool)
	}
	if snap.MediaPool[0].FirstFrame != "Open docs/API.md in editor" || snap.MediaPool[0].DurationMin != 50 {
		t.Fatalf("unexpected VTODO #1 projection: %+v", snap.MediaPool[0])
	}
	if snap.MediaPool[1].FirstFrame != "Apri l'elemento ed esegui il primo passo concreto" || snap.MediaPool[1].DurationMin != 30 {
		t.Fatalf("unexpected VTODO #2 default firstFrame/duration: %+v", snap.MediaPool[1])
	}

	// Adjust local Layer-B J/L buffers on the read-only external anchor.
	snap, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:     "cmd-buf-1",
		BaseRevision:  snap.Revision,
		Type:          ports.CommandAdjustAnchorBuffer,
		AnchorID:      "anchor-board-call",
		PreBufferMin:  int64Ptr(15),
		PostBufferMin: int64Ptr(10),
	})
	if err != nil {
		t.Fatalf("ADJUST_ANCHOR_BUFFER: %v", err)
	}
	if snap.Anchors[0].PreBufferMin != 15 || snap.Anchors[0].PostBufferMin != 10 {
		t.Fatalf("expected buffers 15/10, got %+v", snap.Anchors[0])
	}

	// Attempting automatic magnetic ripple on HARD_LOCKED_ANCHOR MUST fail with model.ErrHardLockedRippleForbidden.
	_, err = store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:    "cmd-forbidden-ripple",
		BaseRevision: snap.Revision,
		Type:         ports.CommandRippleAnchor,
		AnchorID:     "anchor-board-call",
		DeltaMin:     int64Ptr(15),
	})
	if !errors.Is(err, model.ErrHardLockedRippleForbidden) {
		t.Fatalf("RIPPLE_ANCHOR on hard-locked anchor error = %v, want ErrHardLockedRippleForbidden", err)
	}

	// Re-import updated .ics feed for the same UID: Layer-A summary updates while Layer-B J/L buffers (15/10) stay intact!
	icsV2 := strings.Replace(icsV1, "SUMMARY:Board Sync", "SUMMARY:Board Sync (Updated Room)", 1)
	snap, err = store.ImportICS(ctx, tenantID, day, []byte(icsV2))
	if err != nil {
		t.Fatalf("ImportICS v2: %v", err)
	}
	if snap.Anchors[0].Title != "Board Sync (Updated Room)" {
		t.Fatalf("expected updated summary, got %q", snap.Anchors[0].Title)
	}
	if snap.Anchors[0].PreBufferMin != 15 || snap.Anchors[0].PostBufferMin != 10 {
		t.Fatalf("J/L buffers lost across .ics re-import: %+v", snap.Anchors[0])
	}
}

func TestZeroPlaintextPIIAtRestAndEraseTenantCryptoShredding(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	cipherSvc, store := newTestCipherAndStore(t)

	tenantA := "11111111-1111-1111-1111-111111111111"
	tenantB := "22222222-2222-2222-2222-222222222222"
	day := "2026-03-02"

	secretEventTitle := "CONFIDENTIAL_ACQUISITION_MEETING_ALPHA"
	secretLocation := "PRIVATE_VAULT_FLOOR_9"
	secretDescription := "SENSITIVE_AGENDA_NOTES_XYZ"
	secretTaskTitle := "CONFIDENTIAL_KEY_ROTATION_TASK"
	secretFirstFrame := "OPEN_HSM_RUNBOOK_STEP_ONE"

	rawICS := strings.Join([]string{
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"BEGIN:VEVENT",
		"UID:ev-secret-1",
		"SUMMARY:" + secretEventTitle,
		"DESCRIPTION:" + secretDescription,
		"LOCATION:" + secretLocation,
		"DTSTART:20260302T130000Z",
		"DTEND:20260302T140000Z",
		"END:VEVENT",
		"END:VCALENDAR",
	}, "\r\n")

	if _, err := store.ImportICS(ctx, tenantA, day, []byte(rawICS)); err != nil {
		t.Fatalf("ImportICS tenantA: %v", err)
	}
	if _, err := store.ApplyCommand(ctx, tenantA, day, ports.WorkspaceCommand{
		CommandID:   "cmd-a-1",
		Type:        ports.CommandAddPoolItem,
		ItemID:      "pool-secret-1",
		Title:       secretTaskTitle,
		FirstFrame:  secretFirstFrame,
		DurationMin: 45,
	}); err != nil {
		t.Fatalf("ApplyCommand tenantA: %v", err)
	}

	// Seed Tenant B independently to prove cross-tenant isolation during erasure.
	if _, err := store.ApplyCommand(ctx, tenantB, day, ports.WorkspaceCommand{
		CommandID:   "cmd-b-1",
		Type:        ports.CommandAddPoolItem,
		ItemID:      "pool-b-1",
		Title:       "Tenant B Independent Work",
		FirstFrame:  "Open Tenant B workspace",
		DurationMin: 30,
	}); err != nil {
		t.Fatalf("ApplyCommand tenantB: %v", err)
	}

	// 1. Prove ZERO plaintext PII strings exist anywhere in Store memory dump at rest.
	memoryDump := fmt.Sprintf("%#v", store)
	for _, secret := range []string{
		secretEventTitle,
		secretLocation,
		secretDescription,
		secretTaskTitle,
		secretFirstFrame,
		"BEGIN:VCALENDAR",
	} {
		if strings.Contains(memoryDump, secret) {
			t.Fatalf("SECURITY INVARIANT VIOLATION: plaintext PII %q found in Store at rest", secret)
		}
	}

	// 2. Capture raw ports.EncryptedContainer records BEFORE EraseTenant (simulating DB backup / WAL capture).
	capturedRecords := store.InspectSealedRecords(tenantA, day)
	if len(capturedRecords) < 3 {
		t.Fatalf("expected >= 3 sealed records (feed, anchor, pool item), got %d", len(capturedRecords))
	}
	for i, rec := range capturedRecords {
		if rec.AAD.Table != "rfc5545_items" && rec.AAD.Table != "magnetic_storyline_nodes" {
			t.Fatalf("record[%d] unexpected AAD table %q", i, rec.AAD.Table)
		}
		if _, err := cipherSvc.OpenRecord(ctx, rec.AAD, rec.Container); err != nil {
			t.Fatalf("pre-erasure OpenRecord[%d] failed unexpectedly: %v", i, err)
		}
	}

	// 3. Execute EraseTenant (GDPR Art. 17 relational wipe + DEK Crypto-Shredding).
	if err := store.EraseTenant(ctx, tenantA); err != nil {
		t.Fatalf("EraseTenant(tenantA): %v", err)
	}

	// 4. Verify live Store records for tenantA are wiped.
	if remaining := store.InspectSealedRecords(tenantA, day); len(remaining) != 0 {
		t.Fatalf("expected 0 remaining records after EraseTenant, got %d", len(remaining))
	}

	// 5. Prove EVERY captured historical EncryptedContainer now fails OpenRecord with crypto.ErrTenantKeyShredded!
	for i, rec := range capturedRecords {
		_, err := cipherSvc.OpenRecord(ctx, rec.AAD, rec.Container)
		if !errors.Is(err, crypto.ErrTenantKeyShredded) {
			t.Fatalf("post-erasure OpenRecord[%d] error = %v, want crypto.ErrTenantKeyShredded", i, err)
		}
	}

	// 6. Verify Tenant B remains completely unaffected and decryptable.
	snapB, err := store.GetSnapshot(ctx, tenantB, day)
	if err != nil {
		t.Fatalf("GetSnapshot(tenantB) after erasing tenantA: %v", err)
	}
	if len(snapB.MediaPool) != 1 || snapB.MediaPool[0].Title != "Tenant B Independent Work" {
		t.Fatalf("unexpected tenantB snapshot: %+v", snapB)
	}
}

func TestStoreConcurrentAccessSafety(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, store := newTestCipherAndStore(t)

	tenantID := "11111111-1111-1111-1111-111111111111"
	day := "2026-03-02"

	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			cmd := ports.WorkspaceCommand{
				CommandID:   fmt.Sprintf("cmd-w-%d", worker),
				Type:        ports.CommandAddPoolItem,
				ItemID:      fmt.Sprintf("item-w-%d", worker),
				Title:       fmt.Sprintf("Parallel Block %d", worker),
				FirstFrame:  "Open file",
				DurationMin: 20,
			}
			if _, err := store.ApplyCommand(ctx, tenantID, day, cmd); err != nil {
				t.Errorf("worker %d ApplyCommand: %v", worker, err)
			}
			if _, err := store.GetSnapshot(ctx, tenantID, day); err != nil {
				t.Errorf("worker %d GetSnapshot: %v", worker, err)
			}
		}(i)
	}
	wg.Wait()

	finalSnap, err := store.GetSnapshot(ctx, tenantID, day)
	if err != nil {
		t.Fatalf("GetSnapshot final: %v", err)
	}
	if len(finalSnap.MediaPool) != 16 || finalSnap.Revision != 17 {
		t.Fatalf("expected 16 items and revision 17, got items=%d rev=%d", len(finalSnap.MediaPool), finalSnap.Revision)
	}

	// Oversized command fields must be rejected deterministically.
	if _, err := store.ApplyCommand(ctx, tenantID, day, ports.WorkspaceCommand{
		CommandID:   strings.Repeat("c", 200),
		Type:        ports.CommandAddPoolItem,
		Title:       "Valid",
		DurationMin: 15,
	}); !errors.Is(err, ports.ErrInvalidCommand) {
		t.Fatalf("oversized CommandID err = %v, want ErrInvalidCommand", err)
	}
}
