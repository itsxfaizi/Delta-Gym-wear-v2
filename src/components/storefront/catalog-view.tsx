import type { CatalogFacets, CatalogFilters, CatalogProduct } from "@/features/catalog/types";

import { CatalogCategoryNav } from "./catalog-category-nav";
import { CatalogControls } from "./catalog-controls";
import { CatalogProductGrid } from "./catalog-product-grid";
import { CatalogSortControl } from "./catalog-sort-control";

export function CatalogView({
  products,
  filters,
  facets,
  title = "All Products",
  clearHref = "/shop",
}: {
  products: readonly CatalogProduct[];
  filters: CatalogFilters;
  facets: CatalogFacets;
  title?: string;
  clearHref?: string;
}) {
  const hasFilters = Boolean(filters.q || filters.category || filters.sizes.length || filters.colors.length || filters.maxPrice || filters.inStockOnly);
  return (
    <main className="catalog-page">
      <div className="catalog-layout">
        <aside className="catalog-sidebar" aria-label="Catalog search and filters">
          <h2>Filters</h2>
          <CatalogControls
            filters={filters}
            facets={facets}
            currency={products[0]?.currency ?? "PKR"}
          />
        </aside>
        <div className="catalog-results">
          <div className="catalog-title-row">
            <CatalogCategoryNav title={title} active={filters.category} />
            <CatalogSortControl value={filters.sort} />
          </div>
          <CatalogProductGrid
            products={products}
            hasServerFilters={hasFilters}
            clearHref={clearHref}
          />
        </div>
      </div>
    </main>
  );
}
