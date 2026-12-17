import "server-only";

import { cache } from "react";
import { and, eq, inArray } from "drizzle-orm";

import { fuzzyMatches } from "@/features/catalog/fuzzy";
import { matchesCatalogCategory } from "./categories";

import { isVariantPurchasable } from "./stock";
import { DEVELOPMENT_SEED_PRODUCTS, validateDevelopmentSeedAssets } from "./seed";
import type { CatalogCollection, CatalogFacets, CatalogFilters, CatalogProduct } from "./types";
import { createDatabase } from "@/server/db";
import { getCatalogTenantId } from "@/server/env";
import { mediaReferences, productVariants, products } from "@/server/db/schema";

function seedOrThrow(): readonly CatalogProduct[] {
  // Approved Phase 4A deviation: keep the exact exported Figma crops usable as
  // temporary development seed content until the Supabase catalog is provisioned.
  validateDevelopmentSeedAssets();
  // NEXT_PHASE is set by Next itself during any build, however it was launched;
  // npm_lifecycle_event only exists under `npm run build` and broke `npx next build`.
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    throw new Error("Development catalog seed content is disabled in the production runtime.");
  }
  return DEVELOPMENT_SEED_PRODUCTS;
}

/**
 * Single entry point for every public catalog read. Without `DATABASE_URL`, when
 * the catalog database is unreachable during a production build (private host, no
 * network in CI), and when it is unreachable in local development, reads fall back
 * to the development seed instead of failing. `seedOrThrow` still refuses to serve
 * seed content in the production runtime, so a real outage there stays loud.
 */
async function readCatalog<T>(read: () => Promise<T>, fromSeed: () => T): Promise<T> {
  if (!process.env.DATABASE_URL) return fromSeed();
  try {
    return await read();
  } catch (error) {
    const isBuild = process.env.NEXT_PHASE === "phase-production-build";
    // Dev falls back so an unreachable database (e.g. an IPv6-only Supabase direct
    // host on an IPv4-only network) does not make every storefront route a 500.
    // The seed is labelled `source: "development-seed"` wherever it is rendered.
    if (!isBuild && process.env.NODE_ENV !== "development") throw error;
    console.warn(
      `Catalog database unreachable ${isBuild ? "during build" : "in development"}; serving development seed content.`,
      error,
    );
    return fromSeed();
  }
}

const DEFAULT_CATALOG_FILTERS: CatalogFilters = {
  q: "",
  sizes: [],
  colors: [],
  sort: "featured",
};

const catalogTextCollator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

function compareProductTitles(left: CatalogProduct, right: CatalogProduct): number {
  return catalogTextCollator.compare(left.title, right.title)
    || catalogTextCollator.compare(left.handle, right.handle);
}

function compareFeaturedProducts(left: CatalogProduct, right: CatalogProduct): number {
  // No editorial rank is approved yet, so the existing public handle is the
  // deterministic featured ordering until an authoritative rank exists.
  return catalogTextCollator.compare(left.handle, right.handle);
}

function matchesSelectedVariant(product: CatalogProduct, filters: CatalogFilters): boolean {
  if (filters.sizes.length === 0 && filters.colors.length === 0) return true;

  return product.variants.some((variant) => {
    const size = variant.size?.trim().toLowerCase();
    const color = variant.color?.trim().toLowerCase();
    const matchesSize = filters.sizes.length === 0 || (size !== undefined && filters.sizes.includes(size));
    const matchesColor = filters.colors.length === 0 || (color !== undefined && filters.colors.includes(color));
    return matchesSize && matchesColor;
  });
}

function matchesCatalogPrice(product: CatalogProduct, maxPrice: number | null | undefined): boolean {
  return maxPrice === null || maxPrice === undefined || product.priceAmount <= maxPrice;
}

function matchesCatalogQuery(product: CatalogProduct, q: string): boolean {
  if (!q) return true;
  // The handle is hyphenated, so it only reads as words once normalized.
  return fuzzyMatches(q, `${product.title} ${product.handle} ${product.description ?? ""}`);
}

function compareCatalogProducts(left: CatalogProduct, right: CatalogProduct, sort: CatalogFilters["sort"]): number {
  if (sort === "featured") return compareFeaturedProducts(left, right);
  if (sort === "title-asc") return compareProductTitles(left, right);

  const priceDifference = left.priceAmount - right.priceAmount;
  const priceOrder = sort === "price-asc" ? priceDifference : -priceDifference;
  return priceOrder || compareProductTitles(left, right);
}

/** Applies an already-normalized catalog query without mutating the source products. */
export function filterPublishedProducts(
  products: readonly CatalogProduct[],
  filters: CatalogFilters,
): readonly CatalogProduct[] {
  return products
    .filter((product) => matchesCatalogQuery(product, filters.q)
      && matchesCatalogCategory(product, filters.category)
      && matchesSelectedVariant(product, filters)
      && matchesCatalogPrice(product, filters.maxPrice)
      && (!filters.inStockOnly || product.variants.some(isVariantPurchasable)))
    .toSorted((left, right) => compareCatalogProducts(left, right, filters.sort));
}

/**
 * Sizes are ordered by the conventional garment scale where the catalog uses it,
 * and alphabetically otherwise. No size taxonomy is authored in the design source.
 */
const GARMENT_SIZE_ORDER = ["xxs", "xs", "s", "m", "l", "xl", "xxl", "xxxl"] as const;

function compareCatalogSizes(left: string, right: string): number {
  const leftRank = GARMENT_SIZE_ORDER.indexOf(left.toLowerCase() as (typeof GARMENT_SIZE_ORDER)[number]);
  const rightRank = GARMENT_SIZE_ORDER.indexOf(right.toLowerCase() as (typeof GARMENT_SIZE_ORDER)[number]);
  if (leftRank !== -1 && rightRank !== -1) return leftRank - rightRank;
  if (leftRank !== -1) return -1;
  if (rightRank !== -1) return 1;
  return catalogTextCollator.compare(left, right);
}

/**
 * Derives the filter rail's options from the published catalog rather than a
 * hardcoded list, so the rail can never offer a value nothing is tagged with.
 */
export function catalogFacets(products: readonly CatalogProduct[]): CatalogFacets {
  const sizes = new Map<string, string>();
  const colors = new Map<string, string>();
  const prices: number[] = [];

  for (const product of products) {
    if (Number.isFinite(product.priceAmount) && product.priceAmount > 0) prices.push(product.priceAmount);
    for (const variant of product.variants) {
      const size = variant.size?.trim();
      const color = variant.color?.trim();
      if (size) sizes.set(size.toLowerCase(), size);
      if (color) colors.set(color.toLowerCase(), color);
    }
  }

  const min = prices.length ? Math.min(...prices) : 0;
  const max = prices.length ? Math.max(...prices) : 0;
  return {
    sizes: [...sizes.values()].toSorted(compareCatalogSizes),
    colors: [...colors.values()].toSorted((left, right) => catalogTextCollator.compare(left, right)),
    priceBounds: min < max ? { min, max } : null,
  };
}

/**
 * Batches published products + variants + active media into 3 SQL queries total
 * (down from 3N+1) and deduplicates repeated reads within a single RSC render via cache().
 */
const loadPublishedProductsCached = cache(async (): Promise<readonly CatalogProduct[]> => {
  return readCatalog(async () => {
    const db = createDatabase();
    const tenantId = getCatalogTenantId();
    const rows = await db
      .select()
      .from(products)
      .where(and(eq(products.tenantId, tenantId), eq(products.status, "published")));

    if (rows.length === 0) return [];
    const productIds = rows.map((row) => row.id);

    const [variants, media] = await Promise.all([
      db
        .select()
        .from(productVariants)
        .where(and(eq(productVariants.tenantId, tenantId), inArray(productVariants.productId, productIds))),
      db
        .select()
        .from(mediaReferences)
        .where(
          and(
            eq(mediaReferences.tenantId, tenantId),
            inArray(mediaReferences.productId, productIds),
            eq(mediaReferences.status, "active"),
          ),
        ),
    ]);

    const variantsByProduct = new Map<string, (typeof variants)[number][]>();
    for (const variant of variants) {
      const list = variantsByProduct.get(variant.productId);
      if (list) list.push(variant);
      else variantsByProduct.set(variant.productId, [variant]);
    }

    const mediaByProduct = new Map<string, (typeof media)[number][]>();
    for (const item of media) {
      const list = mediaByProduct.get(item.productId);
      if (list) list.push(item);
      else mediaByProduct.set(item.productId, [item]);
    }

    return rows.map((product): CatalogProduct => {
      const productVariantRows = variantsByProduct.get(product.id) ?? [];
      const productMediaRows = mediaByProduct.get(product.id) ?? [];
      return {
        id: product.id,
        handle: product.handle,
        title: product.title,
        description: product.description,
        status: "published",
        priceAmount: productVariantRows[0]?.priceAmount ?? 0,
        compareAtPriceAmount: productVariantRows[0]?.compareAtPriceAmount ?? null,
        currency: productVariantRows[0]?.currency ?? "PKR",
        rating: null,
        reviewCount: 0,
        source: "database",
        images: productMediaRows.map((item) => ({ src: item.objectKey, alt: item.altText ?? product.title })),
        variants: productVariantRows.map((item) => ({
          id: item.id,
          sku: item.sku,
          color: item.color,
          size: item.size,
          priceAmount: item.priceAmount,
          compareAtPriceAmount: item.compareAtPriceAmount,
          currency: item.currency,
          isAvailable: item.isAvailable,
          stockQuantity: item.stockQuantity,
          stockPolicy: item.stockPolicy,
        })),
      };
    });
  }, seedOrThrow);
});

export async function listPublishedProducts(): Promise<readonly CatalogProduct[]> {
  return loadPublishedProductsCached();
}

/** Reads the public catalog with normalized URL filters applied to published products only. */
export async function queryPublishedProducts(
  filters: CatalogFilters = DEFAULT_CATALOG_FILTERS,
): Promise<readonly CatalogProduct[]> {
  return filterPublishedProducts(await listPublishedProducts(), filters);
}

/**
 * The launch catalog has no persisted collection records. The all collection
 * is therefore derived from the current published product projection.
 */
export async function getPublishedCollection(
  handle: string,
  filters: CatalogFilters = DEFAULT_CATALOG_FILTERS,
): Promise<CatalogCollection | null> {
  if (handle.trim().toLowerCase() !== "all") return null;

  const published = await listPublishedProducts();
  return {
    handle: "all",
    title: "All Products",
    products: filterPublishedProducts(published, filters),
    facets: catalogFacets(published),
  };
}

const loadPublishedProductByHandleCached = cache(async (normalizedHandle: string): Promise<CatalogProduct | null> => {
  return readCatalog(
    () => readPublishedProduct(normalizedHandle),
    () => seedOrThrow().find((product) => product.handle === normalizedHandle) ?? null,
  );
});

export async function getPublishedProduct(
  handle: string,
  database?: ReturnType<typeof createDatabase>,
  scopedTenantId?: string,
): Promise<CatalogProduct | null> {
  const normalizedHandle = handle.trim().toLowerCase();
  if (!normalizedHandle || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalizedHandle)) return null;

  if (!database && !scopedTenantId) {
    return loadPublishedProductByHandleCached(normalizedHandle);
  }

  return readCatalog(
    () => readPublishedProduct(normalizedHandle, database, scopedTenantId),
    () => seedOrThrow().find((product) => product.handle === normalizedHandle) ?? null,
  );
}

/** Raw database read for one published product; callers go through `readCatalog`. */
async function readPublishedProduct(
  normalizedHandle: string,
  database?: ReturnType<typeof createDatabase>,
  scopedTenantId?: string,
): Promise<CatalogProduct | null> {
  const db = database ?? createDatabase();
  const tenantId = scopedTenantId ?? getCatalogTenantId();
  const [product] = await db
    .select()
    .from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.handle, normalizedHandle), eq(products.status, "published")))
    .limit(1);
  if (!product) return null;

  const [variants, media] = await Promise.all([
    db.select().from(productVariants).where(and(eq(productVariants.tenantId, tenantId), eq(productVariants.productId, product.id))),
    db.select().from(mediaReferences).where(and(eq(mediaReferences.tenantId, tenantId), eq(mediaReferences.productId, product.id), eq(mediaReferences.status, "active"))),
  ]);

  return {
    id: product.id,
    handle: product.handle,
    title: product.title,
    description: product.description,
    status: "published",
    // Database stores minor units. Currency formatting belongs to the UI boundary.
    priceAmount: variants[0]?.priceAmount ?? 0,
    compareAtPriceAmount: variants[0]?.compareAtPriceAmount ?? null,
    currency: variants[0]?.currency ?? "PKR",
    rating: null,
    reviewCount: 0,
    source: "database",
    images: media.map((item) => ({ src: item.objectKey, alt: item.altText ?? product.title })),
    variants: variants.map((item) => ({
      id: item.id,
      sku: item.sku,
      color: item.color,
      size: item.size,
      priceAmount: item.priceAmount,
      compareAtPriceAmount: item.compareAtPriceAmount,
      currency: item.currency,
      isAvailable: item.isAvailable,
      stockQuantity: item.stockQuantity,
      stockPolicy: item.stockPolicy,
    })),
  };
}
