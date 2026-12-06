-- Switch existing stores from fixed 5-to-10 opening hours enforcement to manual ON/CLOSE control.
UPDATE store_settings
   SET value = jsonb_set(value, '{enforce_hours}', 'false'::jsonb, true),
       updated_at = now()
 WHERE key = 'service';
