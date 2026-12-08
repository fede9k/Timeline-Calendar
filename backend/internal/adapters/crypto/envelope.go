package crypto

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"

	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

const (
	KeySizeBytes   = 32 // AES-256
	NonceSizeBytes = 12 // 96-bit standard GCM nonce (NIST SP 800-38D)
)

var (
	ErrInvalidMasterKEK   = errors.New("master KEK must be exactly 32 bytes for AES-256-GCM")
	ErrIncompleteAAD      = errors.New("record AAD requires non-empty tenantID, table, and recordID")
	ErrUnsupportedScheme  = errors.New("server envelope cipher handles only scheme 1 (ServerEnvelopeAEAD)")
	ErrTenantKeyNotFound  = errors.New("tenant DEK not found")
	ErrTenantKeyShredded  = errors.New("tenant DEK has been crypto-shredded (GDPR erasure complete)")
	ErrDecryptionRejected = errors.New("AEAD authentication failed: tampered ciphertext or mismatched AAD")
)

type wrappedTenantKey struct {
	version      int
	wrappedNonce []byte
	wrappedDEK   []byte
	shredded     bool
}

// MemoryKeyStore stores KEK-wrapped tenant DEKs in memory (or backs tests / local runs before DB wiring).
type MemoryKeyStore struct {
	mu   sync.RWMutex
	keys map[string]*wrappedTenantKey
}

func NewMemoryKeyStore() *MemoryKeyStore {
	return &MemoryKeyStore{
		keys: make(map[string]*wrappedTenantKey),
	}
}

// EnvelopeService implements ports.EnvelopeCipher using stdlib AES-256-GCM with per-tenant wrapped DEKs.
type EnvelopeService struct {
	kek   [KeySizeBytes]byte
	store *MemoryKeyStore
}

func NewEnvelopeService(masterKEK []byte, store *MemoryKeyStore) (*EnvelopeService, error) {
	if len(masterKEK) != KeySizeBytes {
		return nil, ErrInvalidMasterKEK
	}
	if store == nil {
		store = NewMemoryKeyStore()
	}
	svc := &EnvelopeService{store: store}
	copy(svc.kek[:], masterKEK)
	return svc, nil
}

// ProvisionTenantDEK generates a fresh 256-bit CSPRNG DEK and wraps it under the Master KEK.
func (s *EnvelopeService) ProvisionTenantDEK(tenantID string) (int, error) {
	if tenantID == "" || strings.ContainsRune(tenantID, ':') || hasASCIIControl(tenantID) {
		return 0, errors.New("tenantID must be non-empty without colons or control characters")
	}

	rawDEK := make([]byte, KeySizeBytes)
	if _, err := io.ReadFull(rand.Reader, rawDEK); err != nil {
		return 0, fmt.Errorf("generate tenant DEK: %w", err)
	}
	defer zeroBytes(rawDEK)

	s.store.mu.Lock()
	defer s.store.mu.Unlock()

	version := 1
	if existing, ok := s.store.keys[tenantID]; ok {
		version = existing.version + 1
	}

	wrapAAD := buildWrapAAD(tenantID, version)
	nonce, wrapped, err := sealAES256GCM(s.kek[:], rawDEK, wrapAAD)
	if err != nil {
		return 0, fmt.Errorf("wrap tenant DEK: %w", err)
	}

	s.store.keys[tenantID] = &wrappedTenantKey{
		version:      version,
		wrappedNonce: nonce,
		wrappedDEK:   wrapped,
		shredded:     false,
	}
	return version, nil
}

func (s *EnvelopeService) SealRecord(_ context.Context, aad ports.RecordAAD, plaintext []byte) (ports.EncryptedContainer, error) {
	if err := validateAAD(aad); err != nil {
		return ports.EncryptedContainer{}, err
	}
	if aad.Scheme != ports.EncryptionSchemeServerEnvelopeAEAD {
		return ports.EncryptedContainer{}, ErrUnsupportedScheme
	}

	rawDEK, version, err := s.unwrapOrCreateTenantDEK(aad.TenantID)
	if err != nil {
		return ports.EncryptedContainer{}, err
	}
	defer zeroBytes(rawDEK)

	canonicalAAD := buildRecordAAD(aad, version)
	nonce, ciphertext, err := sealAES256GCM(rawDEK, plaintext, canonicalAAD)
	if err != nil {
		return ports.EncryptedContainer{}, err
	}

	return ports.EncryptedContainer{
		Scheme:     ports.EncryptionSchemeServerEnvelopeAEAD,
		DEKVersion: version,
		Nonce:      nonce,
		Ciphertext: ciphertext,
	}, nil
}

func (s *EnvelopeService) OpenRecord(_ context.Context, aad ports.RecordAAD, container ports.EncryptedContainer) ([]byte, error) {
	if err := validateAAD(aad); err != nil {
		return nil, err
	}
	if container.Scheme != ports.EncryptionSchemeServerEnvelopeAEAD || aad.Scheme != ports.EncryptionSchemeServerEnvelopeAEAD {
		return nil, ErrUnsupportedScheme
	}

	rawDEK, err := s.unwrapExistingTenantDEK(aad.TenantID, container.DEKVersion)
	if err != nil {
		return nil, err
	}
	defer zeroBytes(rawDEK)

	canonicalAAD := buildRecordAAD(aad, container.DEKVersion)
	plaintext, err := openAES256GCM(rawDEK, container.Nonce, container.Ciphertext, canonicalAAD)
	if err != nil {
		return nil, ErrDecryptionRejected
	}
	return plaintext, nil
}

// CryptoShredTenant zeroes wrapped DEK material so all live and backup ciphertexts for tenantID become undecryptable.
func (s *EnvelopeService) CryptoShredTenant(_ context.Context, tenantID string) error {
	s.store.mu.Lock()
	defer s.store.mu.Unlock()

	entry, ok := s.store.keys[tenantID]
	if !ok {
		return ErrTenantKeyNotFound
	}
	zeroBytes(entry.wrappedNonce)
	zeroBytes(entry.wrappedDEK)
	entry.wrappedNonce = nil
	entry.wrappedDEK = nil
	entry.shredded = true
	return nil
}

func (s *EnvelopeService) unwrapOrCreateTenantDEK(tenantID string) ([]byte, int, error) {
	s.store.mu.RLock()
	entry, ok := s.store.keys[tenantID]
	if ok {
		if entry.shredded {
			s.store.mu.RUnlock()
			return nil, 0, ErrTenantKeyShredded
		}
		version := entry.version
		nonceCopy := append([]byte(nil), entry.wrappedNonce...)
		wrappedCopy := append([]byte(nil), entry.wrappedDEK...)
		s.store.mu.RUnlock()

		dek, err := openAES256GCM(s.kek[:], nonceCopy, wrappedCopy, buildWrapAAD(tenantID, version))
		if err != nil {
			return nil, 0, fmt.Errorf("unwrap tenant DEK: %w", err)
		}
		return dek, version, nil
	}
	s.store.mu.RUnlock()

	if _, err := s.ProvisionTenantDEK(tenantID); err != nil {
		return nil, 0, err
	}
	return s.unwrapOrCreateTenantDEK(tenantID)
}

func (s *EnvelopeService) unwrapExistingTenantDEK(tenantID string, expectedVersion int) ([]byte, error) {
	s.store.mu.RLock()
	entry, ok := s.store.keys[tenantID]
	if !ok {
		s.store.mu.RUnlock()
		return nil, ErrTenantKeyNotFound
	}
	if entry.shredded {
		s.store.mu.RUnlock()
		return nil, ErrTenantKeyShredded
	}
	if entry.version != expectedVersion {
		s.store.mu.RUnlock()
		return nil, fmt.Errorf("DEK version mismatch: have %d, ciphertext requires %d", entry.version, expectedVersion)
	}
	nonceCopy := append([]byte(nil), entry.wrappedNonce...)
	wrappedCopy := append([]byte(nil), entry.wrappedDEK...)
	s.store.mu.RUnlock()

	dek, err := openAES256GCM(s.kek[:], nonceCopy, wrappedCopy, buildWrapAAD(tenantID, expectedVersion))
	if err != nil {
		return nil, ErrDecryptionRejected
	}
	return dek, nil
}

func validateAAD(aad ports.RecordAAD) error {
	if aad.TenantID == "" || aad.Table == "" || aad.RecordID == "" {
		return ErrIncompleteAAD
	}
	if strings.ContainsRune(aad.TenantID, ':') || strings.ContainsRune(aad.Table, ':') {
		return ErrIncompleteAAD
	}
	if hasASCIIControl(aad.TenantID) || hasASCIIControl(aad.Table) || hasASCIIControl(aad.RecordID) {
		return ErrIncompleteAAD
	}
	return nil
}

func hasASCIIControl(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] == 0x7f {
			return true
		}
	}
	return false
}

func buildWrapAAD(tenantID string, version int) []byte {
	return []byte(fmt.Sprintf("tlc:kek:tenant-dek:%s:v%d", tenantID, version))
}

func buildRecordAAD(aad ports.RecordAAD, dekVersion int) []byte {
	return []byte(fmt.Sprintf("tlc:pii:%s:%s:%s:s%d:v%d", aad.TenantID, aad.Table, aad.RecordID, aad.Scheme, dekVersion))
}

func sealAES256GCM(key []byte, plaintext []byte, aad []byte) ([]byte, []byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, fmt.Errorf("aes cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, nil, fmt.Errorf("gcm mode: %w", err)
	}
	nonce := make([]byte, NonceSizeBytes)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, nil, fmt.Errorf("csprng nonce: %w", err)
	}
	ciphertext := gcm.Seal(nil, nonce, plaintext, aad)
	return nonce, ciphertext, nil
}

func openAES256GCM(key []byte, nonce []byte, ciphertext []byte, aad []byte) ([]byte, error) {
	if len(nonce) != NonceSizeBytes {
		return nil, errors.New("invalid GCM nonce length")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return gcm.Open(nil, nonce, ciphertext, aad)
}

func zeroBytes(buf []byte) {
	for i := range buf {
		buf[i] = 0
	}
}
