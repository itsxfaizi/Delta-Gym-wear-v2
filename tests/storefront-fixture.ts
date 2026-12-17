import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import { test as base } from "@playwright/test";

import { E2E_PRODUCT_HANDLE_PREFIX, envValue, withDb } from "./db";

loadEnvConfig(process.cwd(), true);

// Search and metadata can use the catalog as published.
export const usesDevelopmentCatalog = !process.env.DATABASE_URL;
export const storefrontFixture = !usesDevelopmentCatalog
  ? {
      title: "Airflow Stringer Tank",
      handle: "airflow-stringer-tank",
      search: "Airflow",
      typo: "stringr",
      reorderedSearch: "TANK airflow",
    }
  : {
      title: "Ease Fit Trouser",
      handle: "ease-fit-trouser",
      search: "Ease",
      typo: "trouserr",
      reorderedSearch: "TROUSER ease",
    };

const stockVariants = { color: "Black", inStock: "M", previousInStock: "S", soldOut: "L" } as const;
type StockProduct = typeof stockVariants & { handle: string; title: string };

export const test = base.extend<{ stockProduct: StockProduct }>({
  stockProduct: async ({}, provide) => {
    if (usesDevelopmentCatalog) {
      await provide({ ...stockVariants, handle: storefrontFixture.handle, title: storefrontFixture.title });
      return;
    }

    // Stock assertions own their inventory so ordering tests or normal catalog
    // changes cannot make the same variant both available and unavailable.
    const token = randomUUID();
    const handle = `${E2E_PRODUCT_HANDLE_PREFIX}zz-stock-${token}`;
    const title = `Storefront Stock Fixture ${token}`;
    const tenantId = envValue("DELTA_TENANT_ID");
    const productId = await withDb((sql) => sql.begin(async (tx) => {
      const [product] = await tx`
        insert into products (tenant_id, handle, title)
        values (${tenantId}, ${handle}, ${title}) returning id
      `;
      await tx`
        insert into product_variants (tenant_id, product_id, sku, color, size, price_amount, currency, stock_quantity)
        values
          (${tenantId}, ${product.id}, ${token + "-S"}, ${stockVariants.color}, ${stockVariants.previousInStock}, 599900, 'PKR', 12),
          (${tenantId}, ${product.id}, ${token + "-M"}, ${stockVariants.color}, ${stockVariants.inStock}, 599900, 'PKR', 12),
          (${tenantId}, ${product.id}, ${token + "-L"}, ${stockVariants.color}, ${stockVariants.soldOut}, 599900, 'PKR', 0)
      `;
      await tx`
        insert into media_references (tenant_id, product_id, object_key, alt_text)
        values (${tenantId}, ${product.id}, ${"/design-reference/assets/product-large-normal.png#fixture=" + token}, ${title})
      `;
      await tx`update products set status = 'published' where id = ${product.id}`;
      return product.id as string;
    }));

    try {
      await provide({ ...stockVariants, handle, title });
    } finally {
      await withDb((sql) => sql.begin(async (tx) => {
        await tx`update products set status = 'unpublished' where id = ${productId} and status = 'published'`;
        await tx`update products set status = 'archived' where id = ${productId} and status = 'unpublished'`;
      }));
    }
  },
});
