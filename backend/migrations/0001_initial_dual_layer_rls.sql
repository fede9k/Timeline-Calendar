-- 0001_initial_dual_layer_rls.sql
-- Dual-Layer PostgreSQL 17 Schema (Layer A: Canonical RFC 5545 + Layer B: 1D Magnetic Shadow Graph)
-- Enforces FORCE ROW LEVEL SECURITY for non-owner runtime role tlc_app_runtime (NOBYPASSRLS)
-- and typed AEAD containers (encryption_scheme 1 = Server Envelope AES-256-GCM, 2 = Client WebCrypto Vault).

BEGIN;

CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  day_in_point_min INT NOT NULL DEFAULT 540 CHECK (day_in_point_min >= 0 AND day_in_point_min < 1440),
  day_out_point_min INT NOT NULL DEFAULT 1140 CHECK (day_out_point_min > day_in_point_min AND day_out_point_min <= 1440),
  timezone_iana TEXT NOT NULL DEFAULT 'UTC'
);

CREATE TABLE IF NOT EXISTS tenant_deks (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dek_version INT NOT NULL CHECK (dek_version >= 1),
  wrapped_nonce BYTEA NOT NULL,
  wrapped_dek BYTEA NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  shredded_at_utc TIMESTAMPTZ NULL,
  PRIMARY KEY (tenant_id, dek_version)
);

CREATE TABLE IF NOT EXISTS calendar_sources (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('NATIVE', 'ICS_FILE', 'WEBCAL_FEED', 'CALDAV', 'GOOGLE_API')),
  is_readonly BOOLEAN NOT NULL DEFAULT FALSE,
  etag_or_sync_token TEXT NULL,
  encryption_scheme SMALLINT NOT NULL DEFAULT 1 CHECK (encryption_scheme IN (1, 2)),
  dek_version INT NOT NULL,
  nonce BYTEA NOT NULL,
  ciphertext BYTEA NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Layer A: Canonical RFC 5545 Ledger
CREATE TABLE IF NOT EXISTS rfc5545_items (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
  ical_uid TEXT NOT NULL,
  recurrence_id_utc TIMESTAMPTZ NULL,
  component_type TEXT NOT NULL CHECK (component_type IN ('VEVENT', 'VTODO')),
  dtstart_utc TIMESTAMPTZ NULL,
  dtend_utc TIMESTAMPTZ NULL,
  time_span TSTZRANGE GENERATED ALWAYS AS (
    CASE
      WHEN dtstart_utc IS NOT NULL AND dtend_utc IS NOT NULL AND dtend_utc > dtstart_utc
      THEN tstzrange(dtstart_utc, dtend_utc, '[)')
      ELSE NULL
    END
  ) STORED,
  is_all_day BOOLEAN NOT NULL DEFAULT FALSE,
  transp TEXT NOT NULL DEFAULT 'OPAQUE' CHECK (transp IN ('OPAQUE', 'TRANSPARENT')),
  has_external_attendees BOOLEAN NOT NULL DEFAULT FALSE,
  source_readonly BOOLEAN NOT NULL DEFAULT FALSE,
  rrule TEXT NULL,
  exdates_utc TIMESTAMPTZ[] NOT NULL DEFAULT '{}',
  -- Encrypted PII & raw .ics payload (title, description, location, attendees, raw_ics)
  encryption_scheme SMALLINT NOT NULL DEFAULT 1 CHECK (encryption_scheme IN (1, 2)),
  dek_version INT NOT NULL,
  nonce BYTEA NOT NULL,
  ciphertext BYTEA NOT NULL,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_valid_event_bounds CHECK (dtstart_utc IS NULL OR dtend_utc IS NULL OR dtend_utc >= dtstart_utc)
);

CREATE INDEX IF NOT EXISTS idx_rfc5545_items_tenant_span
  ON rfc5545_items USING GIST (time_span)
  WHERE time_span IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rfc5545_items_lookup
  ON rfc5545_items (tenant_id, source_id, ical_uid);

-- Layer B: 1D Magnetic Shadow Graph
CREATE TABLE IF NOT EXISTS magnetic_storyline_nodes (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  parent_item_id UUID NULL REFERENCES rfc5545_items(id) ON DELETE SET NULL,
  day_bucket DATE NULL,
  storyline_rank INT NOT NULL DEFAULT 0,
  target_duration_min INT NOT NULL CHECK (target_duration_min > 0),
  actual_elapsed_duration_min INT NULL CHECK (actual_elapsed_duration_min IS NULL OR actual_elapsed_duration_min >= 0),
  min_viable_slice_min INT NOT NULL DEFAULT 15 CHECK (min_viable_slice_min >= 1),
  split_policy TEXT NOT NULL DEFAULT 'AUTO_SPLIT' CHECK (split_policy IN ('AUTO_SPLIT', 'JUMP_OVER')),
  node_state TEXT NOT NULL DEFAULT 'MEDIA_POOL' CHECK (node_state IN ('MEDIA_POOL', 'SCHEDULED', 'OVERFLOW_POOL', 'COMPLETED')),
  -- Encrypted PII container (title, first_frame_trigger, planning notes)
  encryption_scheme SMALLINT NOT NULL DEFAULT 1 CHECK (encryption_scheme IN (1, 2)),
  dek_version INT NOT NULL,
  nonce BYTEA NOT NULL,
  ciphertext BYTEA NOT NULL,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_storyline_tenant_day_rank
  ON magnetic_storyline_nodes (tenant_id, day_bucket, storyline_rank);

-- Layer B: Local Transition Handles (J/L Buffers), even on immutable external .ics anchors
CREATE TABLE IF NOT EXISTS anchor_transition_buffers (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
  ical_uid TEXT NOT NULL,
  recurrence_key TEXT NOT NULL DEFAULT '',
  pre_buffer_min INT NOT NULL DEFAULT 0 CHECK (pre_buffer_min >= 0 AND pre_buffer_min <= 240),
  post_buffer_min INT NOT NULL DEFAULT 0 CHECK (post_buffer_min >= 0 AND post_buffer_min <= 240),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, source_id, ical_uid, recurrence_key)
);

-- Multi-device Idempotent Intent Command Ledger
CREATE TABLE IF NOT EXISTS applied_intent_commands (
  command_id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  command_kind TEXT NOT NULL,
  base_revision BIGINT NOT NULL,
  applied_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Phase 2 Ready: Coalesced Outbox with Anti-Echo Fingerprint
CREATE TABLE IF NOT EXISTS sync_outbox (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
  ical_uid TEXT NOT NULL,
  coalesce_until_utc TIMESTAMPTZ NOT NULL,
  origin_fingerprint TEXT NOT NULL,
  dispatched_at_utc TIMESTAMPTZ NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Strict Row-Level Security (RLS) on every tenant table (fail-closed when app.current_tenant_id is unset)
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenants_isolation ON tenants;
CREATE POLICY rls_tenants_isolation ON tenants
  USING (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE tenant_deks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_deks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_tenant_deks_isolation ON tenant_deks;
CREATE POLICY rls_tenant_deks_isolation ON tenant_deks
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE calendar_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_sources FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_calendar_sources_isolation ON calendar_sources;
CREATE POLICY rls_calendar_sources_isolation ON calendar_sources
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE rfc5545_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE rfc5545_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_rfc5545_items_isolation ON rfc5545_items;
CREATE POLICY rls_rfc5545_items_isolation ON rfc5545_items
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE magnetic_storyline_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE magnetic_storyline_nodes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_magnetic_storyline_nodes_isolation ON magnetic_storyline_nodes;
CREATE POLICY rls_magnetic_storyline_nodes_isolation ON magnetic_storyline_nodes
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE anchor_transition_buffers ENABLE ROW LEVEL SECURITY;
ALTER TABLE anchor_transition_buffers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_anchor_transition_buffers_isolation ON anchor_transition_buffers;
CREATE POLICY rls_anchor_transition_buffers_isolation ON anchor_transition_buffers
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE applied_intent_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE applied_intent_commands FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_applied_intent_commands_isolation ON applied_intent_commands;
CREATE POLICY rls_applied_intent_commands_isolation ON applied_intent_commands
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE sync_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_outbox FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_sync_outbox_isolation ON sync_outbox;
CREATE POLICY rls_sync_outbox_isolation ON sync_outbox
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tlc_app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      tenants,
      tenant_deks,
      calendar_sources,
      rfc5545_items,
      magnetic_storyline_nodes,
      anchor_transition_buffers,
      applied_intent_commands,
      sync_outbox
    TO tlc_app_runtime;
  END IF;
END
$$;

COMMIT;
