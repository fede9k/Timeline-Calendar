package httpapi_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/httpapi"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
)

func TestHealthzAndSecurityHeaders(t *testing.T) {
	t.Parallel()

	srv := httpapi.NewHandler()
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	rec := httptest.NewRecorder()

	srv.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /healthz status = %d, want 200", rec.Code)
	}

	requiredHeaders := []string{
		"Content-Security-Policy",
		"Strict-Transport-Security",
		"X-Content-Type-Options",
		"X-Frame-Options",
		"Referrer-Policy",
		"Permissions-Policy",
	}
	for _, h := range requiredHeaders {
		if rec.Header().Get(h) == "" {
			t.Errorf("missing mandatory security header %q", h)
		}
	}
}

func TestSolvePreviewEndpointAndBodyLimit(t *testing.T) {
	t.Parallel()

	srv := httpapi.NewHandler()

	payload := `{"dayInPointMin":540,"dayOutPointMin":1140,"playheadMin":540,"anchors":[],"clips":[{"id":"c1","targetDurationMin":30,"minViableSliceMin":15,"splitPolicy":"AUTO_SPLIT"}]}`
	req := httptest.NewRequest(http.MethodPost, "/api/v1/timeline/solve-preview", strings.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()

	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/v1/timeline/solve-preview status = %d, body = %s", rec.Code, rec.Body.String())
	}

	var out model.SolveOutput
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(out.ScheduledSlices) != 1 || out.ScheduledSlices[0].EndMin != 570 {
		t.Fatalf("unexpected solve output: %+v", out)
	}

	// Oversized payload (> 64 KiB) must return 413 Request Entity Too Large.
	huge := bytes.Repeat([]byte("a"), 70*1024)
	reqHuge := httptest.NewRequest(http.MethodPost, "/api/v1/timeline/solve-preview", bytes.NewReader(huge))
	recHuge := httptest.NewRecorder()
	srv.ServeHTTP(recHuge, reqHuge)
	if recHuge.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized body status = %d, want 413", recHuge.Code)
	}
}
