-- Migration 012: Seed Chicken Zaika (Non-Veg starter kitchen, categories, and 12 dishes) idempotently.

DO $$
DECLARE
  v_rest_id BIGINT;
  v_cat_chicken BIGINT;
  v_cat_mutton BIGINT;
  v_cat_fish BIGINT;
  v_cat_egg BIGINT;
  v_cat_biryani BIGINT;
  v_prod_id BIGINT;
  d INT;
  dish RECORD;
BEGIN
  SELECT id INTO v_rest_id FROM restaurants WHERE slug = 'chicken-zaika';
  IF v_rest_id IS NULL THEN
    INSERT INTO restaurants (
      slug, name, description, cuisine_text, food_scope, logo_url, cover_url,
      address, area, phone, delivery_available, min_order_value,
      prep_time_min, est_delivery_min, est_delivery_max,
      online_ordering_enabled, is_featured, is_active, sort_order, rating, rating_count_text
    ) VALUES (
      'chicken-zaika',
      'Chicken Zaika',
      'Authentic Hyderabadi biryani, smoky tandoori kebabs & rich non-veg curries.',
      'Biryani | Kebab | Curry',
      'non_veg',
      'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=300&q=80',
      'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=900&q=80',
      'Kanke Road, Near CMPDI, Ranchi',
      'Kanke Road',
      '9110062453',
      TRUE, 0, 22, 30, 40, TRUE, TRUE, TRUE, 40, 4.7, '2.3K+ Reviews'
    )
    RETURNING id INTO v_rest_id;

    FOR d IN 0..6 LOOP
      INSERT INTO restaurant_hours (restaurant_id, day_of_week, opens_at, closes_at, is_closed)
      VALUES (v_rest_id, d, '11:00', '23:30', FALSE)
      ON CONFLICT (restaurant_id, day_of_week) DO NOTHING;
    END LOOP;
  ELSE
    UPDATE restaurants SET food_scope = 'non_veg', is_active = TRUE WHERE id = v_rest_id;
  END IF;

  INSERT INTO restaurant_categories (restaurant_id, name, slug, image_url, sort_order, is_active)
  VALUES
    (v_rest_id, 'Chicken', 'chicken', 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=300&q=80', 10, TRUE),
    (v_rest_id, 'Mutton',  'mutton',  'https://images.unsplash.com/photo-1545247181-516773cae754?auto=format&fit=crop&w=300&q=80', 20, TRUE),
    (v_rest_id, 'Fish',    'fish',    'https://images.unsplash.com/photo-1580476262798-bddd9f4b7369?auto=format&fit=crop&w=300&q=80', 30, TRUE),
    (v_rest_id, 'Egg',     'egg',     'https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=300&q=80', 40, TRUE),
    (v_rest_id, 'Biryani', 'biryani', 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=300&q=80', 50, TRUE)
  ON CONFLICT (restaurant_id, slug) DO NOTHING;

  SELECT id INTO v_cat_chicken FROM restaurant_categories WHERE restaurant_id = v_rest_id AND slug = 'chicken';
  SELECT id INTO v_cat_mutton  FROM restaurant_categories WHERE restaurant_id = v_rest_id AND slug = 'mutton';
  SELECT id INTO v_cat_fish    FROM restaurant_categories WHERE restaurant_id = v_rest_id AND slug = 'fish';
  SELECT id INTO v_cat_egg     FROM restaurant_categories WHERE restaurant_id = v_rest_id AND slug = 'egg';
  SELECT id INTO v_cat_biryani FROM restaurant_categories WHERE restaurant_id = v_rest_id AND slug = 'biryani';

  FOR dish IN
    SELECT * FROM (VALUES
      ('nv_biryani_combo', v_cat_biryani, 'Chicken Biryani Combo', 'Hyderabadi Chicken Biryani + 2 Chicken Pcs + Mint Raita.', 'non_veg', TRUE, TRUE, 229, 299, 10, 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=450&q=80'),
      ('nv_tandoori_combo', v_cat_chicken, 'Tandoori Chicken Platter', 'Smoky charcoal-grilled Chicken + Mint Chutney & Salad.', 'non_veg', TRUE, TRUE, 249, 319, 20, 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=450&q=80'),
      ('nv_butter_chicken', v_cat_chicken, 'Butter Chicken Masala', 'Tender chicken simmered in creamy tomato makhani gravy.', 'non_veg', TRUE, FALSE, 219, 260, 30, 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=450&q=80'),
      ('nv_chicken_tikka', v_cat_chicken, 'Spicy Chicken Tikka (6 Pcs)', 'Juicy boneless chicken marinated in spices & tandoor-roasted.', 'non_veg', FALSE, FALSE, 189, 229, 40, 'https://images.unsplash.com/photo-1599487488170-d11ec9c172f0?auto=format&fit=crop&w=450&q=80'),
      ('nv_chicken_momos', v_cat_chicken, 'Juicy Chicken Momos (8 Pcs)', 'Steamed minced chicken dumplings served with fiery red chutney.', 'non_veg', TRUE, FALSE, 99, 129, 50, 'https://images.unsplash.com/photo-1625220194771-7ebdea0b70b9?auto=format&fit=crop&w=450&q=80'),
      ('nv_mutton_rogan', v_cat_mutton, 'Mutton Rogan Josh', 'Slow-cooked tender mutton in aromatic Kashmiri spice gravy.', 'non_veg', TRUE, FALSE, 299, 349, 60, 'https://images.unsplash.com/photo-1545247181-516773cae754?auto=format&fit=crop&w=450&q=80'),
      ('nv_mutton_kebab', v_cat_mutton, 'Mutton Seekh Kebab (4 Pcs)', 'Char-grilled minced mutton skewers with coriander & mint dip.', 'non_veg', FALSE, FALSE, 239, 279, 70, 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=450&q=80'),
      ('nv_fish_fry', v_cat_fish, 'Crispy Masala Fish Fry', 'Golden crispy spiced fish fillets with lemon wedges.', 'non_veg', TRUE, FALSE, 179, 219, 80, 'https://images.unsplash.com/photo-1580476262798-bddd9f4b7369?auto=format&fit=crop&w=450&q=80'),
      ('nv_fish_curry', v_cat_fish, 'Homestyle Rohu Fish Curry', 'Fresh fish cooked in traditional mustard & tomato gravy.', 'non_veg', FALSE, FALSE, 199, 239, 90, 'https://images.unsplash.com/photo-1626777552726-4a6b54c97e46?auto=format&fit=crop&w=450&q=80'),
      ('nv_egg_curry', v_cat_egg, 'Dhaba Masala Egg Curry (2 Eggs)', 'Boiled eggs simmered in rich onion-tomato dhaba gravy.', 'egg', FALSE, FALSE, 95, 120, 100, 'https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=450&q=80'),
      ('nv_egg_roll', v_cat_egg, 'Double Egg Chicken Roll', 'Flaky paratha stuffed with double egg, spiced chicken & onions.', 'egg', TRUE, FALSE, 119, 149, 110, 'https://images.unsplash.com/photo-1626700051175-6818013e1d4f?auto=format&fit=crop&w=450&q=80'),
      ('nv_dum_biryani', v_cat_biryani, 'Hyderabadi Chicken Dum Biryani', 'Long-grain basmati rice layered with saffron chicken & raita.', 'non_veg', TRUE, FALSE, 199, 249, 120, 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?auto=format&fit=crop&w=450&q=80')
    ) AS t(legacy_id, cat_id, name, descr, ftype, best, feat, price, mrp, sort_ord, img)
  LOOP
    SELECT id INTO v_prod_id FROM products WHERE legacy_id = dish.legacy_id;
    IF v_prod_id IS NULL THEN
      INSERT INTO products (
        restaurant_id, category_id, legacy_id, name, description, keywords, image_url,
        food_type, is_bestseller, is_featured, is_active, spice_options, sort_order
      ) VALUES (
        v_rest_id, dish.cat_id, dish.legacy_id, dish.name, dish.descr,
        lower(dish.name || ' ' || dish.ftype), dish.img, dish.ftype,
        dish.best, dish.feat, TRUE, ARRAY['Mild', 'Medium', 'Spicy'], dish.sort_ord
      )
      RETURNING id INTO v_prod_id;

      INSERT INTO product_variants (product_id, label, mrp, price, cost, is_default, is_active, sort_order)
      VALUES (v_prod_id, 'Regular', dish.mrp, dish.price, (dish.price * 55 / 100)::int, TRUE, TRUE, 10);

      INSERT INTO product_availability (product_id, in_stock)
      VALUES (v_prod_id, TRUE)
      ON CONFLICT (product_id) DO NOTHING;
    END IF;
  END LOOP;

  INSERT INTO store_settings(key, value) VALUES ('menu_version', '1'::jsonb)
  ON CONFLICT (key) DO UPDATE
    SET value = to_jsonb(COALESCE(NULLIF(store_settings.value #>> '{}', ''), '1')::int + 1),
        updated_at = now();
END $$;
