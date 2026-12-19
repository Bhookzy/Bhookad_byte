-- Migration 006: Delivery Partner Live Online Broadcast + Restaurant Partner Program (KYC, live kitchen dashboard, wallet & policies).

ALTER TABLE delivery_partners
  ADD COLUMN IF NOT EXISTS is_online BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_seen_online_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS restaurant_partners (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_code         TEXT        NOT NULL UNIQUE,
  owner_name           TEXT        NOT NULL,
  restaurant_name      TEXT        NOT NULL,
  phone                TEXT        NOT NULL UNIQUE,
  email                TEXT        NOT NULL UNIQUE,
  password_hash        TEXT        NOT NULL,
  address              TEXT        NOT NULL,
  city_area            TEXT        NOT NULL,
  description          TEXT,
  cuisine_text         TEXT,
  maps_url             TEXT,
  fssai_number         TEXT        NOT NULL,
  gst_number           TEXT,
  pan_number           TEXT        NOT NULL,
  aadhaar_masked       TEXT        NOT NULL,
  aadhaar_hash         TEXT        NOT NULL,
  bank_account_holder  TEXT,
  bank_account_number  TEXT,
  bank_ifsc            TEXT,
  upi_id               TEXT,
  restaurant_id        BIGINT REFERENCES restaurants(id) ON DELETE SET NULL,
  is_online            BOOLEAN     NOT NULL DEFAULT false,
  last_seen_online_at  TIMESTAMPTZ,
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
CREATE INDEX IF NOT EXISTS restaurant_partners_status_idx ON restaurant_partners (status, created_at DESC);
CREATE INDEX IF NOT EXISTS restaurant_partners_rest_idx ON restaurant_partners (restaurant_id);

DROP TRIGGER IF EXISTS trg_restaurant_partners_updated ON restaurant_partners;
CREATE TRIGGER trg_restaurant_partners_updated
  BEFORE UPDATE ON restaurant_partners
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS restaurant_partner_documents (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id  BIGINT      NOT NULL REFERENCES restaurant_partners(id) ON DELETE CASCADE,
  doc_type    TEXT        NOT NULL CHECK (doc_type IN ('restaurant_photo', 'owner_photo', 'fssai', 'pan', 'aadhaar')),
  mime        TEXT        NOT NULL,
  data        BYTEA       NOT NULL,
  size_bytes  INTEGER     NOT NULL CHECK (size_bytes > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (partner_id, doc_type)
);

CREATE TABLE IF NOT EXISTS restaurant_partner_sessions (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash   TEXT        NOT NULL UNIQUE,
  partner_id   BIGINT      NOT NULL REFERENCES restaurant_partners(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX IF NOT EXISTS restaurant_partner_sessions_partner_idx ON restaurant_partner_sessions (partner_id);
CREATE INDEX IF NOT EXISTS restaurant_partner_sessions_expiry_idx ON restaurant_partner_sessions (expires_at);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS restaurant_commission_rate NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS restaurant_net_earning INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS restaurant_partner_withdrawals (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id      BIGINT      NOT NULL REFERENCES restaurant_partners(id) ON DELETE CASCADE,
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
CREATE INDEX IF NOT EXISTS restaurant_partner_withdrawals_partner_idx ON restaurant_partner_withdrawals (partner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS restaurant_partner_tickets (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  partner_id  BIGINT      NOT NULL REFERENCES restaurant_partners(id) ON DELETE CASCADE,
  subject     TEXT        NOT NULL,
  message     TEXT        NOT NULL,
  status      TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  admin_reply TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS restaurant_partner_tickets_partner_idx ON restaurant_partner_tickets (partner_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_restaurant_partner_tickets_updated ON restaurant_partner_tickets;
CREATE TRIGGER trg_restaurant_partner_tickets_updated
  BEFORE UPDATE ON restaurant_partner_tickets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
