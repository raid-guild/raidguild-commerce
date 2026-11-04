CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY, display_name text NOT NULL, email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS external_identities (
  issuer text NOT NULL, portal_user_id text NOT NULL, user_id text NOT NULL REFERENCES users(id),
  PRIMARY KEY (issuer, portal_user_id)
);
CREATE TABLE IF NOT EXISTS consumed_launches (
  issuer text NOT NULL, jti text NOT NULL, consumed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer,jti)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL, revoked_at timestamptz, identity_at timestamptz NOT NULL DEFAULT now(), portal_creator_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS portal_creator_until timestamptz;
CREATE TABLE IF NOT EXISTS role_assignments (
  user_id text NOT NULL REFERENCES users(id), role text NOT NULL, source text NOT NULL DEFAULT 'local',
  PRIMARY KEY(user_id,role)
);
-- Existing rows have no provenance. Preserve them until an owner marks an explicit local grant.
ALTER TABLE role_assignments ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'legacy';
ALTER TABLE role_assignments ALTER COLUMN source SET DEFAULT 'local';
CREATE TABLE IF NOT EXISTS agent_credentials (
  token_hash text PRIMARY KEY, name text NOT NULL, owner_user_id text NOT NULL REFERENCES users(id),
  scopes text[] NOT NULL, creator_id text, expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS offerings (
  id text PRIMARY KEY, creator_id text NOT NULL REFERENCES users(id), slug text UNIQUE,
  status text NOT NULL DEFAULT 'draft', current_revision int NOT NULL DEFAULT 1,
  approved_revision int, published_revision int, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS offering_revisions (
  offering_id text NOT NULL REFERENCES offerings(id), revision int NOT NULL,
  body jsonb NOT NULL, body_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(offering_id,revision)
);
CREATE TABLE IF NOT EXISTS reviews (
  id text PRIMARY KEY, offering_id text NOT NULL REFERENCES offerings(id), revision int NOT NULL,
  body_hash text NOT NULL, reviewer_id text NOT NULL REFERENCES users(id),
  decision text NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jobs (
  id text PRIMARY KEY, kind text NOT NULL, aggregate_id text NOT NULL,
  payload jsonb NOT NULL, status text NOT NULL DEFAULT 'queued', attempts int NOT NULL DEFAULT 0,
  error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS publications (
  offering_id text PRIMARY KEY REFERENCES offerings(id), revision int NOT NULL,
  mock_binding text NOT NULL UNIQUE, published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS carts (
  id text PRIMARY KEY, token_hash text NOT NULL, owner_user_id text REFERENCES users(id),
  lines jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY, cart_id text NOT NULL UNIQUE REFERENCES carts(id), owner_user_id text REFERENCES users(id),
  email text NOT NULL, status text NOT NULL DEFAULT 'pending', total_minor int NOT NULL,
  lines jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz
);
CREATE TABLE IF NOT EXISTS claims (
  id text PRIMARY KEY, order_id text NOT NULL REFERENCES orders(id), token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL, consumed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS entitlements (
  id text PRIMARY KEY, order_id text NOT NULL REFERENCES orders(id), line_id text NOT NULL,
  product_id text NOT NULL REFERENCES offerings(id), capability text NOT NULL,
  status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(order_id,line_id)
);
CREATE TABLE IF NOT EXISTS guest_access (
  token_hash text PRIMARY KEY, order_id text NOT NULL REFERENCES orders(id),
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS idempotency (
  actor_key text NOT NULL, operation text NOT NULL, idem_key text NOT NULL, request_hash text NOT NULL,
  status int NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_key,operation,idem_key)
);
CREATE TABLE IF NOT EXISTS audit_events (
  id text PRIMARY KEY, actor_key text NOT NULL, action text NOT NULL, resource_id text,
  detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS outbox (
  id text PRIMARY KEY, kind text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
);
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_kind_aggregate_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS jobs_kind_aggregate_revision_key ON jobs(kind,aggregate_id,((payload->>'revision')));
