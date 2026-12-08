package main

import (
	"bytes"
	"encoding/hex"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/crypto"
)

func TestLoadOrGenerateMasterKEK(t *testing.T) {
	t.Parallel()

	// 1. Ephemeral CSPRNG fallback when unset.
	k1, ephemeral1, err := loadOrGenerateMasterKEK("")
	if err != nil || !ephemeral1 || len(k1) != crypto.KeySizeBytes {
		t.Fatalf("ephemeral #1 err=%v ephemeral=%v len=%d", err, ephemeral1, len(k1))
	}
	k2, ephemeral2, err := loadOrGenerateMasterKEK("   ")
	if err != nil || !ephemeral2 || len(k2) != crypto.KeySizeBytes {
		t.Fatalf("ephemeral #2 err=%v ephemeral=%v len=%d", err, ephemeral2, len(k2))
	}
	if bytes.Equal(k1, k2) {
		t.Fatal("expected distinct CSPRNG ephemeral KEKs")
	}

	// 2. Explicit 64-hex-char (32-byte) Master KEK.
	raw := bytes.Repeat([]byte{0x42}, crypto.KeySizeBytes)
	validHex := hex.EncodeToString(raw)
	got, ephemeral, err := loadOrGenerateMasterKEK(validHex)
	if err != nil || ephemeral || !bytes.Equal(got, raw) {
		t.Fatalf("explicit hex err=%v ephemeral=%v match=%v", err, ephemeral, bytes.Equal(got, raw))
	}

	// 3. Invalid length or non-hex characters must fail without leaking input.
	if _, _, err := loadOrGenerateMasterKEK("deadbeef"); err == nil {
		t.Fatal("expected error on short hex KEK")
	}
	badHex := "zz" + validHex[2:]
	if _, _, err := loadOrGenerateMasterKEK(badHex); err == nil {
		t.Fatal("expected error on malformed hex KEK")
	}
}
