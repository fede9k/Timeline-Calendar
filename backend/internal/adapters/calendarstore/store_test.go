package calendarstore_test

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/calendarstore"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/crypto"
	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

func TestCalendarStoreAEADEncryptionIsolationIdempotencyAndShredding(t *testing.T) {
	t.Parallel()

	kek := bytes.Repeat([]byte{0x42}, crypto.KeySizeBytes)
	cipherSvc, err := crypto.NewEnvelopeService(kek, nil)
	if err != nil {
		t.Fatalf("NewEnvelopeService: %v", err)
	}
	store := calendarstore.NewStore(cipherSvc)

	ctx := context.Background()
	tenantA := "11111111-1111-4111-8111-111111111111"
	tenantB := "22222222-2222-4222-8222-222222222222"

	seedMut := ports.CalendarMutation{
		MutationID: "seed-1",
		Type:       ports.CalendarMutationBatchSeed,
		Tracks: []ports.CalendarTrackDTO{
			{ID: "work", Name: "Lavoro Riservato", Color: "#3b82f6", Visible: true, SortOrder: 0},
		},
		Events: []ports.CalendarEventDTO{
			{
				ID:          "ev-1",
				UID:         "ev-1@test.local",
				TrackID:     "work",
				Title:       "Consiglio di Amministrazione Segreto",
				StartMin:    600,
				EndMin:      720,
				IsAllDay:    false,
				Location:    "Sala Consiglio Milano",
				Description: "Piano industriale riservato",
				Recurrence:  "NONE",
				Attendees:   []string{"ceo@azienda.it"},
			},
		},
	}

	snap1, err := store.ApplyMutation(ctx, tenantA, seedMut)
	if err != nil {
		t.Fatalf("ApplyMutation seed: %v", err)
	}
	if snap1.Revision != 1 || len(snap1.Tracks) != 1 || len(snap1.Events) != 1 {
		t.Fatalf("unexpected snapshot: %+v", snap1)
	}

	// Idempotent replay with same mutationId must not increment revision.
	replay, err := store.ApplyMutation(ctx, tenantA, seedMut)
	if err != nil {
		t.Fatalf("ApplyMutation replay: %v", err)
	}
	if !replay.IdempotentReplay || replay.Revision != 1 {
		t.Fatalf("expected idempotent replay at rev 1, got %+v", replay)
	}

	// Verify ciphertext at rest contains ZERO plaintext PII and rejects cross-tenant AAD opening.
	sealed := store.InspectRawContainersForAudit(tenantA)
	if len(sealed) != 2 {
		t.Fatalf("expected 2 sealed containers, got %d", len(sealed))
	}
	for _, rec := range sealed {
		if bytes.Contains(rec.Container.Ciphertext, []byte("Segreto")) ||
			bytes.Contains(rec.Container.Ciphertext, []byte("Milano")) ||
			bytes.Contains(rec.Container.Ciphertext, []byte("Lavoro")) {
			t.Fatal("SECURITY FAILURE: plaintext PII leaked into raw ciphertext container")
		}
		wrongTenantAAD := rec.AAD
		wrongTenantAAD.TenantID = tenantB
		if _, oErr := cipherSvc.OpenRecord(ctx, wrongTenantAAD, rec.Container); oErr == nil {
			t.Fatal("SECURITY FAILURE: cross-tenant AAD opened Tenant A ciphertext")
		}
	}

	// Cross-tenant isolation: Tenant B sees empty calendar.
	snapB, err := store.GetCalendar(ctx, tenantB)
	if err != nil {
		t.Fatalf("GetCalendar tenantB: %v", err)
	}
	if len(snapB.Tracks) != 0 || len(snapB.Events) != 0 {
		t.Fatalf("cross-tenant leak into Tenant B: %+v", snapB)
	}

	// Blade split event into two fixed-time clips.
	splitSnap, err := store.ApplyMutation(ctx, tenantA, ports.CalendarMutation{
		MutationID: "split-1",
		Type:       ports.CalendarMutationSplitEvent,
		EventID:    "ev-1",
		CutMin:     660,
		SecondID:   "ev-1-b",
	})
	if err != nil {
		t.Fatalf("SplitEvent: %v", err)
	}
	if len(splitSnap.Events) != 2 || splitSnap.Events[0].EndMin != 660 || splitSnap.Events[1].StartMin != 660 {
		t.Fatalf("unexpected blade split result: %+v", splitSnap.Events)
	}

	// Crypto-shredding Tenant A renders both old ciphertexts and future GetCalendar calls unusable.
	if err := store.EraseTenant(ctx, tenantA); err != nil {
		t.Fatalf("EraseTenant: %v", err)
	}
	if err := cipherSvc.CryptoShredTenant(ctx, tenantA); err != nil {
		t.Fatalf("CryptoShredTenant: %v", err)
	}
	for _, rec := range sealed {
		if _, oErr := cipherSvc.OpenRecord(ctx, rec.AAD, rec.Container); !errors.Is(oErr, crypto.ErrTenantKeyShredded) {
			t.Fatalf("expected ErrTenantKeyShredded on post-erasure container open, got %v", oErr)
		}
	}
	if _, gErr := store.GetCalendar(ctx, tenantA); !errors.Is(gErr, crypto.ErrTenantKeyShredded) {
		t.Fatalf("expected ErrTenantKeyShredded on GetCalendar after erasure, got %v", gErr)
	}
}
