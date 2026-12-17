"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { CATALOG_CATEGORIES, type CatalogCategory } from "@/features/catalog/categories";

export function CatalogCategoryNav({ title, active }: { title: string; active?: CatalogCategory }) {
  const pathname = usePathname();
  const search = useSearchParams();

  function href(category?: CatalogCategory) {
    const params = new URLSearchParams(search.toString());
    if (category) params.set("category", category);
    else params.delete("category");
    return params.size ? `${pathname}?${params}` : pathname;
  }

  return (
    <nav className="catalog-category-nav" aria-label="Product categories">
      <h1><Link href={href()} aria-current={!active || undefined} scroll={false} prefetch={false}>{title}</Link></h1>
      {CATALOG_CATEGORIES.map(({ value, label }) => (
        <Link key={value} href={href(value)} aria-current={active === value || undefined} scroll={false} prefetch={false}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
