ALTER TABLE "staff_login_tokens"
  ADD COLUMN IF NOT EXISTS "device_id" uuid REFERENCES "staff_devices"("id") ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS "staff_login_tokens_device_idx"
  ON "staff_login_tokens" USING btree ("device_id");
