-- 0002_calendar_tracks_and_events_rls.sql
-- Horizontal Multi-Track NLE Calendar Tables (Google Calendar Fixed-Time Events on FCPX Multi-Track Lanes)
-- Enforces FORCE ROW LEVEL SECURITY for non-owner runtime role tlc_app_runtime (NOBYPASSRLS)
-- and per-tenant AES-256-GCM envelope ciphertext containers.

BEGIN;

CREATE TABLE IF NOT EXISTS calendar_tracks (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL CHECK (char_length(id) >= 1 AND char_length(id) <= 128),
  color_hex TEXT NOT NULL CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  is_readonly BOOLEAN NOT NULL DEFAULT FALSE,
  -- Encrypted PII container (track display name)
  encryption_scheme SMALLINT NOT NULL DEFAULT 1 CHECK (encryption_scheme IN (1, 2)),
  dek_version INT NOT NULL,
  nonce BYTEA NOT NULL,
  ciphertext BYTEA NOT NULL,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_calendar_tracks_tenant_order
  ON calendar_tracks (tenant_id, sort_order, id);

CREATE TABLE IF NOT EXISTS calendar_events (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL CHECK (char_length(id) >= 1 AND char_length(id) <= 128),
  track_id TEXT NOT NULL,
  ical_uid TEXT NOT NULL CHECK (char_length(ical_uid) >= 1 AND char_length(ical_uid) <= 255),
  start_epoch_min BIGINT NOT NULL,
  end_epoch_min BIGINT NOT NULL,
  is_all_day BOOLEAN NOT NULL DEFAULT FALSE,
  recurrence_freq TEXT NOT NULL DEFAULT 'NONE' CHECK (recurrence_freq IN ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY')),
  source_readonly BOOLEAN NOT NULL DEFAULT FALSE,
  -- Encrypted PII container (title, location, description, attendees)
  encryption_scheme SMALLINT NOT NULL DEFAULT 1 CHECK (encryption_scheme IN (1, 2)),
  dek_version INT NOT NULL,
  nonce BYTEA NOT NULL,
  ciphertext BYTEA NOT NULL,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, track_id) REFERENCES calendar_tracks(tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT chk_calendar_event_span CHECK (end_epoch_min > start_epoch_min)
);

CREATE INDEX IF NOT EXISTS idx_calendar_events_tenant_window
  ON calendar_events (tenant_id, start_epoch_min, end_epoch_min);

ALTER TABLE calendar_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_tracks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_calendar_tracks_isolation ON calendar_tracks;
CREATE POLICY rls_calendar_tracks_isolation ON calendar_tracks
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_calendar_events_isolation ON calendar_events;
CREATE POLICY rls_calendar_events_isolation ON calendar_events
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tlc_app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      calendar_tracks,
      calendar_events
    TO tlc_app_runtime;
  END IF;
END
$$;

COMMIT;
