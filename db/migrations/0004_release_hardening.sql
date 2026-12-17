-- Release-hardening migration:
-- 1. Checkout request payload hash for conflicting-replay detection
-- 2. Exactly-once inventory restocking timestamp on orders
-- 3. Collision-free per-tenant daily order number sequence
-- 4. Shared Postgres-backed rate limit store
-- 5. Migration-managed RLS and least-privilege role-scoped policies across all tables

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS checkout_request_hash text,
  ADD COLUMN IF NOT EXISTS inventory_restocked_at timestamptz;

CREATE TABLE IF NOT EXISTS order_number_counters (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_date date NOT NULL,
  last_seq integer NOT NULL DEFAULT 0,
  CONSTRAINT order_number_counters_pkey PRIMARY KEY (tenant_id, order_date),
  CONSTRAINT order_number_counters_seq_nonnegative CHECK (last_seq >= 0)
);

CREATE OR REPLACE FUNCTION public.next_order_sequence(p_tenant_id uuid, p_order_date date)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing_max integer;
  v_next integer;
BEGIN
  INSERT INTO public.order_number_counters (tenant_id, order_date, last_seq)
  VALUES (p_tenant_id, p_order_date, 0)
  ON CONFLICT (tenant_id, order_date) DO NOTHING;

  SELECT last_seq INTO v_next
  FROM public.order_number_counters
  WHERE tenant_id = p_tenant_id AND order_date = p_order_date
  FOR UPDATE;

  SELECT COALESCE(
    MAX(NULLIF(substring(order_number FROM '-([0-9]+)$'), '')::integer),
    0
  ) INTO v_existing_max
  FROM public.orders
  WHERE tenant_id = p_tenant_id
    AND (placed_at AT TIME ZONE 'UTC')::date = p_order_date;

  v_next := GREATEST(v_next, v_existing_max) + 1;

  UPDATE public.order_number_counters
  SET last_seq = v_next
  WHERE tenant_id = p_tenant_id AND order_date = p_order_date;

  RETURN v_next;
END;
$$;

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key text PRIMARY KEY,
  count integer NOT NULL,
  reset_at timestamptz NOT NULL,
  CONSTRAINT rate_limits_count_positive CHECK (count > 0)
);

-- Enable RLS across every application table directly inside migrations (deny-by-default).
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_ops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_number_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

-- Enforce least-privilege grants for Supabase PostgREST roles when present.
DO $$
DECLARE
  t text;
  all_tables text[] := ARRAY[
    'tenants', 'memberships', 'products', 'product_variants', 'media_references',
    'product_revisions', 'audit_events', 'customers', 'addresses', 'carts',
    'cart_items', 'orders', 'order_items', 'order_ops', 'order_number_counters',
    'rate_limits'
  ];
  realtime_tables text[] := ARRAY[
    'products', 'product_variants', 'orders', 'order_items', 'customers'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    FOREACH t IN ARRAY all_tables LOOP
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    END LOOP;
    REVOKE ALL ON FUNCTION public.next_order_sequence(uuid, date) FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    FOREACH t IN ARRAY all_tables LOOP
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    END LOOP;
    FOREACH t IN ARRAY realtime_tables LOOP
      EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    END LOOP;
    REVOKE ALL ON FUNCTION public.next_order_sequence(uuid, date) FROM authenticated;
  END IF;

  REVOKE ALL ON FUNCTION public.next_order_sequence(uuid, date) FROM PUBLIC;
END
$$;

-- Create role-scoped staff RLS policies when running in Supabase (auth.uid() available).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'auth') THEN
    CREATE OR REPLACE FUNCTION public.has_active_tenant_role(
      target_tenant uuid,
      allowed_roles public.membership_role[]
    )
    RETURNS boolean
    LANGUAGE sql
    SECURITY DEFINER
    SET search_path = public
    AS $fn$
      SELECT EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.tenant_id = target_tenant
          AND m.auth_user_id = auth.uid()
          AND m.status = 'active'
          AND m.role = ANY(allowed_roles)
      );
    $fn$;

    CREATE OR REPLACE FUNCTION public.is_active_tenant_member(target_tenant uuid)
    RETURNS boolean
    LANGUAGE sql
    SECURITY DEFINER
    SET search_path = public
    AS $fn$
      SELECT public.has_active_tenant_role(
        target_tenant,
        ARRAY['owner', 'catalog_editor', 'publisher', 'auditor']::public.membership_role[]
      );
    $fn$;

    REVOKE ALL ON FUNCTION public.has_active_tenant_role(uuid, public.membership_role[]) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.is_active_tenant_member(uuid) FROM PUBLIC;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      GRANT EXECUTE ON FUNCTION public.has_active_tenant_role(uuid, public.membership_role[]) TO authenticated;
      GRANT EXECUTE ON FUNCTION public.is_active_tenant_member(uuid) TO authenticated;
    END IF;

    -- Catalog tables: all active staff roles in the tenant may read.
    DROP POLICY IF EXISTS products_staff_read ON public.products;
    CREATE POLICY products_staff_read ON public.products
      FOR SELECT TO authenticated
      USING (public.has_active_tenant_role(
        tenant_id,
        ARRAY['owner', 'catalog_editor', 'publisher', 'auditor']::public.membership_role[]
      ));

    DROP POLICY IF EXISTS product_variants_staff_read ON public.product_variants;
    CREATE POLICY product_variants_staff_read ON public.product_variants
      FOR SELECT TO authenticated
      USING (public.has_active_tenant_role(
        tenant_id,
        ARRAY['owner', 'catalog_editor', 'publisher', 'auditor']::public.membership_role[]
      ));

    -- Order & customer PII tables: exclude catalog_editor.
    DROP POLICY IF EXISTS orders_staff_read ON public.orders;
    CREATE POLICY orders_staff_read ON public.orders
      FOR SELECT TO authenticated
      USING (public.has_active_tenant_role(
        tenant_id,
        ARRAY['owner', 'publisher', 'auditor']::public.membership_role[]
      ));

    DROP POLICY IF EXISTS order_items_staff_read ON public.order_items;
    CREATE POLICY order_items_staff_read ON public.order_items
      FOR SELECT TO authenticated
      USING (public.has_active_tenant_role(
        tenant_id,
        ARRAY['owner', 'publisher', 'auditor']::public.membership_role[]
      ));

    DROP POLICY IF EXISTS customers_staff_read ON public.customers;
    CREATE POLICY customers_staff_read ON public.customers
      FOR SELECT TO authenticated
      USING (public.has_active_tenant_role(
        tenant_id,
        ARRAY['owner', 'publisher', 'auditor']::public.membership_role[]
      ));
  END IF;
END
$$;
