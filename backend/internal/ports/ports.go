package ports

import (
	"context"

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

// ICSFeedImporter defines the Phase 1 read-only .ics / webcal import boundary.
type ICSFeedImporter interface {
	ParseReadOnlyFeed(ctx context.Context, rawICS []byte) ([]model.RFC5545ItemMeta, error)
}
