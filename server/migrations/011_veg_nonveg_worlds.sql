-- Migration 011: Two Food Worlds (Veg & Non-Veg support on restaurants & products)

ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS food_scope TEXT NOT NULL DEFAULT 'veg'
  CHECK (food_scope IN ('veg', 'non_veg', 'both'));

DO $$
DECLARE
  c_name text;
BEGIN
  SELECT conname INTO c_name
    FROM pg_constraint
   WHERE conrelid = 'products'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) ILIKE '%food_type%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE products DROP CONSTRAINT %I', c_name);
  END IF;
  ALTER TABLE products
    ADD CONSTRAINT products_food_type_check
    CHECK (food_type IN ('veg', 'vegan', 'non_veg', 'egg', 'other'));
END $$;
