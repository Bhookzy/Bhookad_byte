-- Migration 013: Per-restaurant public reviews & private post-delivery kitchen feedback.

ALTER TABLE reviews ADD COLUMN IF NOT EXISTS feedback_text TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS customer_phone TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS order_code TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS is_verified_order BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS partner_reply TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS partner_replied_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS reviews_order_unique_idx
  ON reviews (order_id) WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS reviews_restaurant_idx
  ON reviews (restaurant_id, status, created_at DESC);
