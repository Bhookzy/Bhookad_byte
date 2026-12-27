-- Performance indexes across orders, payments, order_items, products, reviews, hot_deals & support_tickets

CREATE INDEX IF NOT EXISTS orders_created_at_desc_idx ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_created_idx ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_rest_status_created_idx ON orders(restaurant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_user_created_idx ON orders(user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_partner_status_idx ON orders(delivery_partner_id, status) WHERE delivery_partner_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS payments_status_idx ON payments(status);
CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON order_items(order_id);
CREATE INDEX IF NOT EXISTS order_items_product_id_idx ON order_items(product_id);

CREATE INDEX IF NOT EXISTS products_rest_active_sort_idx ON products(restaurant_id, is_active, sort_order, id);
CREATE INDEX IF NOT EXISTS product_variants_prod_active_idx ON product_variants(product_id, is_active, sort_order, id);
CREATE INDEX IF NOT EXISTS product_addons_prod_active_idx ON product_addons(product_id, is_active, sort_order, id);

CREATE INDEX IF NOT EXISTS reviews_status_created_idx ON reviews(status, created_at DESC);
CREATE INDEX IF NOT EXISTS reviews_status_rest_idx ON reviews(status, restaurant_id) WHERE restaurant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS reviews_status_prod_idx ON reviews(status, product_id) WHERE product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS hot_deals_status_expires_idx ON hot_deals(status, expires_at);
CREATE INDEX IF NOT EXISTS support_tickets_status_idx ON support_tickets(status) WHERE status = 'open';
