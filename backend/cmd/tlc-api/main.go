package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/crypto"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/httpapi"
	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/workspace"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	addr := os.Getenv("TLC_LISTEN_ADDR")
	if addr == "" {
		addr = "127.0.0.1:18080"
	}

	masterKEK, ephemeral, err := loadOrGenerateMasterKEK(os.Getenv("TLC_MASTER_KEK_HEX"))
	if err != nil {
		logger.Error("failed to initialize master KEK", "err", err)
		os.Exit(1)
	}
	if ephemeral {
		logger.Warn("TLC_MASTER_KEK_HEX not set; generated ephemeral CSPRNG master KEK for this process")
	}

	cipherSvc, err := crypto.NewEnvelopeService(masterKEK, nil)
	for i := range masterKEK {
		masterKEK[i] = 0
	}
	if err != nil {
		logger.Error("failed to initialize envelope cipher service", "err", err)
		os.Exit(1)
	}

	store := workspace.NewStore(cipherSvc)

	srv := &http.Server{
		Addr:              addr,
		Handler:           withAccessLog(logger, httpapi.NewHandlerWithDeps(cipherSvc, store)),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		logger.Info("starting tlc-api server", "addr", addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		if err != nil {
			logger.Error("server exited with error", "err", err)
			os.Exit(1)
		}
	case <-ctx.Done():
		logger.Info("shutting down tlc-api gracefully")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			logger.Error("graceful shutdown failed", "err", err)
			os.Exit(1)
		}
	}
}

func loadOrGenerateMasterKEK(rawHex string) ([]byte, bool, error) {
	trimmed := strings.TrimSpace(rawHex)
	if trimmed != "" {
		if len(trimmed) != crypto.KeySizeBytes*2 {
			return nil, false, errors.New("TLC_MASTER_KEK_HEX must be exactly 64 hexadecimal characters (32 bytes)")
		}
		decoded, err := hex.DecodeString(trimmed)
		if err != nil || len(decoded) != crypto.KeySizeBytes {
			return nil, false, errors.New("TLC_MASTER_KEK_HEX contains invalid hexadecimal encoding")
		}
		return decoded, false, nil
	}

	ephemeralKEK := make([]byte, crypto.KeySizeBytes)
	if _, err := io.ReadFull(rand.Reader, ephemeralKEK); err != nil {
		return nil, false, errors.New("csprng read failure while generating master KEK")
	}
	return ephemeralKEK, true, nil
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

func withAccessLog(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		defer func() {
			if recErr := recover(); recErr != nil {
				logger.Error("http handler panic", "method", r.Method, "path", r.URL.Path, "panic", recErr)
				http.Error(rec, `{"error":"internal server error"}`, http.StatusInternalServerError)
			}
			logger.Info(
				"http_request",
				"method", r.Method,
				"path", r.URL.Path,
				"status", rec.status,
				"duration_us", time.Since(start).Microseconds(),
			)
		}()
		next.ServeHTTP(rec, r)
	})
}
