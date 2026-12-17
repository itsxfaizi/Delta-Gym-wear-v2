import "server-only";

import { and, eq, isNull, or, sql } from "drizzle-orm";

import { createDatabase } from "@/server/db";
import { customers } from "@/server/db/schema";
import { getCatalogTenantId } from "@/server/env";

export type CustomerDetails = {
  email: string;
  fullName?: string | null;
  phone?: string | null;
};

/**
 * Resolves a customer using the email from a verified Supabase session.
 * An unclaimed customer row can be linked once. An existing link never moves
 * to a different auth identity, and guest orders retain their original ownership.
 */
export async function ensureCustomerId(authUserId: string, details: CustomerDetails): Promise<string | null> {
  if (!process.env.DATABASE_URL) return null;

  const db = createDatabase();
  const tenantId = getCatalogTenantId();
  const email = details.email.trim().toLowerCase();
  if (!email) return null;

  const [byAuthUser] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.authUserId, authUserId)))
    .limit(1);
  if (byAuthUser) return byAuthUser.id;

  const fullName = details.fullName?.trim() || null;
  const phone = details.phone?.trim() || null;

  const [created] = await db
    .insert(customers)
    .values({
      tenantId,
      authUserId,
      email,
      fullName,
      phone,
    })
    .onConflictDoUpdate({
      target: [customers.tenantId, customers.email],
      set: {
        authUserId,
        fullName: sql`coalesce(${customers.fullName}, ${fullName})`,
        phone: sql`coalesce(${customers.phone}, ${phone})`,
        updatedAt: new Date(),
      },
      setWhere: or(isNull(customers.authUserId), eq(customers.authUserId, authUserId)),
    })
    .returning({ id: customers.id });

  return created?.id ?? null;
}
