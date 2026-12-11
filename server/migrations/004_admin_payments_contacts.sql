-- Migration 004: Admin recovery hash, restaurant contact numbers & Google Maps links,
-- payment verification statuses & screenshot proof, and default UPI payment number 9110062453.

ALTER TABLE admin_users
  ADD COLUMN IF NOT EXISTS recovery_hash TEXT;

ALTER TABLE restaurants
  ADD COLUMN IF NOT EXISTS maps_url TEXT,
  ADD COLUMN IF NOT EXISTS contact_numbers JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE restaurants
   SET contact_numbers = jsonb_build_array(phone)
 WHERE phone IS NOT NULL
   AND phone <> ''
   AND (contact_numbers IS NULL OR jsonb_array_length(contact_numbers) = 0);

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS screenshot_url TEXT,
  ADD COLUMN IF NOT EXISTS verified_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_status_check
  CHECK (status IN ('pending', 'verification_pending', 'verified', 'paid', 'failed', 'rejected', 'refunded'));

-- Ensure default UPI number 9110062453 is present if not customized yet.
INSERT INTO store_settings (key, value)
VALUES (
  'payment',
  '{"cod_enabled": true, "upi_whatsapp_enabled": true, "upi_number": "9110062453", "upi_id": "9110062453@upi", "upi_name": "Bhookzy", "upi_qr_url": "", "manual_verification_enabled": true}'::jsonb
)
ON CONFLICT (key) DO UPDATE
SET value = jsonb_build_object(
      'cod_enabled', COALESCE((store_settings.value->>'cod_enabled')::boolean, true),
      'upi_whatsapp_enabled', COALESCE((store_settings.value->>'upi_whatsapp_enabled')::boolean, true),
      'upi_number', CASE WHEN COALESCE(store_settings.value->>'upi_number', '') = '' THEN '9110062453' ELSE store_settings.value->>'upi_number' END,
      'upi_id', CASE WHEN COALESCE(store_settings.value->>'upi_id', '') = '' THEN '9110062453@upi' ELSE store_settings.value->>'upi_id' END,
      'upi_name', COALESCE(NULLIF(store_settings.value->>'upi_name', ''), 'Bhookzy'),
      'upi_qr_url', COALESCE(store_settings.value->>'upi_qr_url', ''),
      'manual_verification_enabled', COALESCE((store_settings.value->>'manual_verification_enabled')::boolean, true)
    ),
    updated_at = now();
