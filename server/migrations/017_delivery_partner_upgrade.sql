-- Upgrade Delivery Partner module: 3-category KYC, exact 75/25 ledger, Rs.700 min withdrawal,
-- 6-stage delivery tracking, and order rejection tracking.

ALTER TABLE delivery_partners
  ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pin_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS vehicle_category TEXT NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS vehicle_ev_exempt BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS bank_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bank_verified_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bank_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS correction_note TEXT;

ALTER TABLE delivery_partners
  ALTER COLUMN vehicle_number DROP NOT NULL,
  ALTER COLUMN dl_number DROP NOT NULL;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'delivery_partners'::regclass
       AND contype = 'c'
       AND (pg_get_constraintdef(oid) LIKE '%status%'
         OR pg_get_constraintdef(oid) LIKE '%vehicle_type%'
         OR pg_get_constraintdef(oid) LIKE '%vehicle_category%')
  LOOP
    EXECUTE format('ALTER TABLE delivery_partners DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

UPDATE delivery_partners
   SET vehicle_category = CASE
     WHEN LOWER(COALESCE(vehicle_type, '')) IN ('cycle', 'bicycle') THEN 'bicycle'
     WHEN LOWER(COALESCE(vehicle_type, '')) IN ('ev', 'e_vehicle', 'ev scooter', 'e-vehicle') THEN 'e_vehicle'
     ELSE 'other'
   END
 WHERE vehicle_category = 'other' OR vehicle_category IS NULL;

ALTER TABLE delivery_partners
  ADD CONSTRAINT delivery_partners_status_check
    CHECK (status IN ('pending', 'correction_requested', 'approved', 'rejected', 'suspended')),
  ADD CONSTRAINT delivery_partners_vehicle_type_check
    CHECK (LOWER(COALESCE(vehicle_type, '')) IN ('bicycle', 'e_vehicle', 'ev scooter', 'e-vehicle', 'bike', 'scooter', 'ev', 'cycle', 'car', 'other')),
  ADD CONSTRAINT delivery_partners_vehicle_category_check
    CHECK (vehicle_category IN ('bicycle', 'e_vehicle', 'other'));

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'partner_documents'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%doc_type%'
  LOOP
    EXECUTE format('ALTER TABLE partner_documents DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE partner_documents
  ADD CONSTRAINT partner_documents_doc_type_check
    CHECK (doc_type IN ('photo', 'aadhaar', 'pan', 'dl', 'dl_back', 'rc'));

ALTER TABLE partner_withdrawals
  ALTER COLUMN amount TYPE NUMERIC(10,2) USING amount::numeric(10,2);

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'partner_withdrawals'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE partner_withdrawals DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE partner_withdrawals
  ADD CONSTRAINT partner_withdrawals_status_check
    CHECK (status IN ('pending', 'approved', 'processing', 'paid', 'rejected'));

ALTER TABLE orders
  ALTER COLUMN partner_earning TYPE NUMERIC(10,2) USING partner_earning::numeric(10,2);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_stage TEXT NOT NULL DEFAULT 'unassigned',
  ADD COLUMN IF NOT EXISTS partner_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS partner_reached_pickup_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS partner_picked_up_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS out_for_delivery_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivery_distance_km NUMERIC(6,2);

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'orders'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%delivery_stage%'
  LOOP
    EXECUTE format('ALTER TABLE orders DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE orders
  ADD CONSTRAINT orders_delivery_stage_check
    CHECK (delivery_stage IN (
      'unassigned', 'assigned', 'accepted', 'reached_pickup',
      'picked_up', 'out_for_delivery', 'delivered', 'cancelled'
    ));

UPDATE orders
   SET delivery_stage = CASE
     WHEN status = 'delivered' THEN 'delivered'
     WHEN status = 'cancelled' THEN 'cancelled'
     WHEN status = 'out_for_delivery' THEN 'out_for_delivery'
     WHEN delivery_partner_id IS NOT NULL THEN 'assigned'
     ELSE 'unassigned'
   END
 WHERE delivery_stage = 'unassigned' AND (status <> 'new' OR delivery_partner_id IS NOT NULL);

CREATE TABLE IF NOT EXISTS partner_ledger (
  id BIGSERIAL PRIMARY KEY,
  partner_id BIGINT NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE,
  order_id BIGINT REFERENCES orders(id) ON DELETE SET NULL,
  withdrawal_id BIGINT REFERENCES partner_withdrawals(id) ON DELETE SET NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN (
    'delivery_earning', 'free_delivery_incentive', 'reversal',
    'withdrawal_hold', 'withdrawal_paid', 'withdrawal_release', 'adjustment'
  )),
  delivery_charge NUMERIC(10,2) NOT NULL DEFAULT 0,
  partner_share_pct NUMERIC(5,2) NOT NULL DEFAULT 75,
  partner_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  company_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  note TEXT,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS partner_ledger_order_earning_uq
  ON partner_ledger(order_id) WHERE entry_type = 'delivery_earning' AND order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS partner_ledger_order_incentive_uq
  ON partner_ledger(order_id) WHERE entry_type = 'free_delivery_incentive' AND order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS partner_ledger_order_reversal_uq
  ON partner_ledger(order_id) WHERE entry_type = 'reversal' AND order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_ledger_partner_idx
  ON partner_ledger(partner_id, created_at DESC);

INSERT INTO partner_ledger (
  partner_id, order_id, entry_type, delivery_charge, partner_share_pct,
  partner_amount, company_amount, note, created_at
)
SELECT
  o.delivery_partner_id,
  o.id,
  'delivery_earning',
  COALESCE(o.delivery_fee, 0)::numeric(10,2),
  COALESCE(o.partner_commission_rate, 75)::numeric(5,2),
  COALESCE(o.partner_earning, 0)::numeric(10,2),
  GREATEST(0, COALESCE(o.delivery_fee, 0) - COALESCE(o.partner_earning, 0))::numeric(10,2),
  'Migrated delivered order earning',
  COALESCE(o.delivered_at, o.created_at)
FROM orders o
WHERE o.delivery_partner_id IS NOT NULL
  AND o.status = 'delivered'
  AND COALESCE(o.partner_earning, 0) > 0
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS partner_order_rejections (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  partner_id BIGINT NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, partner_id)
);

CREATE INDEX IF NOT EXISTS partner_order_rejections_idx
  ON partner_order_rejections(partner_id, order_id);

UPDATE store_settings
   SET value = jsonb_set(
     jsonb_set(
       jsonb_set(
         value,
         '{min_withdrawal}',
         CASE
           WHEN COALESCE((value->>'min_withdrawal')::numeric, 100) <= 100 THEN '700'::jsonb
           ELSE to_jsonb((value->>'min_withdrawal')::numeric)
         END,
         true
       ),
       '{ev_requires_license_rc}',
       COALESCE(value->'ev_requires_license_rc', 'false'::jsonb),
       true
     ),
     '{free_delivery_incentive}',
     COALESCE(value->'free_delivery_incentive', '0'::jsonb),
     true
   )
 WHERE key = 'partner_program';
