package httpapi

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/calendarstore"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/crypto"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/ics"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/postgres"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/workspace"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/solver"
	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

const (
	maxJSONBodyBytes     = 64 * 1024       // 64 KiB DoS ceiling for JSON commands and solve-preview
	maxCalendarBodyBytes = 256 * 1024      // 256 KiB DoS ceiling for multi-track calendar mutations/seed
	maxDeleteBodyBytes   = 4 * 1024        // 4 KiB DoS ceiling for DELETE /api/v1/tenant
	maxICSBodyBytes      = ics.MaxICSBytes // 1 MiB DoS ceiling for .ics feed uploads

	maxPreviewEntities = 2000
	minPreviewMinute   = -1_000_000
	maxPreviewMinute   = 1_000_000
)

type apiServer struct {
	cipher   ports.EnvelopeCipher
	store    ports.WorkspaceStore
	calStore ports.CalendarStore
}

type importICSRequest struct {
	ICSText string `json:"icsText"`
}

// NewHandler constructs the hardened HTTP handler with an ephemeral CSPRNG 32-byte KEK and in-memory encrypted workspace store.
func NewHandler() http.Handler {
	kek := make([]byte, crypto.KeySizeBytes)
	if _, err := io.ReadFull(rand.Reader, kek); err != nil {
		return withSecurityHeaders(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "csprng initialization failure"})
		}))
	}
	cipherSvc, err := crypto.NewEnvelopeService(kek, nil)
	for i := range kek {
		kek[i] = 0
	}
	if err != nil {
		return withSecurityHeaders(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "envelope cipher initialization failure"})
		}))
	}
	return NewHandlerWithDeps(cipherSvc, workspace.NewStore(cipherSvc))
}

// NewHandlerWithDeps constructs the hardened HTTP handler wired to explicit EnvelopeCipher and WorkspaceStore dependencies.
func NewHandlerWithDeps(cipher ports.EnvelopeCipher, store ports.WorkspaceStore) http.Handler {
	if cipher == nil {
		return NewHandler()
	}
	if store == nil {
		store = workspace.NewStore(cipher)
	}

	srv := &apiServer{
		cipher:   cipher,
		store:    store,
		calStore: calendarstore.NewStore(cipher),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", handleHealthz)
	mux.HandleFunc("GET /api/v1/calendar", srv.handleGetCalendar)
	mux.HandleFunc("POST /api/v1/calendar/mutations", srv.handlePostCalendarMutation)
	mux.HandleFunc("POST /api/v1/timeline/solve-preview", handleSolvePreview)
	mux.HandleFunc("GET /api/v1/workspaces/{day}", srv.handleGetWorkspace)
	mux.HandleFunc("POST /api/v1/workspaces/{day}/commands", srv.handlePostCommand)
	mux.HandleFunc("POST /api/v1/workspaces/{day}/import-ics", srv.handleImportICS)
	mux.HandleFunc("DELETE /api/v1/tenant", srv.handleDeleteTenant)
	return withSecurityHeaders(mux)
}

func withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		headers := w.Header()
		headers.Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
		headers.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload")
		headers.Set("X-Content-Type-Options", "nosniff")
		headers.Set("X-Frame-Options", "DENY")
		headers.Set("Referrer-Policy", "no-referrer")
		headers.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		headers.Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func handleHealthz(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func handleSolvePreview(w http.ResponseWriter, r *http.Request) {
	if rawTenant := strings.TrimSpace(r.Header.Get("X-Tenant-ID")); rawTenant != "" {
		if err := postgres.ValidateTenantUUID(rawTenant); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid X-Tenant-ID UUID header"})
			return
		}
	}

	rawBody, ok := readBoundedBody(w, r, maxJSONBodyBytes, "request payload exceeds 64 KiB limit")
	if !ok {
		return
	}

	var input model.SolveInput
	if !decodeStrictJSON(w, rawBody, &input) {
		return
	}
	if err := validateSolvePreviewBounds(input); err != nil {
		writeWorkspaceError(w, err)
		return
	}

	output, err := solver.Solve(input)
	if err != nil {
		writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, output)
}

func (s *apiServer) handleGetWorkspace(w http.ResponseWriter, r *http.Request) {
	tenantID, ok := requireTenantID(w, r)
	if !ok {
		return
	}
	day, ok := requireDayParam(w, r)
	if !ok {
		return
	}

	snap, err := s.store.GetSnapshot(r.Context(), tenantID, day)
	if err != nil {
		writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *apiServer) handlePostCommand(w http.ResponseWriter, r *http.Request) {
	tenantID, ok := requireTenantID(w, r)
	if !ok {
		return
	}
	day, ok := requireDayParam(w, r)
	if !ok {
		return
	}

	rawBody, ok := readBoundedBody(w, r, maxJSONBodyBytes, "request payload exceeds 64 KiB limit")
	if !ok {
		return
	}

	var cmd ports.WorkspaceCommand
	if !decodeStrictJSON(w, rawBody, &cmd) {
		return
	}

	snap, err := s.store.ApplyCommand(r.Context(), tenantID, day, cmd)
	if err != nil {
		writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *apiServer) handleImportICS(w http.ResponseWriter, r *http.Request) {
	tenantID, ok := requireTenantID(w, r)
	if !ok {
		return
	}
	day, ok := requireDayParam(w, r)
	if !ok {
		return
	}

	rawBody, ok := readBoundedBody(w, r, maxICSBodyBytes, "request payload exceeds 1 MiB limit")
	if !ok {
		return
	}
	if len(bytes.TrimSpace(rawBody)) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "empty ics payload"})
		return
	}

	mediaType, _, _ := strings.Cut(strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type"))), ";")
	mediaType = strings.TrimSpace(mediaType)

	var icsPayload []byte
	isJSON := mediaType == "application/json" || (mediaType == "" && bytes.HasPrefix(bytes.TrimSpace(rawBody), []byte("{")))
	if isJSON {
		var req importICSRequest
		if !decodeStrictJSON(w, rawBody, &req) {
			return
		}
		if strings.TrimSpace(req.ICSText) == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "icsText must not be empty"})
			return
		}
		icsPayload = []byte(req.ICSText)
	} else if mediaType == "" || mediaType == "text/calendar" || mediaType == "text/plain" || mediaType == "application/ics" || mediaType == "application/octet-stream" {
		icsPayload = rawBody
	} else {
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error": "expected text/calendar or application/json"})
		return
	}

	snap, err := s.store.ImportICS(r.Context(), tenantID, day, icsPayload)
	if err != nil {
		writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *apiServer) handleGetCalendar(w http.ResponseWriter, r *http.Request) {
	tenantID, ok := requireTenantID(w, r)
	if !ok {
		return
	}
	snap, err := s.calStore.GetCalendar(r.Context(), tenantID)
	if err != nil {
		writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *apiServer) handlePostCalendarMutation(w http.ResponseWriter, r *http.Request) {
	tenantID, ok := requireTenantID(w, r)
	if !ok {
		return
	}
	rawBody, ok := readBoundedBody(w, r, maxCalendarBodyBytes, "request payload exceeds 256 KiB limit")
	if !ok {
		return
	}
	var mut ports.CalendarMutation
	if !decodeStrictJSON(w, rawBody, &mut) {
		return
	}
	snap, err := s.calStore.ApplyMutation(r.Context(), tenantID, mut)
	if err != nil {
		writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *apiServer) handleDeleteTenant(w http.ResponseWriter, r *http.Request) {
	tenantID, ok := requireTenantID(w, r)
	if !ok {
		return
	}
	if _, ok := readBoundedBody(w, r, maxDeleteBodyBytes, "request payload exceeds 4 KiB limit"); !ok {
		return
	}

	if err := s.calStore.EraseTenant(r.Context(), tenantID); err != nil {
		writeWorkspaceError(w, err)
		return
	}
	if err := s.store.EraseTenant(r.Context(), tenantID); err != nil {
		writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "erased"})
}

func requireTenantID(w http.ResponseWriter, r *http.Request) (string, bool) {
	raw := strings.TrimSpace(r.Header.Get("X-Tenant-ID"))
	if err := postgres.ValidateTenantUUID(raw); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing or invalid X-Tenant-ID UUID header"})
		return "", false
	}
	return strings.ToLower(raw), true
}

func requireDayParam(w http.ResponseWriter, r *http.Request) (string, bool) {
	day := strings.TrimSpace(r.PathValue("day"))
	if _, err := workspace.ParseDayUTC(day); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": ports.ErrInvalidDayDate.Error()})
		return "", false
	}
	return day, true
}

func readBoundedBody(w http.ResponseWriter, r *http.Request, maxBytes int64, limitMsg string) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	defer func() {
		_ = r.Body.Close()
	}()

	rawBody, err := io.ReadAll(r.Body)
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": limitMsg})
			return nil, false
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to read request payload"})
		return nil, false
	}
	return rawBody, true
}

func decodeStrictJSON(w http.ResponseWriter, rawBody []byte, target any) bool {
	dec := json.NewDecoder(bytes.NewReader(rawBody))
	dec.DisallowUnknownFields()

	if err := dec.Decode(target); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON payload"})
		return false
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unexpected trailing JSON data"})
		return false
	}
	return true
}

func validateSolvePreviewBounds(input model.SolveInput) error {
	if input.DayInPointMin < minPreviewMinute || input.DayInPointMin > maxPreviewMinute ||
		input.DayOutPointMin < minPreviewMinute || input.DayOutPointMin > maxPreviewMinute ||
		input.PlayheadMin < minPreviewMinute || input.PlayheadMin > maxPreviewMinute {
		return model.ErrInvalidDayBounds
	}
	if len(input.Anchors) > maxPreviewEntities || len(input.Clips) > maxPreviewEntities {
		return ports.ErrInvalidCommand
	}
	for _, anc := range input.Anchors {
		if anc.StartMin < minPreviewMinute || anc.StartMin > maxPreviewMinute ||
			anc.EndMin < minPreviewMinute || anc.EndMin > maxPreviewMinute ||
			anc.PreBufferMin < 0 || anc.PreBufferMin > maxPreviewMinute ||
			anc.PostBufferMin < 0 || anc.PostBufferMin > maxPreviewMinute {
			return model.ErrInvalidAnchorBounds
		}
	}
	for _, clip := range input.Clips {
		if clip.TargetDurationMin > maxPreviewMinute || clip.MinViableSliceMin > maxPreviewMinute {
			return model.ErrInvalidClipSpec
		}
	}
	return nil
}

func writeWorkspaceError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ports.ErrRevisionConflict):
		writeJSON(w, http.StatusConflict, map[string]string{"error": ports.ErrRevisionConflict.Error()})
	case errors.Is(err, crypto.ErrTenantKeyShredded):
		writeJSON(w, http.StatusGone, map[string]string{"error": crypto.ErrTenantKeyShredded.Error()})
	case errors.Is(err, ics.ErrICSTooLarge):
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": ics.ErrICSTooLarge.Error()})
	case errors.Is(err, model.ErrHardLockedRippleForbidden):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": model.ErrHardLockedRippleForbidden.Error()})
	case errors.Is(err, model.ErrInvalidDayBounds):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": model.ErrInvalidDayBounds.Error()})
	case errors.Is(err, model.ErrInvalidAnchorBounds):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": model.ErrInvalidAnchorBounds.Error()})
	case errors.Is(err, model.ErrInvalidClipSpec):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": model.ErrInvalidClipSpec.Error()})
	case errors.Is(err, ports.ErrInvalidCommand):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ports.ErrInvalidCommand.Error()})
	case errors.Is(err, ports.ErrItemNotFound):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ports.ErrItemNotFound.Error()})
	case errors.Is(err, ports.ErrDuplicateItemID):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ports.ErrDuplicateItemID.Error()})
	case errors.Is(err, ports.ErrInvalidDayDate):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ports.ErrInvalidDayDate.Error()})
	case errors.Is(err, ics.ErrTooManyComponents):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ics.ErrTooManyComponents.Error()})
	case errors.Is(err, ics.ErrMissingUID):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ics.ErrMissingUID.Error()})
	case errors.Is(err, ics.ErrMissingDTStart):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ics.ErrMissingDTStart.Error()})
	case errors.Is(err, ics.ErrInvalidDateTime):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ics.ErrInvalidDateTime.Error()})
	case errors.Is(err, ics.ErrInvalidDuration):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ics.ErrInvalidDuration.Error()})
	case errors.Is(err, ics.ErrInvalidTimeRange):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ics.ErrInvalidTimeRange.Error()})
	case errors.Is(err, ics.ErrInvalidCalendar):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": ics.ErrInvalidCalendar.Error()})
	default:
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal workspace error"})
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
