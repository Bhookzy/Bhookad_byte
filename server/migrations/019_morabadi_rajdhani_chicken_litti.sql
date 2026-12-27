-- Migration 019: Add Morabadi street food stall "Rajdhani Chicken Litti" with Half/Full variants (+₹20 markup applied).

DO $$
DECLARE
  v_rest_id BIGINT;
  v_cat_id BIGINT;
  v_prod_id BIGINT;
  d INT;
  dish RECORD;
BEGIN
  SELECT id INTO v_rest_id FROM restaurants WHERE slug = 'rajdhani-chicken-litti';
  IF v_rest_id IS NULL THEN
    INSERT INTO restaurants (
      slug, name, description, cuisine_text, food_scope, vendor_type,
      logo_url, cover_url, address, area, service_areas, phone,
      delivery_available, min_order_value, prep_time_min, est_delivery_min, est_delivery_max,
      online_ordering_enabled, is_featured, is_active, sort_order, rating, rating_count_text
    ) VALUES (
      'rajdhani-chicken-litti',
      'Rajdhani Chicken Litti',
      'Taste of Jharkhand — Popular Morabadi street food stall famous for Chicken Litti, Ghee Fry Chicken Litti, Chicken Rice Fry & Masala Chicken.',
      'Chicken Litti | Ghee Fry | Street Food',
      'non_veg',
      'street_stall',
      'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=300&q=80',
      'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=900&q=80',
      'Morabadi, Ranchi, Jharkhand',
      'Morabadi',
      ARRAY['Morabadi', 'Kanke Road', 'Lalpur'],
      '9110062453',
      TRUE, 0, 18, 20, 35, TRUE, TRUE, TRUE, 45, 4.6, '350+ Orders'
    )
    RETURNING id INTO v_rest_id;

    FOR d IN 0..6 LOOP
      INSERT INTO restaurant_hours (restaurant_id, day_of_week, opens_at, closes_at, is_closed)
      VALUES (v_rest_id, d, '11:00', '23:30', FALSE)
      ON CONFLICT (restaurant_id, day_of_week) DO NOTHING;
    END LOOP;
  ELSE
    UPDATE restaurants
       SET vendor_type = 'street_stall',
           food_scope = 'non_veg',
           area = 'Morabadi',
           service_areas = ARRAY['Morabadi', 'Kanke Road', 'Lalpur'],
           is_active = TRUE
     WHERE id = v_rest_id;
  END IF;

  INSERT INTO restaurant_categories (restaurant_id, name, slug, image_url, sort_order, is_active)
  VALUES (
    v_rest_id,
    'Chicken Litti & Specials',
    'chicken-litti-specials',
    'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=300&q=80',
    10,
    TRUE
  )
  ON CONFLICT (restaurant_id, slug) DO NOTHING;

  SELECT id INTO v_cat_id
    FROM restaurant_categories
   WHERE restaurant_id = v_rest_id AND slug = 'chicken-litti-specials';

  FOR dish IN
    SELECT * FROM (VALUES
      ('street_rajdhani_chicken_litti',
       'Chicken Litti (चिकन लिट्टी)',
       'Charcoal-style sattu litti served hot with spicy street-style chicken curry.',
       TRUE, TRUE, 80, 140, 10,
       'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=450&q=80'),
      ('street_rajdhani_ghee_fry_litti',
       'Ghee Fry Chicken Litti (घी फ्राई चिकन लिट्टी)',
       'Crispy pure desi ghee toasted litti paired with rich masala chicken gravy.',
       TRUE, TRUE, 90, 160, 20,
       'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=450&q=80'),
      ('street_rajdhani_chicken_rice_fry',
       'Chicken Rice Fry (चिकन राईस फ्राई)',
       'Hot tawa-tossed spicy chicken fried rice from Rajdhani stall, Morabadi.',
       FALSE, FALSE, 80, 140, 30,
       'https://images.unsplash.com/photo-1589302168068-964664d93dc0?auto=format&fit=crop&w=450&q=80'),
      ('street_rajdhani_chicken',
       'Chicken Curry (चिकन)',
       'Signature spicy homestyle masala chicken curry prepared fresh.',
       TRUE, FALSE, 100, 180, 40,
       'https://images.unsplash.com/photo-1599487488170-d11ec9c172f0?auto=format&fit=crop&w=450&q=80')
    ) AS t(legacy_id, name, descr, best, feat, half_price, full_price, sort_ord, img)
  LOOP
    SELECT id INTO v_prod_id FROM products WHERE legacy_id = dish.legacy_id;
    IF v_prod_id IS NULL THEN
      INSERT INTO products (
        restaurant_id, category_id, legacy_id, name, description, keywords, image_url,
        food_type, is_bestseller, is_featured, is_active, spice_options, sort_order
      ) VALUES (
        v_rest_id, v_cat_id, dish.legacy_id, dish.name, dish.descr,
        lower(dish.name || ' chicken litti morabadi street food'), dish.img, 'non_veg',
        dish.best, dish.feat, TRUE, ARRAY['Medium', 'Spicy'], dish.sort_ord
      )
      RETURNING id INTO v_prod_id;

      INSERT INTO product_variants (product_id, label, mrp, price, cost, is_default, is_active, sort_order)
      VALUES
        (v_prod_id, 'Half', dish.half_price, dish.half_price, (dish.half_price * 65 / 100)::int, TRUE, TRUE, 10),
        (v_prod_id, 'Full', dish.full_price, dish.full_price, (dish.full_price * 65 / 100)::int, FALSE, TRUE, 20);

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
