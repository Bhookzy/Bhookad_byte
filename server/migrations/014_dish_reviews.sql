-- Migration 014: Per-dish reviews support alongside restaurant-level reviews.

ALTER TABLE reviews ADD COLUMN IF NOT EXISTS product_id BIGINT REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS product_name TEXT;

DROP INDEX IF EXISTS reviews_order_unique_idx;
CREATE UNIQUE INDEX IF NOT EXISTS reviews_order_product_unique_idx
  ON reviews (order_id, COALESCE(product_id, 0)) WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS reviews_product_idx
  ON reviews (product_id, status, created_at DESC) WHERE product_id IS NOT NULL;
