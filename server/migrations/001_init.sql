-- Bhookzy — initial schema (PostgreSQL 13+)
-- All money values are whole rupees stored as INTEGER (no floating point).
-- All timestamps are TIMESTAMPTZ (UTC internally, reported in Asia/Kolkata by the API).

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- Identity & access
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind          TEXT        NOT NULL CHECK (kind IN ('admin', 'customer')),
  email         TEXT,
  phone         TEXT,
  full_name     TEXT        NOT NULL,
  password_hash TEXT,                     -- NULL for password-less customer identities
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_admin_needs_login CHECK (kind <> 'admin' OR (email IS NOT NULL AND password_hash IS NOT NULL))
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX users_phone_uq ON users (phone) WHERE phone IS NOT NULL AND kind = 'customer';
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Admin role profile. 'owner' sees everything; 'manager' is limited to rows in admin_restaurants.
CREATE TABLE admin_users (
  user_id       BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  role          TEXT        NOT NULL CHECK (role IN ('owner', 'manager')),
  last_login_at TIMESTAMPTZ,
  created_by    BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE admin_sessions (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash   TEXT        NOT NULL UNIQUE,   -- SHA-256 of the cookie token; the raw token is never stored
  user_id      BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX admin_sessions_user_idx ON admin_sessions (user_id);
CREATE INDEX admin_sessions_expiry_idx ON admin_sessions (expires_at);

CREATE TABLE login_attempts (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  identifier TEXT        NOT NULL,           -- lower-cased email that was tried
  ip         TEXT,
  success    BOOLEAN     NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_ident_idx ON login_attempts (identifier, created_at DESC);
CREATE INDEX login_attempts_ip_idx ON login_attempts (ip, created_at DESC);

CREATE TABLE admin_audit_log (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT        NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  details    JSONB,
  ip         TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_created_idx ON admin_audit_log (created_at DESC);

-- ---------------------------------------------------------------------------
-- Media (images are stored in the database so uploads survive on any host)
-- ---------------------------------------------------------------------------
CREATE TABLE media (
  id         TEXT PRIMARY KEY,               -- random url-safe id
  mime       TEXT        NOT NULL,
  data       BYTEA       NOT NULL,
  thumb      BYTEA,
  width      INTEGER,
  height     INTEGER,
  bytes      INTEGER     NOT NULL,
  created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Restaurants & menu
-- ---------------------------------------------------------------------------
CREATE TABLE restaurants (
  id                      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug                    TEXT        NOT NULL UNIQUE,
  name                    TEXT        NOT NULL,
  description             TEXT,
  cuisine_text            TEXT,                         -- e.g. "Tandoori Chaap | Rolls | Biryani"
  logo_url                TEXT,
  cover_url               TEXT,
  address                 TEXT,
  area                    TEXT,
  latitude                NUMERIC(9,6),
  longitude               NUMERIC(9,6),
  phone                   TEXT,
  delivery_available      BOOLEAN     NOT NULL DEFAULT TRUE,
  min_order_value         INTEGER     NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),
  delivery_charge         INTEGER CHECK (delivery_charge >= 0),         -- NULL = use the delivery zone / default
  free_delivery_above     INTEGER CHECK (free_delivery_above >= 0),     -- NULL = use the delivery zone / default
  prep_time_min           INTEGER     NOT NULL DEFAULT 20 CHECK (prep_time_min >= 0),
  est_delivery_min        INTEGER     NOT NULL DEFAULT 25 CHECK (est_delivery_min >= 0),
  est_delivery_max        INTEGER     NOT NULL DEFAULT 35 CHECK (est_delivery_max >= est_delivery_min),
  online_ordering_enabled BOOLEAN     NOT NULL DEFAULT TRUE,
  is_featured             BOOLEAN     NOT NULL DEFAULT FALSE,
  is_active               BOOLEAN     NOT NULL DEFAULT TRUE,        -- deactivate instead of deleting
  sort_order              INTEGER     NOT NULL DEFAULT 0,
  rating                  NUMERIC(2,1) CHECK (rating BETWEEN 0 AND 5),  -- optional, admin-entered
  rating_count_text       TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_restaurants_updated BEFORE UPDATE ON restaurants FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Manager scoping (owner sees all restaurants; managers only these).
CREATE TABLE admin_restaurants (
  admin_user_id BIGINT NOT NULL REFERENCES admin_users(user_id) ON DELETE CASCADE,
  restaurant_id BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  PRIMARY KEY (admin_user_id, restaurant_id)
);

-- day_of_week: 0 = Sunday ... 6 = Saturday. closes_at <= opens_at means "closes after midnight".
CREATE TABLE restaurant_hours (
  restaurant_id BIGINT   NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  day_of_week   SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  opens_at      TIME     NOT NULL DEFAULT '17:00',
  closes_at     TIME     NOT NULL DEFAULT '22:30',
  is_closed     BOOLEAN  NOT NULL DEFAULT FALSE,
  PRIMARY KEY (restaurant_id, day_of_week)
);

CREATE TABLE restaurant_categories (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id BIGINT      NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name          TEXT        NOT NULL,
  slug          TEXT        NOT NULL,
  image_url     TEXT,
  sort_order    INTEGER     NOT NULL DEFAULT 0,
  is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, slug)
);
CREATE TRIGGER trg_categories_updated BEFORE UPDATE ON restaurant_categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE products (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id  BIGINT      NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  category_id    BIGINT      NOT NULL REFERENCES restaurant_categories(id) ON DELETE RESTRICT,
  legacy_id      TEXT UNIQUE,                         -- id used by the original single-file site (migration aid)
  name           TEXT        NOT NULL,
  description    TEXT,
  keywords       TEXT,
  image_url      TEXT,
  food_type      TEXT        NOT NULL DEFAULT 'veg' CHECK (food_type IN ('veg', 'vegan', 'other')),
  is_bestseller  BOOLEAN     NOT NULL DEFAULT FALSE,
  is_featured    BOOLEAN     NOT NULL DEFAULT FALSE,
  is_active      BOOLEAN     NOT NULL DEFAULT TRUE,
  prep_time_min  INTEGER CHECK (prep_time_min >= 0),
  spice_options  TEXT[]      NOT NULL DEFAULT '{}',   -- empty = no spice choice shown
  sort_order     INTEGER     NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX products_restaurant_idx ON products (restaurant_id, is_active);
CREATE INDEX products_category_idx ON products (category_id);
CREATE TRIGGER trg_products_updated BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Every product has at least one variant (a single "Regular" size, or Half/Full/...).
CREATE TABLE product_variants (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id BIGINT  NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  label      TEXT    NOT NULL,
  mrp        INTEGER NOT NULL CHECK (mrp >= 0),
  price      INTEGER NOT NULL CHECK (price >= 0),       -- selling price
  cost       INTEGER NOT NULL DEFAULT 0 CHECK (cost >= 0),  -- PRIVATE ingredient cost, never sent to customers
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT variant_price_le_mrp CHECK (price <= mrp)
);
CREATE INDEX product_variants_product_idx ON product_variants (product_id);

CREATE TABLE product_addons (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id BIGINT  NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  price      INTEGER NOT NULL CHECK (price >= 0),
  cost       INTEGER NOT NULL DEFAULT 0 CHECK (cost >= 0),  -- PRIVATE
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX product_addons_product_idx ON product_addons (product_id);

CREATE TABLE product_availability (
  product_id        BIGINT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  in_stock          BOOLEAN     NOT NULL DEFAULT TRUE,
  available_from    TIME,                    -- optional daily window (IST)
  available_to      TIME,
  unavailable_until TIMESTAMPTZ,             -- "snooze": out of stock until this moment
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_availability_updated BEFORE UPDATE ON product_availability FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Delivery, coupons, settings
-- ---------------------------------------------------------------------------
CREATE TABLE delivery_zones (
  id                      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name                    TEXT        NOT NULL,        -- full label used on the address form
  short_name              TEXT        NOT NULL,        -- label used in the header
  delivery_charge         INTEGER     NOT NULL DEFAULT 20 CHECK (delivery_charge >= 0),
  free_delivery_threshold INTEGER     NOT NULL DEFAULT 149 CHECK (free_delivery_threshold >= 0),
  min_order_value         INTEGER     NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),
  is_default              BOOLEAN     NOT NULL DEFAULT FALSE,
  is_custom_area          BOOLEAN     NOT NULL DEFAULT FALSE,  -- the "other nearby area" bucket for typed-in areas
  is_active               BOOLEAN     NOT NULL DEFAULT TRUE,
  sort_order              INTEGER     NOT NULL DEFAULT 0,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_zones_updated BEFORE UPDATE ON delivery_zones FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE coupons (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code           TEXT        NOT NULL,
  description    TEXT,
  discount_type  TEXT        NOT NULL CHECK (discount_type IN ('flat', 'percent')),
  discount_value INTEGER     NOT NULL CHECK (discount_value > 0),
  max_discount   INTEGER CHECK (max_discount > 0),          -- cap for percentage coupons
  min_order      INTEGER     NOT NULL DEFAULT 0 CHECK (min_order >= 0),
  starts_at      TIMESTAMPTZ,
  expires_at     TIMESTAMPTZ,
  usage_limit    INTEGER CHECK (usage_limit > 0),           -- total redemptions (cancelled orders do not count)
  per_customer_limit INTEGER CHECK (per_customer_limit > 0),
  restaurant_id  BIGINT REFERENCES restaurants(id) ON DELETE CASCADE,   -- NULL = valid at every restaurant
  is_public      BOOLEAN     NOT NULL DEFAULT TRUE,         -- listed in the Offers modal
  is_active      BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT coupon_percent_range CHECK (discount_type <> 'percent' OR discount_value <= 100)
);
CREATE UNIQUE INDEX coupons_code_uq ON coupons (upper(code));
CREATE TRIGGER trg_coupons_updated BEFORE UPDATE ON coupons FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE store_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB       NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Customers & orders
-- ---------------------------------------------------------------------------
CREATE TABLE customers (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       BIGINT REFERENCES users(id) ON DELETE SET NULL,   -- reserved for future OTP login
  phone         TEXT        NOT NULL UNIQUE,
  name          TEXT        NOT NULL,
  notes         TEXT,
  last_order_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_customers_updated BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE orders (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_code            TEXT        NOT NULL UNIQUE,                    -- BKZ-123456 (shown to customers)
  restaurant_id         BIGINT      NOT NULL REFERENCES restaurants(id) ON DELETE RESTRICT,
  restaurant_name       TEXT        NOT NULL,                           -- snapshot
  customer_id           BIGINT      NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  customer_name         TEXT        NOT NULL,
  customer_phone        TEXT        NOT NULL,
  address_tag           TEXT        NOT NULL DEFAULT 'Home',
  address_house         TEXT        NOT NULL,
  address_area          TEXT        NOT NULL,
  address_landmark      TEXT,
  delivery_instructions TEXT,
  zone_id               BIGINT REFERENCES delivery_zones(id) ON DELETE SET NULL,
  status                TEXT        NOT NULL DEFAULT 'new' CHECK (status IN (
                          'new', 'pending_confirmation', 'confirmed', 'preparing',
                          'ready_for_pickup', 'out_for_delivery', 'delivered', 'cancelled')),
  -- bill (all re-computed on the server from trusted prices)
  mrp_total             INTEGER     NOT NULL CHECK (mrp_total >= 0),
  subtotal              INTEGER     NOT NULL CHECK (subtotal >= 0),     -- selling price total incl. add-ons
  item_discount         INTEGER     NOT NULL DEFAULT 0 CHECK (item_discount >= 0),   -- mrp_total - subtotal
  coupon_code           TEXT,
  coupon_discount       INTEGER     NOT NULL DEFAULT 0 CHECK (coupon_discount >= 0),
  delivery_fee          INTEGER     NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  total                 INTEGER     NOT NULL CHECK (total >= 0),
  est_ingredient_cost   INTEGER     NOT NULL DEFAULT 0,                 -- PRIVATE snapshot, admin only
  payment_method        TEXT        NOT NULL CHECK (payment_method IN ('cod', 'upi_whatsapp', 'razorpay')),
  idempotency_key       TEXT UNIQUE,
  items_hash            TEXT,
  tracking_token        TEXT        NOT NULL,
  internal_notes        TEXT,
  cancel_reason         TEXT,                                           -- visible to the customer
  source                TEXT        NOT NULL DEFAULT 'web',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_at          TIMESTAMPTZ,
  delivered_at          TIMESTAMPTZ,
  cancelled_at          TIMESTAMPTZ,
  CONSTRAINT orders_total_consistent CHECK (total = subtotal - coupon_discount + delivery_fee)
);
CREATE INDEX orders_created_idx ON orders (created_at DESC);
CREATE INDEX orders_restaurant_created_idx ON orders (restaurant_id, created_at DESC);
CREATE INDEX orders_status_idx ON orders (status);
CREATE INDEX orders_phone_idx ON orders (customer_phone);
CREATE INDEX orders_customer_idx ON orders (customer_id);
CREATE INDEX orders_dupe_idx ON orders (customer_phone, items_hash, created_at DESC);
CREATE TRIGGER trg_orders_updated BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE order_items (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id      BIGINT      NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  restaurant_id BIGINT      NOT NULL REFERENCES restaurants(id) ON DELETE RESTRICT,
  product_id    BIGINT REFERENCES products(id) ON DELETE SET NULL,
  variant_id    BIGINT REFERENCES product_variants(id) ON DELETE SET NULL,
  product_name  TEXT        NOT NULL,                  -- snapshots: history survives menu edits/deletes
  variant_label TEXT,
  spice         TEXT,
  addons        JSONB       NOT NULL DEFAULT '[]',     -- [{id,name,price,cost}]
  qty           INTEGER     NOT NULL CHECK (qty > 0),
  unit_price    INTEGER     NOT NULL CHECK (unit_price >= 0),   -- variant price + add-ons
  unit_mrp      INTEGER     NOT NULL CHECK (unit_mrp >= 0),
  unit_cost     INTEGER     NOT NULL DEFAULT 0,                 -- PRIVATE
  line_total    INTEGER     NOT NULL CHECK (line_total >= 0),
  CONSTRAINT order_items_line_total CHECK (line_total = unit_price * qty)
);
CREATE INDEX order_items_order_idx ON order_items (order_id);
CREATE INDEX order_items_product_idx ON order_items (product_id);

-- One payment record per order. provider 'manual' = COD / UPI confirmed by the owner;
-- 'razorpay' is reserved for the future online-payment integration.
CREATE TABLE payments (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id        BIGINT      NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  method          TEXT        NOT NULL CHECK (method IN ('cod', 'upi_whatsapp', 'razorpay')),
  provider        TEXT        NOT NULL DEFAULT 'manual',
  status          TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
  amount_due      INTEGER     NOT NULL CHECK (amount_due >= 0),
  amount_received INTEGER     NOT NULL DEFAULT 0 CHECK (amount_received >= 0),
  reference       TEXT,
  provider_ref    TEXT,
  paid_at         TIMESTAMPTZ,
  recorded_by     BIGINT REFERENCES users(id) ON DELETE SET NULL,
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX payments_status_idx ON payments (status);
CREATE TRIGGER trg_payments_updated BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE order_status_history (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id    BIGINT      NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT        NOT NULL,
  changed_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_status_history_order_idx ON order_status_history (order_id, created_at);

CREATE TABLE reviews (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurant_id BIGINT REFERENCES restaurants(id) ON DELETE SET NULL,
  order_id      BIGINT REFERENCES orders(id) ON DELETE SET NULL,
  customer_name TEXT        NOT NULL,
  rating        SMALLINT    NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment       TEXT        NOT NULL,
  status        TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'hidden')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX reviews_status_idx ON reviews (status, created_at DESC);
