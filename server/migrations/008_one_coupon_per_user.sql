-- Enforce 1 coupon redemption per customer ID / mobile number across all coupons.
ALTER TABLE coupons ALTER COLUMN per_customer_limit SET DEFAULT 1;
UPDATE coupons SET per_customer_limit = 1 WHERE per_customer_limit IS NULL OR per_customer_limit <> 1;
