ALTER TABLE orders
  ADD COLUMN checkout_key_hash text,
  ADD CONSTRAINT orders_tenant_checkout_key_hash_unique UNIQUE (tenant_id, checkout_key_hash);
