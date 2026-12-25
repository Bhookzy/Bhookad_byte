-- Enforce maximum 1 Hot Deal claim per mobile number and per customer account ID (non-cancelled orders).
CREATE UNIQUE INDEX IF NOT EXISTS orders_hot_deal_phone_uq
  ON orders (hot_deal_id, customer_phone)
  WHERE hot_deal_id IS NOT NULL AND status <> 'cancelled';

CREATE UNIQUE INDEX IF NOT EXISTS orders_hot_deal_user_uq
  ON orders (hot_deal_id, user_id)
  WHERE hot_deal_id IS NOT NULL AND user_id IS NOT NULL AND status <> 'cancelled';
