package postgres_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/postgres"
)

func TestValidateTenantUUID(t *testing.T) {
	t.Parallel()

	if err := postgres.ValidateTenantUUID("11111111-1111-1111-1111-111111111111"); err != nil {
		t.Fatalf("expected valid UUID, got %v", err)
	}
	for _, bad := range []string{"", "not-a-uuid", "11111111-1111-1111-1111-11111111111Z", "'; DROP TABLE tenants;--"} {
		if err := postgres.ValidateTenantUUID(bad); !errors.Is(err, postgres.ErrInvalidTenantUUID) {
			t.Fatalf("ValidateTenantUUID(%q) = %v, want ErrInvalidTenantUUID", bad, err)
		}
	}
}

// TestMigration0001EnforcesForceRLSOnEveryTable statically verifies that no tenant table in 0001 lacks FORCE RLS.
func TestMigration0001EnforcesForceRLSOnEveryTable(t *testing.T) {
	t.Parallel()

	migPath := filepath.Join("..", "..", "..", "migrations", "0001_initial_dual_layer_rls.sql")
	raw, err := os.ReadFile(migPath)
	if err != nil {
		t.Fatalf("read migration %s: %v", migPath, err)
	}
	sqlText := string(raw)

	requiredTables := []string{
		"tenants",
		"tenant_deks",
		"calendar_sources",
		"rfc5545_items",
		"magnetic_storyline_nodes",
		"anchor_transition_buffers",
		"applied_intent_commands",
		"sync_outbox",
	}

	for _, tbl := range requiredTables {
		enableStmt := fmt.Sprintf("ALTER TABLE %s ENABLE ROW LEVEL SECURITY;", tbl)
		forceStmt := fmt.Sprintf("ALTER TABLE %s FORCE ROW LEVEL SECURITY;", tbl)
		policyStmt := fmt.Sprintf("ON %s", tbl)

		if !strings.Contains(sqlText, enableStmt) {
			t.Errorf("migration 0001 missing %q", enableStmt)
		}
		if !strings.Contains(sqlText, forceStmt) {
			t.Errorf("migration 0001 missing %q", forceStmt)
		}
		if !strings.Contains(sqlText, policyStmt) {
			t.Errorf("migration 0001 missing CREATE POLICY %q", policyStmt)
		}
	}
}

func TestMigration0002EnforcesForceRLSOnCalendarTables(t *testing.T) {
	t.Parallel()

	migPath := filepath.Join("..", "..", "..", "migrations", "0002_calendar_tracks_and_events_rls.sql")
	raw, err := os.ReadFile(migPath)
	if err != nil {
		t.Fatalf("read migration %s: %v", migPath, err)
	}
	sqlText := string(raw)

	for _, tbl := range []string{"calendar_tracks", "calendar_events"} {
		enableStmt := fmt.Sprintf("ALTER TABLE %s ENABLE ROW LEVEL SECURITY;", tbl)
		forceStmt := fmt.Sprintf("ALTER TABLE %s FORCE ROW LEVEL SECURITY;", tbl)
		policyStmt := fmt.Sprintf("ON %s", tbl)

		if !strings.Contains(sqlText, enableStmt) {
			t.Errorf("migration 0002 missing %q", enableStmt)
		}
		if !strings.Contains(sqlText, forceStmt) {
			t.Errorf("migration 0002 missing %q", forceStmt)
		}
		if !strings.Contains(sqlText, policyStmt) {
			t.Errorf("migration 0002 missing CREATE POLICY %q", policyStmt)
		}
	}
}

// TestLivePostgres17CrossTenantRLSIsolation executes against a real PostgreSQL 17 instance when TLC_TEST_DATABASE_URL is set (mandatory in Gitea Actions CI).
func TestLivePostgres17CrossTenantRLSIsolation(t *testing.T) {
	adminURL := os.Getenv("TLC_TEST_ADMIN_DATABASE_URL")
	appURL := os.Getenv("TLC_TEST_APP_DATABASE_URL")
	if adminURL == "" || appURL == "" {
		if os.Getenv("CI") == "true" {
			t.Fatal("CI=true requires TLC_TEST_ADMIN_DATABASE_URL and TLC_TEST_APP_DATABASE_URL for mandatory live Postgres 17 RLS verification")
		}
		t.Skip("TLC_TEST_ADMIN_DATABASE_URL / TLC_TEST_APP_DATABASE_URL not set; skipping live PostgreSQL 17 RLS test")
	}

	ctx := context.Background()

	adminPool, err := pgxpool.New(ctx, adminURL)
	if err != nil {
		t.Fatalf("connect admin pool: %v", err)
	}
	defer adminPool.Close()

	migPath := filepath.Join("..", "..", "..", "migrations", "0001_initial_dual_layer_rls.sql")
	ddl, err := os.ReadFile(migPath)
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}
	if _, err := adminPool.Exec(ctx, string(ddl)); err != nil {
		t.Fatalf("apply migration 0001: %v", err)
	}

	appPool, err := pgxpool.New(ctx, appURL)
	if err != nil {
		t.Fatalf("connect tlc_app_runtime pool: %v", err)
	}
	defer appPool.Close()

	// Verify runtime role is strictly NOBYPASSRLS.
	var bypassRLS bool
	if err := appPool.QueryRow(ctx, "SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user").Scan(&bypassRLS); err != nil {
		t.Fatalf("check rolbypassrls: %v", err)
	}
	if bypassRLS {
		t.Fatal("SECURITY FAILURE: runtime DB role has BYPASSRLS enabled")
	}

	tenantA := "11111111-1111-1111-1111-111111111111"
	tenantB := "22222222-2222-2222-2222-222222222222"

	// Insert Tenant A and Tenant B within their respective RLS scopes.
	for _, tid := range []string{tenantA, tenantB} {
		err := postgres.WithTenantTx(ctx, appPool, tid, func(ctx context.Context, tx pgx.Tx) error {
			_, execErr := tx.Exec(ctx,
				"INSERT INTO tenants (id, timezone_iana) VALUES ($1, 'Europe/Rome') ON CONFLICT (id) DO NOTHING",
				tid,
			)
			return execErr
		})
		if err != nil {
			t.Fatalf("seed tenant %s: %v", tid, err)
		}
	}

	// 1. Unscoped query (no WithTenantTx) MUST return 0 rows (fail-closed).
	var unscopedCount int
	if err := appPool.QueryRow(ctx, "SELECT COUNT(*) FROM tenants").Scan(&unscopedCount); err != nil {
		t.Fatalf("unscoped count: %v", err)
	}
	if unscopedCount != 0 {
		t.Fatalf("RLS fail-closed violated: unscoped query saw %d tenants, want 0", unscopedCount)
	}

	// 2. Query scoped to Tenant A MUST see exclusively Tenant A and fail to mutate Tenant B.
	err = postgres.WithTenantTx(ctx, appPool, tenantA, func(ctx context.Context, tx pgx.Tx) error {
		rows, qErr := tx.Query(ctx, "SELECT id::text FROM tenants")
		if qErr != nil {
			return qErr
		}
		defer rows.Close()

		var seen []string
		for rows.Next() {
			var id string
			if sErr := rows.Scan(&id); sErr != nil {
				return sErr
			}
			seen = append(seen, id)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		if len(seen) != 1 || seen[0] != tenantA {
			t.Fatalf("RLS isolation violated: Tenant A saw %v, want [%s]", seen, tenantA)
		}

		tag, uErr := tx.Exec(ctx, "UPDATE tenants SET timezone_iana = 'UTC' WHERE id = $1", tenantB)
		if uErr != nil {
			return uErr
		}
		if tag.RowsAffected() != 0 {
			t.Fatalf("RLS write isolation violated: Tenant A updated %d rows belonging to Tenant B", tag.RowsAffected())
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Tenant A RLS verification tx: %v", err)
	}
}
