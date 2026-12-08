package postgres

import (
	"context"
	"errors"
	"fmt"
	"regexp"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrInvalidTenantUUID = errors.New("tenantID must be a canonical RFC 4122 / UUID hex string")
	uuidPattern          = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
)

// ValidateTenantUUID guards set_config('app.current_tenant_id', ...) from malformed input before opening a DB tx.
func ValidateTenantUUID(tenantID string) error {
	if !uuidPattern.MatchString(tenantID) {
		return ErrInvalidTenantUUID
	}
	return nil
}

// WithTenantTx executes fn inside a PostgreSQL transaction scoped to tenantID under FORCE ROW LEVEL SECURITY.
func WithTenantTx(ctx context.Context, pool *pgxpool.Pool, tenantID string, fn func(ctx context.Context, tx pgx.Tx) error) error {
	if err := ValidateTenantUUID(tenantID); err != nil {
		return err
	}

	tx, err := pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return fmt.Errorf("begin tenant tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback(ctx)
	}()

	if _, err := tx.Exec(ctx, "SELECT set_config('app.current_tenant_id', $1, true)", tenantID); err != nil {
		return fmt.Errorf("set app.current_tenant_id RLS scope: %w", err)
	}

	if err := fn(ctx, tx); err != nil {
		return err
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit tenant tx: %w", err)
	}
	return nil
}
