import { NextResponse } from "next/server";

import { cartLinesRequestSchema } from "@/features/cart/schemas";
import { restoreCartLines } from "@/features/catalog/cart";
import { listPublishedProducts } from "@/features/catalog/queries";

/**
 * Resolves untrusted localStorage cart lines against the current published
 * catalog so StoreLayout does not have to fetch and serialize the entire
 * catalog on every storefront route (especially `/` when the cart is empty).
 */
export async function POST(request: Request) {
  const parsed = cartLinesRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ lines: [] }, { status: 400 });
  if (parsed.data.lines.length === 0) return NextResponse.json({ lines: [] });

  try {
    const catalog = await listPublishedProducts();
    const resolved = restoreCartLines(parsed.data.lines, catalog);
    return NextResponse.json({ lines: resolved });
  } catch (error) {
    console.error("POST /api/cart/resolve failed", error);
    return NextResponse.json({ lines: [] }, { status: 503 });
  }
}
