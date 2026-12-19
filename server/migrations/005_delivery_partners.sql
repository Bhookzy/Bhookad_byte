-- Migration 005: Delivery Partner Program (registration, private KYC docs, commission, wallet payouts, support tickets, policies).

CREATE TABLE IF NOT EXISTS delivery_partners (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_code         TEXT        NOT NULL UNIQUE,
  full_name            TEXT        NOT NULL,
  phone                TEXT        NOT NULL UNIQUE,
  email                TEXT        NOT NULL UNIQUE,
  password_hash        TEXT        NOT NULL,
  address              TEXT        NOT NULL,
  emergency_contact    TEXT        NOT NULL,
  vehicle_type         TEXT        NOT NULL CHECK (vehicle_type IN ('Bike', 'Scooter', 'EV Scooter', 'Cycle', 'Other')),
  vehicle_number       TEXT        NOT NULL,
  aadhaar_masked       TEXT        NOT NULL,
  aadhaar_hash         TEXT        NOT NULL,
  pan_number           TEXT        NOT NULL,
  dl_number            TEXT        NOT NULL,
  bank_account_holder  TEXT,
  bank_account_number  TEXT,
  bank_ifsc            TEXT,
  upi_id               TEXT,
  status               TEXT        NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  rejection_reason     TEXT,
  terms_accepted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  terms_version        TEXT        NOT NULL DEFAULT '1.0',
  verified_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
  verified_at          TIMESTAMPTZ,
  last_login_at        TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS delivery_partners_status_idx ON delivery_partners (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_delivery_partners_updated ON delivery_partners;
CREATE TRIGGER trg_delivery_partners_updated
  BEFORE UPDATE ON delivery_partners
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Sensitive KYC documents (Photo, Aadhaar, PAN, Driving Licence) kept strictly separate from public /media.
CREATE TABLE IF NOT EXISTS partner_documents (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id  BIGINT      NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE,
  doc_type    TEXT        NOT NULL CHECK (doc_type IN ('photo', 'aadhaar', 'pan', 'dl')),
  mime        TEXT        NOT NULL,
  data        BYTEA       NOT NULL,
  size_bytes  INTEGER     NOT NULL CHECK (size_bytes > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (partner_id, doc_type)
);

CREATE TABLE IF NOT EXISTS partner_sessions (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash   TEXT        NOT NULL UNIQUE,
  partner_id   BIGINT      NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX IF NOT EXISTS partner_sessions_partner_idx ON partner_sessions (partner_id);
CREATE INDEX IF NOT EXISTS partner_sessions_expiry_idx ON partner_sessions (expires_at);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_partner_id BIGINT REFERENCES delivery_partners(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS partner_assigned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS partner_commission_rate NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS partner_earning INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS orders_partner_idx ON orders (delivery_partner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS partner_withdrawals (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id      BIGINT      NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE,
  amount          INTEGER     NOT NULL CHECK (amount > 0),
  payout_method   TEXT        NOT NULL CHECK (payout_method IN ('upi', 'bank')),
  payout_details  JSONB       NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected')),
  transaction_ref TEXT,
  admin_note      TEXT,
  processed_by    BIGINT REFERENCES users(id) ON DELETE SET NULL,
  processed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_withdrawals_partner_idx ON partner_withdrawals (partner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS partner_tickets (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id  BIGINT      NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE,
  subject     TEXT        NOT NULL,
  message     TEXT        NOT NULL,
  status      TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  admin_reply TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_tickets_partner_idx ON partner_tickets (partner_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_partner_tickets_updated ON partner_tickets;
CREATE TRIGGER trg_partner_tickets_updated
  BEFORE UPDATE ON partner_tickets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
