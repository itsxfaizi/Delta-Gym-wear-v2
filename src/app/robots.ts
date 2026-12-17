import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/structured-data";

export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/admin",
        "/account",
        "/cart",
        "/checkout",
        "/orders",
        "/track-order",
        "/login",
        "/signup",
        "/forgot-password",
        "/reset-password",
        "/api",
      ],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}
