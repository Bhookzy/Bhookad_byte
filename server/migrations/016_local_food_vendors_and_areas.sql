-- Migration 016: Local Food Vendors (Street Stalls, Food Carts, Local Restaurants, Food Outlets) & Configurable Ranchi Areas

ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS vendor_type TEXT NOT NULL DEFAULT 'restaurant'
    CHECK (vendor_type IN ('restaurant', 'local_restaurant', 'street_stall', 'food_cart', 'food_outlet')),
  ADD COLUMN IF NOT EXISTS service_areas TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE restaurant_partners
  ADD COLUMN IF NOT EXISTS vendor_type TEXT NOT NULL DEFAULT 'restaurant'
    CHECK (vendor_type IN ('restaurant', 'local_restaurant', 'street_stall', 'food_cart', 'food_outlet')),
  ADD COLUMN IF NOT EXISTS food_scope TEXT NOT NULL DEFAULT 'veg'
    CHECK (food_scope IN ('veg', 'non_veg', 'both')),
  ADD COLUMN IF NOT EXISTS service_areas TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE restaurant_partners
  ALTER COLUMN fssai_number DROP NOT NULL;

CREATE INDEX IF NOT EXISTS restaurants_vendor_type_idx ON restaurants (vendor_type, is_active);

-- Ensure configurable Ranchi localities exist in delivery_zones without disturbing customized existing zones
INSERT INTO delivery_zones (name, short_name, delivery_charge, free_delivery_threshold, min_order_value, is_default, is_custom_area, is_active, sort_order)
SELECT v.name, v.short_name, v.delivery_charge, v.free_delivery_threshold, v.min_order_value, false, false, true, v.sort_order
FROM (
  VALUES
    ('Morabadi, Ranchi', 'Morabadi', 20, 149, 0, 15),
    ('Lalpur, Ranchi', 'Lalpur', 25, 149, 0, 20),
    ('Kanke Road, Ranchi', 'Kanke Road', 20, 149, 0, 25),
    ('Harmu, Ranchi', 'Harmu', 25, 149, 0, 30),
    ('Main Road, Ranchi', 'Main Road', 25, 149, 0, 35),
    ('Doranda, Ranchi', 'Doranda', 30, 199, 0, 40)
) AS v(name, short_name, delivery_charge, free_delivery_threshold, min_order_value, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM delivery_zones dz
  WHERE lower(dz.short_name) = lower(v.short_name)
     OR lower(dz.name) = lower(v.name)
);
