"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { formatMoney } from "@/features/catalog/money";
import type { CatalogFacets, CatalogFilters } from "@/features/catalog/types";

import { useFavorites } from "./favorites";

const SEARCH_DEBOUNCE_MS = 300;

export function CatalogControls({
  filters,
  facets,
  currency,
}: {
  filters: CatalogFilters;
  facets: CatalogFacets;
  currency: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { ids: favoriteIds } = useFavorites();
  const bounds = facets.priceBounds;
  const urlQuery = searchParams.get("q") ?? "";
  const savedOnly = searchParams.get("saved") === "1";
  const urlPrice = filters.maxPrice ?? bounds?.max ?? 0;
  const [query, setQuery] = useState(urlQuery);
  const [maxPrice, setMaxPrice] = useState(urlPrice);
  const [previousFilters, setPreviousFilters] = useState({ query: urlQuery, price: urlPrice });

  const activeFilterCount =
    filters.sizes.length +
    filters.colors.length +
    (filters.maxPrice ? 1 : 0) +
    (savedOnly ? 1 : 0);

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(() => activeFilterCount > 0);

  // Sync back/forward and cleared filters while keeping the focused controls mounted.
  if (previousFilters.query !== urlQuery || previousFilters.price !== urlPrice) {
    setPreviousFilters({ query: urlQuery, price: urlPrice });
    if (previousFilters.query !== urlQuery) setQuery(urlQuery);
    if (previousFilters.price !== urlPrice) setMaxPrice(urlPrice);
  }

  const navigate = (mutate: (params: URLSearchParams) => void) => {
    const params = new URLSearchParams(window.location.search);
    mutate(params);
    const next = params.toString();
    const href = next ? `${pathname}?${next}` : pathname;
    if (href !== `${pathname}${window.location.search}`) router.push(href, { scroll: false });
  };

  const commitQuery = (value: string) => {
    const trimmed = value.trim();
    navigate((params) => {
      if (trimmed) params.set("q", trimmed);
      else params.delete("q");
    });
  };

  // Typing writes to the URL on a pause rather than on a button press, so the
  // results follow the field. Debouncing in the handler rather than an effect
  // keeps a keystroke from scheduling a render just to schedule a timer.
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleQuery = (value: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => commitQuery(value), SEARCH_DEBOUNCE_MS);
  };

  const commitQueryNow = (value: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    commitQuery(value);
  };

  // Back/Forward can change the query without unmounting the catalog controls.
  useEffect(() => {
    const cancelSearch = () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      searchTimer.current = null;
    };
    const restoreSearch = () => {
      cancelSearch();
      setQuery(new URLSearchParams(window.location.search).get("q") ?? "");
    };
    const focusSearchOnHash = () => {
      if (window.location.hash === "#catalog-search") {
        document.getElementById("product-search")?.focus();
      }
    };
    focusSearchOnHash();
    window.addEventListener("popstate", restoreSearch);
    window.addEventListener("hashchange", focusSearchOnHash);
    return () => {
      window.removeEventListener("popstate", restoreSearch);
      window.removeEventListener("hashchange", focusSearchOnHash);
      cancelSearch();
    };
  }, [pathname]);

  const toggleValue = (key: "size" | "color", value: string, checked: boolean) => {
    navigate((params) => {
      const current = new Set(params.getAll(key).map((item) => item.toLowerCase()));
      if (checked) current.add(value.toLowerCase());
      else current.delete(value.toLowerCase());
      params.delete(key);
      [...current].forEach((item) => params.append(key, item));
    });
  };

  const toggleSaved = (checked: boolean) => {
    navigate((params) => {
      if (checked) params.set("saved", "1");
      else params.delete("saved");
    });
  };

  const commitMaxPrice = () => {
    if (!bounds) return;
    navigate((params) => {
      if (maxPrice >= bounds.max) params.delete("maxPrice");
      else params.set("maxPrice", String(maxPrice));
    });
  };

  const hasActiveFilters = Boolean(
    filters.q || filters.category || filters.sizes.length || filters.colors.length || filters.maxPrice || savedOnly || filters.sort !== "featured",
  );
  const savedCount = favoriteIds?.size ?? 0;

  return (
    <div className="catalog-controls">
      <form
        id="catalog-search"
        className="catalog-search"
        role="search"
        noValidate
        onSubmit={(event) => {
          // The query is already debounced into the URL; Enter just commits it now.
          event.preventDefault();
          commitQueryNow(query);
        }}
      >
        <label htmlFor="product-search">Search the catalog</label>
        <div className="catalog-search-input-wrap">
          <svg
            className="catalog-search-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="square"
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="11" cy="11" r="7" />
            <line x1="20" y1="20" x2="16.2" y2="16.2" />
          </svg>
          {/* No aria-label: it would override the visible label and break WCAG 2.5.3 (Label in Name). */}
          <input
            id="product-search"
            type="search"
            name="q"
            placeholder="Search products…"
            value={query}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setQuery(value);
              scheduleQuery(value);
            }}
          />
          {query ? (
            <button
              type="button"
              className="clear-search"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                commitQueryNow("");
              }}
            >
              <span aria-hidden="true">&times;</span>
            </button>
          ) : null}
        </div>
      </form>

      <button
        type="button"
        className="mobile-filters-toggle"
        aria-expanded={mobileFiltersOpen}
        aria-controls="catalog-filter-panel"
        onClick={() => setMobileFiltersOpen((open) => !open)}
      >
        <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}</span>
        <span aria-hidden="true">{mobileFiltersOpen ? "−" : "+"}</span>
      </button>

      <div id="catalog-filter-panel" className={`catalog-filter-bar${mobileFiltersOpen ? " is-open" : ""}`}>
        <fieldset>
          <legend>Collection</legend>
          <label>
            <input
              type="checkbox"
              name="saved"
              value="1"
              checked={savedOnly}
              onChange={(event) => toggleSaved(event.currentTarget.checked)}
            />
            <span>Saved{savedCount > 0 ? ` (${savedCount})` : ""}</span>
          </label>
        </fieldset>
        {facets.sizes.length ? (
          <fieldset>
            <legend>Size</legend>
            {facets.sizes.map((size) => (
              <label key={size}>
                <input
                  type="checkbox"
                  name="size"
                  value={size}
                  checked={filters.sizes.includes(size.toLowerCase())}
                  onChange={(event) => toggleValue("size", size, event.currentTarget.checked)}
                />{" "}
                <span>{size}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {facets.colors.length ? (
          <fieldset>
            <legend>Colour</legend>
            {facets.colors.map((color) => (
              <label key={color}>
                <input
                  type="checkbox"
                  name="color"
                  value={color}
                  checked={filters.colors.includes(color.toLowerCase())}
                  onChange={(event) => toggleValue("color", color, event.currentTarget.checked)}
                />{" "}
                {/* The swatch is decoration: the visible colour name is the accessible name. */}
                <span className={`swatch swatch-${color.toLowerCase()}`} aria-hidden="true" /> <span>{color}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {bounds ? (
          <fieldset className="price-filter">
            <legend>Price</legend>
            <label htmlFor="max-price">Maximum price</label>
            <input
              id="max-price"
              type="range"
              name="maxPrice"
              min={bounds.min}
              max={bounds.max}
              step={Math.max(1, Math.round((bounds.max - bounds.min) / 50))}
              value={Math.min(Math.max(maxPrice, bounds.min), bounds.max)}
              aria-valuetext={formatMoney(maxPrice, currency)}
              onChange={(event) => setMaxPrice(Number(event.currentTarget.value))}
              onPointerUp={commitMaxPrice}
              onKeyUp={commitMaxPrice}
              onBlur={commitMaxPrice}
            />
            <output htmlFor="max-price">
              {formatMoney(bounds.min, currency)} — {formatMoney(Math.min(Math.max(maxPrice, bounds.min), bounds.max), currency)}
            </output>
          </fieldset>
        ) : null}
        {hasActiveFilters ? (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              if (searchTimer.current) clearTimeout(searchTimer.current);
              setQuery("");
              setMaxPrice(bounds?.max ?? 0);
              router.push(pathname, { scroll: false });
            }}
          >
            Clear all filters
          </button>
        ) : null}
      </div>
    </div>
  );
}
