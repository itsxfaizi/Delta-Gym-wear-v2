import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { JsonLd } from "@/components/seo/json-ld";
import { getPublishedProduct } from "@/features/catalog/queries";
import { ProductDetailView } from "@/components/storefront/product-detail-view";
import { productJsonLd } from "@/lib/structured-data";

type ProductRouteProps = { params: Promise<{ handle: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: ProductRouteProps): Promise<Metadata> {
  const product = await getPublishedProduct((await params).handle);
  if (!product) return { title: "Product not found", robots: { index: false, follow: false } };
  const image = product.images[0]?.src;
  return {
    title: product.title,
    description: product.description ?? undefined,
    alternates: { canonical: `/products/${product.handle}` },
    openGraph: {
      title: product.title,
      description: product.description ?? undefined,
      images: image ? [image] : undefined,
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: product.title,
      description: product.description ?? undefined,
      images: image ? [image] : undefined,
    },
  };
}

export default async function ProductPage({ params }: ProductRouteProps) {
  const product = await getPublishedProduct((await params).handle);
  if (!product) notFound();
  const baseJsonLd = productJsonLd(product);
  const structuredData = product.source === "database"
    ? baseJsonLd
    : Object.fromEntries(Object.entries(baseJsonLd).filter(([key]) => key !== "offers"));
  return (
    <>
      <ProductDetailView product={product} />
      <JsonLd data={structuredData} />
    </>
  );
}
