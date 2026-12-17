import { normalizeSearchText } from "./fuzzy";
import type { CatalogProduct } from "./types";

export const CATALOG_CATEGORIES = [
  { value: "t-shirts", label: "T-shirts", names: /\b(?:t shirts?|tshirts?|tees?)\b/ },
  { value: "trousers", label: "Trousers", names: /\btrousers?\b/ },
  { value: "pants", label: "Pants", names: /\bpants?\b/ },
  { value: "tops", label: "Tops", names: /\b(?:tops?|tanks?|stringers?)\b/ },
] as const;

export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number]["value"];

/** Published rows without a category can match a garment word in their stable handle. */
export function matchesCatalogCategory(product: CatalogProduct, category?: CatalogCategory): boolean {
  if (!category) return true;
  if (product.category) return product.category === category;
  const preset = CATALOG_CATEGORIES.find(({ value }) => value === category);
  return preset?.names.test(normalizeSearchText(product.handle)) ?? false;
}
