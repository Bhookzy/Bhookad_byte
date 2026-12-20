-- Migration 007: Live GPS Order Tracking (Rider & Customer coordinates) + Simplified Restaurant Partner Registration (Name & FSSAI only).

ALTER TABLE delivery_partners
  ADD COLUMN IF NOT EXISTS current_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS current_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS location_updated_at TIMESTAMPTZ;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS customer_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS customer_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS rider_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS rider_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS rider_location_at TIMESTAMPTZ;

ALTER TABLE restaurant_partners
  ALTER COLUMN pan_number DROP NOT NULL,
  ALTER COLUMN aadhaar_masked DROP NOT NULL,
  ALTER COLUMN aadhaar_hash DROP NOT NULL;
