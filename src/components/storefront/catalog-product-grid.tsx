"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { CatalogProduct } from "@/features/catalog/types";

import { useFavorites } from "./favorites";
import { Reveal } from "./motion";
import { ProductCard } from "./product-card";

export function CatalogProductGrid({
  products,
  hasServerFilters,
  clearHref,
}: {
  products: readonly CatalogProduct[];
  hasServerFilters: boolean;
  clearHref: string;
}) {
  const searchParams = useSearchParams();
  const { ids } = useFavorites();
  const savedOnly = searchParams.get("saved") === "1";

  const visibleProducts = savedOnly
    ? (ids ? products.filter((product) => ids.has(product.id)) : products)
    : products;

  const hasFilters = hasServerFilters || savedOnly;
  const resultSummary = `${visibleProducts.length} product${visibleProducts.length === 1 ? "" : "s"}`;

  return (
    <>
      <p className="sr-only" role="status">{resultSummary}</p>
      <section className="product-grid" aria-label="Products">
        {visibleProducts.length ? visibleProducts.map((product, index) => (
          <Reveal key={product.handle} variant="cards" index={index}>
            <ProductCard product={product} index={index} />
          </Reveal>
        )) : (
          <div className="empty-state catalog-empty">
            <h2>{savedOnly ? "No saved products" : hasFilters ? "No products match" : "No published products"}</h2>
            <p>
              {savedOnly
                ? "Tap the heart on any item to save it here for quick comparison."
                : hasFilters
                  ? "Clear the current search and filters to see the full catalog."
                  : "The catalog is currently empty."}
            </p>
            {hasFilters ? <Link className="primary-link" href={clearHref}>Clear filters</Link> : null}
          </div>
        )}
      </section>
    </>
  );
}
