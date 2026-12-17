import type { Metadata } from "next";

import { JsonLd } from "@/components/seo/json-ld";
import { HomeView } from "@/components/storefront/home-view";
import { organizationJsonLd } from "@/lib/structured-data";

export const metadata: Metadata = {
  title: { absolute: "Delta Gym Wear" },
  description: "Performance gymwear engineered for discipline. Built in Pakistan for those who train with intent.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Delta Gym Wear",
    description: "Performance gymwear engineered for discipline. Built in Pakistan for those who train with intent.",
    images: [{ url: "/design-reference/assets/product-large-normal.png", width: 638, height: 720 }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Delta Gym Wear",
    description: "Performance gymwear engineered for discipline. Built in Pakistan for those who train with intent.",
    images: ["/design-reference/assets/product-large-normal.png"],
  },
};

/** The landing route renders no catalog data, so nothing blocks the hero or couples `/` to DB outages. */
export default function HomePage() {
  return (
    <>
      <HomeView />
      <JsonLd data={organizationJsonLd()} />
    </>
  );
}
