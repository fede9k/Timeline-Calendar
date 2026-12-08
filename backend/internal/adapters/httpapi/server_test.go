package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/crypto"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/httpapi"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/ics"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/workspace"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

func assertSecurityHeaders(t *testing.T, h http.Header) {
	t.Helper()
	requiredHeaders := []string{
		"Content-Security-Policy",
		"Strict-Transport-Security",
		"X-Content-Type-Options",
		"X-Frame-Options",
		"Referrer-Policy",
		"Permissions-Policy",
		"Cache-Control",
	}
	for _, name := range requiredHeaders {
		if h.Get(name) == "" {
			t.Errorf("missing mandatory security header %q", name)
		}
	}
}

func TestHealthzAndSecurityHeaders(t *testing.T) {
	t.Parallel()

	srv := httpapi.NewHandler()
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	rec := httptest.NewRecorder()

	srv.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /healthz status = %d, want 200", rec.Code)
	}
	assertSecurityHeaders(t, rec.Header())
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

func TestTenantHeaderDayValidationAndBodyLimits(t *testing.T) {
	t.Parallel()

	srv := httpapi.NewHandler()
	validTenant := "11111111-1111-1111-1111-111111111111"

	// Missing X-Tenant-ID -> 400 Bad Request.
	reqNoTenant := httptest.NewRequest(http.MethodGet, "/api/v1/workspaces/2026-03-02", nil)
	recNoTenant := httptest.NewRecorder()
	srv.ServeHTTP(recNoTenant, reqNoTenant)
	if recNoTenant.Code != http.StatusBadRequest {
		t.Fatalf("missing tenant header status = %d, want 400", recNoTenant.Code)
	}
	assertSecurityHeaders(t, recNoTenant.Header())

	// Malformed X-Tenant-ID -> 400 Bad Request.
	reqBadTenant := httptest.NewRequest(http.MethodGet, "/api/v1/workspaces/2026-03-02", nil)
	reqBadTenant.Header.Set("X-Tenant-ID", "not-a-uuid")
	recBadTenant := httptest.NewRecorder()
	srv.ServeHTTP(recBadTenant, reqBadTenant)
	if recBadTenant.Code != http.StatusBadRequest {
		t.Fatalf("invalid tenant header status = %d, want 400", recBadTenant.Code)
	}

	// Invalid calendar date (2026-02-30) -> 400 Bad Request.
	reqBadDay := httptest.NewRequest(http.MethodGet, "/api/v1/workspaces/2026-02-30", nil)
	reqBadDay.Header.Set("X-Tenant-ID", validTenant)
	recBadDay := httptest.NewRecorder()
	srv.ServeHTTP(recBadDay, reqBadDay)
	if recBadDay.Code != http.StatusBadRequest {
		t.Fatalf("invalid day status = %d, want 400", recBadDay.Code)
	}

	// Command body > 64 KiB -> 413 Request Entity Too Large.
	reqHugeCmd := httptest.NewRequest(http.MethodPost, "/api/v1/workspaces/2026-03-02/commands", bytes.NewReader(bytes.Repeat([]byte("x"), 65*1024)))
	reqHugeCmd.Header.Set("X-Tenant-ID", validTenant)
	reqHugeCmd.Header.Set("Content-Type", "application/json")
	recHugeCmd := httptest.NewRecorder()
	srv.ServeHTTP(recHugeCmd, reqHugeCmd)
	if recHugeCmd.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized command status = %d, want 413", recHugeCmd.Code)
	}

	// ICS body > 1 MiB -> 413 Request Entity Too Large.
	reqHugeICS := httptest.NewRequest(http.MethodPost, "/api/v1/workspaces/2026-03-02/import-ics", bytes.NewReader(bytes.Repeat([]byte("A"), ics.MaxICSBytes+16)))
	reqHugeICS.Header.Set("X-Tenant-ID", validTenant)
	reqHugeICS.Header.Set("Content-Type", "text/calendar")
	recHugeICS := httptest.NewRecorder()
	srv.ServeHTTP(recHugeICS, reqHugeICS)
	if recHugeICS.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized ics status = %d, want 413", recHugeICS.Code)
	}

	// DELETE /api/v1/tenant oversized body > 4 KiB -> 413 Request Entity Too Large.
	reqHugeDel := httptest.NewRequest(http.MethodDelete, "/api/v1/tenant", bytes.NewReader(bytes.Repeat([]byte("Z"), 8*1024)))
	reqHugeDel.Header.Set("X-Tenant-ID", validTenant)
	recHugeDel := httptest.NewRecorder()
	srv.ServeHTTP(recHugeDel, reqHugeDel)
	if recHugeDel.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized delete status = %d, want 413", recHugeDel.Code)
	}

	// Malformed .ics error response must NEVER reflect attacker-supplied tag names or PII strings back to the client.
	secretCanary := "SENSITIVE_REFLECTED_TOKEN_9942"
	reqReflect := httptest.NewRequest(http.MethodPost, "/api/v1/workspaces/2026-03-02/import-ics", strings.NewReader("BEGIN:VCALENDAR\r\nEND:"+secretCanary+"\r\n"))
	reqReflect.Header.Set("X-Tenant-ID", validTenant)
	reqReflect.Header.Set("Content-Type", "text/calendar")
	recReflect := httptest.NewRecorder()
	srv.ServeHTTP(recReflect, reqReflect)
	if recReflect.Code != http.StatusUnprocessableEntity {
		t.Fatalf("malformed ics status = %d, want 422", recReflect.Code)
	}
	if strings.Contains(recReflect.Body.String(), secretCanary) {
		t.Fatalf("error response leaked reflected input: %s", recReflect.Body.String())
	}
}

func TestEndToEndWorkspaceFlowTenantIsolationAndGDPRErasure(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	kek := make([]byte, crypto.KeySizeBytes)
	for i := range kek {
		kek[i] = byte(i + 7)
	}
	cipherSvc, err := crypto.NewEnvelopeService(kek, nil)
	if err != nil {
		t.Fatalf("NewEnvelopeService: %v", err)
	}
	store := workspace.NewStore(cipherSvc)
	srv := httpapi.NewHandlerWithDeps(cipherSvc, store)

	tenantA := "11111111-1111-1111-1111-111111111111"
	tenantB := "22222222-2222-2222-2222-222222222222"
	dayURL := "/api/v1/workspaces/2026-03-02"

	doReq := func(method, url, tenant, contentType, body string) *httptest.ResponseRecorder {
		var reader *strings.Reader
		if body != "" {
			reader = strings.NewReader(body)
		} else {
			reader = strings.NewReader("")
		}
		req := httptest.NewRequest(method, url, reader)
		if tenant != "" {
			req.Header.Set("X-Tenant-ID", tenant)
		}
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		assertSecurityHeaders(t, rec.Header())
		return rec
	}

	decodeSnap := func(rec *httptest.ResponseRecorder) ports.WorkspaceSnapshot {
		t.Helper()
		var snap ports.WorkspaceSnapshot
		if uErr := json.Unmarshal(rec.Body.Bytes(), &snap); uErr != nil {
			t.Fatalf("decode WorkspaceSnapshot (status=%d body=%s): %v", rec.Code, rec.Body.String(), uErr)
		}
		return snap
	}

	// 1. Import .ics for Tenant A via text/calendar raw body.
	rawICSA := strings.Join([]string{
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"BEGIN:VEVENT",
		"UID:ev-standup-a",
		"SUMMARY:Engineering Standup",
		"ORGANIZER:mailto:lead@example.com",
		"ATTENDEE:mailto:peer@example.com",
		"DTSTART:20260302T093000Z",
		"DTEND:20260302T100000Z",
		"END:VEVENT",
		"BEGIN:VTODO",
		"UID:todo-refactor-a",
		"SUMMARY:Refactor Solver Benchmarks",
		"DESCRIPTION:Open solver_golden_test.go",
		"DURATION:PT60M",
		"END:VTODO",
		"END:VCALENDAR",
	}, "\r\n")

	recImportA := doReq(http.MethodPost, dayURL+"/import-ics", tenantA, "text/calendar", rawICSA)
	if recImportA.Code != http.StatusOK {
		t.Fatalf("import-ics (text/calendar) status = %d, body = %s", recImportA.Code, recImportA.Body.String())
	}
	snapA := decodeSnap(recImportA)
	if snapA.Revision != 2 || len(snapA.Anchors) != 1 || len(snapA.MediaPool) != 1 {
		t.Fatalf("unexpected Tenant A post-import snapshot: %+v", snapA)
	}

	// 2. Import .ics for Tenant B via JSON {"icsText":"..."} envelope.
	rawICSB := "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTODO\r\nUID:todo-b-1\r\nSUMMARY:Tenant B Quarterly Plan\r\nDURATION:PT45M\r\nEND:VTODO\r\nEND:VCALENDAR\r\n"
	jsonImportB, err := json.Marshal(map[string]string{"icsText": rawICSB})
	if err != nil {
		t.Fatalf("marshal jsonImportB: %v", err)
	}
	recImportB := doReq(http.MethodPost, dayURL+"/import-ics", tenantB, "application/json", string(jsonImportB))
	if recImportB.Code != http.StatusOK {
		t.Fatalf("import-ics (application/json) status = %d, body = %s", recImportB.Code, recImportB.Body.String())
	}
	snapB := decodeSnap(recImportB)
	if len(snapB.Anchors) != 0 || len(snapB.MediaPool) != 1 || snapB.MediaPool[0].Title != "Tenant B Quarterly Plan" {
		t.Fatalf("unexpected Tenant B snapshot: %+v", snapB)
	}

	// 3. Verify strict cross-tenant isolation on GET /api/v1/workspaces/{day}.
	recGetB := doReq(http.MethodGet, dayURL, tenantB, "", "")
	if recGetB.Code != http.StatusOK {
		t.Fatalf("GET Tenant B status = %d", recGetB.Code)
	}
	gotB := decodeSnap(recGetB)
	if len(gotB.Anchors) != 0 || gotB.MediaPool[0].ID != "todo-b-1" {
		t.Fatalf("cross-tenant leak detected on Tenant B: %+v", gotB)
	}

	// 4. Schedule Tenant A's imported VTODO onto the 1D Magnetic Storyline (auto-splits around 09:30..10:00 anchor: 540..570 + 600..630).
	cmdSched := `{"commandId":"cmd-a-sched","baseRevision":2,"type":"SCHEDULE_POOL_ITEM","poolItemId":"todo-refactor-a","minViableSliceMin":15,"splitPolicy":"AUTO_SPLIT"}`
	recSched := doReq(http.MethodPost, dayURL+"/commands", tenantA, "application/json", cmdSched)
	if recSched.Code != http.StatusOK {
		t.Fatalf("SCHEDULE_POOL_ITEM status = %d, body = %s", recSched.Code, recSched.Body.String())
	}
	snapA = decodeSnap(recSched)
	if snapA.Revision != 3 || len(snapA.Layout.ScheduledSlices) != 2 {
		t.Fatalf("expected 2 auto-split slices at rev 3, got %+v", snapA)
	}

	// 5. Idempotent command replay returns 200 OK with idempotentReplay=true and revision=3.
	recReplay := doReq(http.MethodPost, dayURL+"/commands", tenantA, "application/json", cmdSched)
	if recReplay.Code != http.StatusOK {
		t.Fatalf("replay status = %d, body = %s", recReplay.Code, recReplay.Body.String())
	}
	replaySnap := decodeSnap(recReplay)
	if !replaySnap.IdempotentReplay || replaySnap.Revision != 3 {
		t.Fatalf("expected idempotentReplay=true at rev 3, got %+v", replaySnap)
	}

	// 6. Stale baseRevision=2 on a new commandId returns 409 Conflict.
	cmdStale := `{"commandId":"cmd-a-stale","baseRevision":2,"type":"PUSH_RIPPLE_15M"}`
	recStale := doReq(http.MethodPost, dayURL+"/commands", tenantA, "application/json", cmdStale)
	if recStale.Code != http.StatusConflict {
		t.Fatalf("stale revision status = %d, want 409 (body=%s)", recStale.Code, recStale.Body.String())
	}

	// 7. Automatic ripple targeting HARD_LOCKED_ANCHOR returns 422 Unprocessable Entity.
	cmdHardLock := `{"commandId":"cmd-a-hardlock","baseRevision":3,"type":"RIPPLE_ANCHOR","anchorId":"ev-standup-a","deltaMin":15}`
	recHardLock := doReq(http.MethodPost, dayURL+"/commands", tenantA, "application/json", cmdHardLock)
	if recHardLock.Code != http.StatusUnprocessableEntity {
		t.Fatalf("hard-locked anchor ripple status = %d, want 422 (body=%s)", recHardLock.Code, recHardLock.Body.String())
	}

	// 8. Toggle split policy to JUMP_OVER -> clip jumps past 09:30..10:00 anchor into single slice 600..660!
	cmdJump := `{"commandId":"cmd-a-jump","baseRevision":3,"type":"SET_SPLIT_POLICY","clipId":"todo-refactor-a","splitPolicy":"JUMP_OVER"}`
	recJump := doReq(http.MethodPost, dayURL+"/commands", tenantA, "application/json", cmdJump)
	if recJump.Code != http.StatusOK {
		t.Fatalf("SET_SPLIT_POLICY status = %d, body = %s", recJump.Code, recJump.Body.String())
	}
	snapA = decodeSnap(recJump)
	if len(snapA.Layout.ScheduledSlices) != 1 || snapA.Layout.ScheduledSlices[0].StartMin != 600 {
		t.Fatalf("expected single JUMP_OVER slice at 600..660, got %+v", snapA.Layout.ScheduledSlices)
	}

	// Capture Tenant A ciphertext before GDPR erasure.
	sealedBeforeErase := store.InspectSealedRecords(tenantA, "2026-03-02")
	if len(sealedBeforeErase) == 0 {
		t.Fatal("expected sealed records for Tenant A prior to DELETE /api/v1/tenant")
	}

	// 9. DELETE /api/v1/tenant executes GDPR Art. 17 erasure + DEK Crypto-Shredding for Tenant A.
	recErase := doReq(http.MethodDelete, "/api/v1/tenant", tenantA, "", "")
	if recErase.Code != http.StatusOK {
		t.Fatalf("DELETE /api/v1/tenant status = %d, body = %s", recErase.Code, recErase.Body.String())
	}
	var eraseResp map[string]string
	if err := json.Unmarshal(recErase.Body.Bytes(), &eraseResp); err != nil || eraseResp["status"] != "erased" {
		t.Fatalf("unexpected DELETE /api/v1/tenant response: %s", recErase.Body.String())
	}

	// Captured historical ciphertexts for Tenant A must now fail decryption with ErrTenantKeyShredded.
	for i, rec := range sealedBeforeErase {
		if _, oErr := cipherSvc.OpenRecord(ctx, rec.AAD, rec.Container); !errors.Is(oErr, crypto.ErrTenantKeyShredded) {
			t.Fatalf("post-DELETE OpenRecord[%d] err = %v, want ErrTenantKeyShredded", i, oErr)
		}
	}

	// Live GET for Tenant A returns wiped empty workspace; writes under shredded DEK return 410 Gone.
	recAfterGetA := doReq(http.MethodGet, dayURL, tenantA, "", "")
	if recAfterGetA.Code != http.StatusOK {
		t.Fatalf("GET Tenant A after erase status = %d", recAfterGetA.Code)
	}
	afterSnapA := decodeSnap(recAfterGetA)
	if len(afterSnapA.Anchors) != 0 || len(afterSnapA.Storyline) != 0 || len(afterSnapA.MediaPool) != 0 {
		t.Fatalf("expected wiped Tenant A workspace, got %+v", afterSnapA)
	}

	recWriteShredded := doReq(http.MethodPost, dayURL+"/commands", tenantA, "application/json", `{"commandId":"cmd-post-shred","type":"ADD_POOL_ITEM","itemId":"x1","title":"New","durationMin":15}`)
	if recWriteShredded.Code != http.StatusGone {
		t.Fatalf("write to crypto-shredded tenant status = %d, want 410 Gone", recWriteShredded.Code)
	}

	// Tenant B must remain completely intact!
	recFinalB := doReq(http.MethodGet, dayURL, tenantB, "", "")
	if recFinalB.Code != http.StatusOK {
		t.Fatalf("GET Tenant B after Tenant A erasure status = %d", recFinalB.Code)
	}
	finalB := decodeSnap(recFinalB)
	if len(finalB.MediaPool) != 1 || finalB.MediaPool[0].Title != "Tenant B Quarterly Plan" {
		t.Fatalf("Tenant B affected by Tenant A erasure: %+v", finalB)
	}
}
