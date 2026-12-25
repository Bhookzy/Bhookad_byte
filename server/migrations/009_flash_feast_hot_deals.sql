-- Migration 009: FLASH FEAST – Smart Cancelled Order to Hot Deal System

-- 1. Track cancellation origin, prep stage, and Hot Deal linkage on orders
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS cancelled_by_type TEXT CHECK (cancelled_by_type IN ('customer', 'restaurant', 'admin')),
  ADD COLUMN IF NOT EXISTS cancelled_from_status TEXT,
  ADD COLUMN IF NOT EXISTS hot_deal_id BIGINT,
  ADD COLUMN IF NOT EXISTS parent_cancelled_order_id BIGINT REFERENCES orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_hot_deal_order BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS food_saved_qty INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS orders_hot_deal_idx ON orders (hot_deal_id) WHERE hot_deal_id IS NOT NULL;

-- 2. Cancelled Orders tracking (separates prepared/eligible from unprepared/ineligible cancellations)
CREATE TABLE IF NOT EXISTS cancelled_orders (
  id                     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  original_order_id      BIGINT      NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  order_code             TEXT        NOT NULL,
  restaurant_id          BIGINT      NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  restaurant_name        TEXT        NOT NULL,
  cancelled_by           TEXT        NOT NULL CHECK (cancelled_by IN ('customer', 'restaurant', 'admin')),
  prep_status_at_cancel  TEXT        NOT NULL,
  is_prepared            BOOLEAN     NOT NULL DEFAULT FALSE,
  is_eligible_hot_deal   BOOLEAN     NOT NULL DEFAULT FALSE,
  items_snapshot         JSONB       NOT NULL DEFAULT '[]'::jsonb,
  total_qty              INTEGER     NOT NULL DEFAULT 1 CHECK (total_qty > 0),
  original_total         INTEGER     NOT NULL DEFAULT 0 CHECK (original_total >= 0),
  cancel_reason          TEXT,
  owner_decision         TEXT        NOT NULL DEFAULT 'PENDING'
    CHECK (owner_decision IN ('PENDING', 'ADDED_TO_HOT_DEAL', 'NOT_INTERESTED', 'INELIGIBLE')),
  owner_decided_by       TEXT,
  owner_decided_at       TIMESTAMPTZ,
  cancelled_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cancelled_orders_rest_idx ON cancelled_orders (restaurant_id, cancelled_at DESC);
CREATE INDEX IF NOT EXISTS cancelled_orders_eligible_idx ON cancelled_orders (is_eligible_hot_deal, owner_decision, cancelled_at DESC);

DROP TRIGGER IF EXISTS trg_cancelled_orders_updated ON cancelled_orders;
CREATE TRIGGER trg_cancelled_orders_updated
  BEFORE UPDATE ON cancelled_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Hot Deals created from approved cancelled food items
CREATE TABLE IF NOT EXISTS hot_deals (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  deal_code             TEXT        NOT NULL UNIQUE,
  cancelled_order_id    BIGINT      NOT NULL REFERENCES cancelled_orders(id) ON DELETE CASCADE,
  original_order_id     BIGINT      NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  restaurant_id         BIGINT      NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  restaurant_name       TEXT        NOT NULL,
  product_id            BIGINT REFERENCES products(id) ON DELETE SET NULL,
  variant_id            BIGINT REFERENCES product_variants(id) ON DELETE SET NULL,
  food_name             TEXT        NOT NULL,
  food_description      TEXT,
  food_image            TEXT,
  items_snapshot        JSONB       NOT NULL DEFAULT '[]'::jsonb,
  original_price        INTEGER     NOT NULL CHECK (original_price > 0),
  discount_percent      INTEGER     NOT NULL CHECK (discount_percent BETWEEN 1 AND 95),
  discounted_price      INTEGER     NOT NULL CHECK (discounted_price >= 1 AND discounted_price < original_price),
  initial_qty           INTEGER     NOT NULL CHECK (initial_qty > 0),
  available_qty         INTEGER     NOT NULL CHECK (available_qty >= 0),
  duration_hours        INTEGER     NOT NULL CHECK (duration_hours IN (1, 2)),
  safe_holding_until    TIMESTAMPTZ NOT NULL,
  safety_confirmed      BOOLEAN     NOT NULL DEFAULT FALSE,
  safety_notes          TEXT,
  safety_confirmed_by   TEXT,
  safety_confirmed_at   TIMESTAMPTZ,
  status                TEXT        NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'SOLD_OUT', 'EXPIRED', 'REJECTED', 'DEACTIVATED')),
  starts_at             TIMESTAMPTZ,
  expires_at            TIMESTAMPTZ,
  approved_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
  approved_at           TIMESTAMPTZ,
  rejection_reason      TEXT,
  created_by_partner_id BIGINT REFERENCES restaurant_partners(id) ON DELETE SET NULL,
  created_by_admin_id   BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hot_deals_active_idx ON hot_deals (status, expires_at DESC);
CREATE INDEX IF NOT EXISTS hot_deals_rest_idx ON hot_deals (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hot_deals_cancelled_idx ON hot_deals (cancelled_order_id);

DROP TRIGGER IF EXISTS trg_hot_deals_updated ON hot_deals;
CREATE TRIGGER trg_hot_deals_updated
  BEFORE UPDATE ON hot_deals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Add FK on orders.hot_deal_id safely
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_hot_deal_fk') THEN
    ALTER TABLE orders
      ADD CONSTRAINT orders_hot_deal_fk
      FOREIGN KEY (hot_deal_id) REFERENCES hot_deals(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 4. Flash Feast notifications for restaurant owners, admins, and customers
CREATE TABLE IF NOT EXISTS flash_feast_notifications (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  audience        TEXT        NOT NULL CHECK (audience IN ('restaurant_partner', 'admin', 'customer')),
  restaurant_id   BIGINT REFERENCES restaurants(id) ON DELETE CASCADE,
  partner_id      BIGINT REFERENCES restaurant_partners(id) ON DELETE CASCADE,
  user_id         BIGINT REFERENCES users(id) ON DELETE CASCADE,
  customer_phone  TEXT,
  hot_deal_id     BIGINT REFERENCES hot_deals(id) ON DELETE CASCADE,
  order_id        BIGINT REFERENCES orders(id) ON DELETE CASCADE,
  type            TEXT        NOT NULL,
  title           TEXT        NOT NULL,
  message         TEXT        NOT NULL,
  payload         JSONB       NOT NULL DEFAULT '{}'::jsonb,
  is_read         BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ff_notif_partner_idx ON flash_feast_notifications (restaurant_id, created_at DESC) WHERE audience = 'restaurant_partner';
CREATE INDEX IF NOT EXISTS ff_notif_admin_idx ON flash_feast_notifications (created_at DESC) WHERE audience = 'admin';
CREATE INDEX IF NOT EXISTS ff_notif_cust_idx ON flash_feast_notifications (created_at DESC) WHERE audience = 'customer';
CREATE INDEX IF NOT EXISTS ff_notif_deal_type_idx ON flash_feast_notifications (hot_deal_id, type);
