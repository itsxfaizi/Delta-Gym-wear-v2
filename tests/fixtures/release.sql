-- Baseline for a fresh disposable Supabase database after db/migrations/*.sql.
-- The tenant ID is used as DELTA_TENANT_ID. Provision the owner through local Supabase Auth.
insert into tenants (id,slug,name) values ('a0040a18-c76a-4b6f-99bf-2744039f2664','release-validation','Delta release validation');
insert into products (id,tenant_id,handle,title,created_at,updated_at) values
  ('2da84e15-e779-4d9a-a067-187e16516ae8','a0040a18-c76a-4b6f-99bf-2744039f2664','airflow-stringer-tank','Airflow Stringer Tank','2026-01-01','2026-01-01'),
  ('eaae2e41-e0dc-48d1-aa19-feb84063a73f','a0040a18-c76a-4b6f-99bf-2744039f2664','ease-fit-trouser','Ease Fit Trouser','2025-01-01','2025-01-01');
insert into product_variants
  (id, tenant_id,product_id,sku,color,size,price_amount,currency,stock_quantity)
select
  fixture.id::uuid,p.tenant_id,p.id,fixture.sku,'Black',fixture.size,599900,'PKR',fixture.stock
from products p
join (values
  ('airflow-stringer-tank','5cf414b7-d557-4cb0-96ef-16cca1f25cd4','TEST-TANK-M','M',100),
  ('ease-fit-trouser','7baf905b-1367-4ed9-a348-f98204ec9581','TEST-TROUSER-M','M',100),
  ('ease-fit-trouser','23060b3e-0138-484f-b46a-d9cd3e6d2c60','TEST-TROUSER-L','L',0)
) fixture(handle,id,sku,size,stock) on fixture.handle=p.handle;
insert into media_references (tenant_id,product_id,object_key,alt_text)
select tenant_id,id,'/design-reference/assets/product-large-normal.png#fixture=' || handle,title from products;
update products set status='published';
