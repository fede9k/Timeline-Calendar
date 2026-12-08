package crypto_test

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/crypto"
	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

func testMasterKEK() []byte {
	kek := make([]byte, crypto.KeySizeBytes)
	for i := range kek {
		kek[i] = byte(i + 1)
	}
	return kek
}

func TestEnvelopeSealOpenAndNonceUniqueness(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	svc, err := crypto.NewEnvelopeService(testMasterKEK(), nil)
	if err != nil {
		t.Fatalf("NewEnvelopeService: %v", err)
	}

	aad := ports.RecordAAD{
		TenantID: "11111111-1111-1111-1111-111111111111",
		Table:    "magnetic_storyline_nodes",
		RecordID: "aaaa1111-2222-3333-4444-555555555555",
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}
	payload := []byte(`{"title":"Architecture Deep Work","firstFrame":"Open ADR-01 markdown file"}`)

	c1, err := svc.SealRecord(ctx, aad, payload)
	if err != nil {
		t.Fatalf("SealRecord #1: %v", err)
	}
	c2, err := svc.SealRecord(ctx, aad, payload)
	if err != nil {
		t.Fatalf("SealRecord #2: %v", err)
	}

	if bytes.Equal(c1.Nonce, c2.Nonce) {
		t.Fatal("expected distinct CSPRNG nonces across consecutive encryptions")
	}

	opened, err := svc.OpenRecord(ctx, aad, c1)
	if err != nil {
		t.Fatalf("OpenRecord: %v", err)
	}
	if !bytes.Equal(opened, payload) {
		t.Fatalf("decrypted payload mismatch: got %q, want %q", opened, payload)
	}
}

func TestEnvelopeRejectsTamperAndAADTransplant(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	svc, err := crypto.NewEnvelopeService(testMasterKEK(), nil)
	if err != nil {
		t.Fatalf("NewEnvelopeService: %v", err)
	}

	aad := ports.RecordAAD{
		TenantID: "11111111-1111-1111-1111-111111111111",
		Table:    "rfc5545_items",
		RecordID: "rec-001",
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}
	sealed, err := svc.SealRecord(ctx, aad, []byte(`{"title":"Board Call"}`))
	if err != nil {
		t.Fatalf("SealRecord: %v", err)
	}

	// 1. Transplant ciphertext into another record of the SAME tenant -> must fail AAD check.
	transplantedRecordAAD := aad
	transplantedRecordAAD.RecordID = "rec-002"
	if _, err := svc.OpenRecord(ctx, transplantedRecordAAD, sealed); !errors.Is(err, crypto.ErrDecryptionRejected) {
		t.Fatalf("expected ErrDecryptionRejected on record transplant, got %v", err)
	}

	// 2. Transplant ciphertext into another table -> must fail AAD check.
	transplantedTableAAD := aad
	transplantedTableAAD.Table = "magnetic_storyline_nodes"
	if _, err := svc.OpenRecord(ctx, transplantedTableAAD, sealed); !errors.Is(err, crypto.ErrDecryptionRejected) {
		t.Fatalf("expected ErrDecryptionRejected on table transplant, got %v", err)
	}

	// 3. Transplant ciphertext across tenants -> must fail decryption (distinct tenant DEK + AAD).
	_, err = svc.ProvisionTenantDEK("22222222-2222-2222-2222-222222222222")
	if err != nil {
		t.Fatalf("ProvisionTenantDEK tenantB: %v", err)
	}
	transplantedTenantAAD := aad
	transplantedTenantAAD.TenantID = "22222222-2222-2222-2222-222222222222"
	if _, err := svc.OpenRecord(ctx, transplantedTenantAAD, sealed); !errors.Is(err, crypto.ErrDecryptionRejected) {
		t.Fatalf("expected ErrDecryptionRejected on cross-tenant transplant, got %v", err)
	}

	// 4. Reject delimiter injection in TenantID or Table to guarantee injective canonical AAD tuples.
	injectedAAD := aad
	injectedAAD.Table = "rfc5545_items:injected"
	if _, err := svc.SealRecord(ctx, injectedAAD, []byte(`{}`)); !errors.Is(err, crypto.ErrIncompleteAAD) {
		t.Fatalf("expected ErrIncompleteAAD on colon in Table, got %v", err)
	}

	// 5. Bit-flip ciphertext tamper -> must fail GCM tag verification.
	tampered := sealed
	tampered.Ciphertext = append([]byte(nil), sealed.Ciphertext...)
	tampered.Ciphertext[0] ^= 0xFF
	if _, err := svc.OpenRecord(ctx, aad, tampered); !errors.Is(err, crypto.ErrDecryptionRejected) {
		t.Fatalf("expected ErrDecryptionRejected on ciphertext bit-flip, got %v", err)
	}
}

func TestCryptoShredTenantRendersHistoricalCiphertextUndecryptable(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	svc, err := crypto.NewEnvelopeService(testMasterKEK(), nil)
	if err != nil {
		t.Fatalf("NewEnvelopeService: %v", err)
	}

	tenantA := "11111111-1111-1111-1111-111111111111"
	tenantB := "22222222-2222-2222-2222-222222222222"

	aadA := ports.RecordAAD{
		TenantID: tenantA,
		Table:    "rfc5545_items",
		RecordID: "ev-a",
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}
	aadB := ports.RecordAAD{
		TenantID: tenantB,
		Table:    "rfc5545_items",
		RecordID: "ev-b",
		Scheme:   ports.EncryptionSchemeServerEnvelopeAEAD,
	}

	backupCiphertextA, err := svc.SealRecord(ctx, aadA, []byte("private-location-a"))
	if err != nil {
		t.Fatalf("SealRecord tenantA: %v", err)
	}
	backupCiphertextB, err := svc.SealRecord(ctx, aadB, []byte("private-location-b"))
	if err != nil {
		t.Fatalf("SealRecord tenantB: %v", err)
	}

	if err := svc.CryptoShredTenant(ctx, tenantA); err != nil {
		t.Fatalf("CryptoShredTenant: %v", err)
	}

	if _, err := svc.OpenRecord(ctx, aadA, backupCiphertextA); !errors.Is(err, crypto.ErrTenantKeyShredded) {
		t.Fatalf("expected ErrTenantKeyShredded after GDPR shredding, got %v", err)
	}

	// Tenant B must remain completely unaffected.
	gotB, err := svc.OpenRecord(ctx, aadB, backupCiphertextB)
	if err != nil {
		t.Fatalf("OpenRecord tenantB after shredding tenantA: %v", err)
	}
	if string(gotB) != "private-location-b" {
		t.Fatalf("unexpected tenantB plaintext: %q", string(gotB))
	}
}
