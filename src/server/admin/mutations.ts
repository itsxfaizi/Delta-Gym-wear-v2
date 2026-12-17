import "server-only";

import { and, eq, inArray, notInArray, sql } from "drizzle-orm";

import { CREATABLE_STATUSES, PRODUCT_EDITOR_ROLES, PRODUCT_PUBLISHER_ROLES, productFormSchema, type ProductFormInput, type ProductStatus } from "@/features/admin/schemas";
import { ORDER_PRICING } from "@/features/orders/orders";
import type { AuthenticatedPrincipal } from "@/server/authorization";
import { createDatabase, type Database } from "@/server/db";
import { auditEvents, mediaReferences, productRevisions, productVariants, products } from "@/server/db/schema";
import { requireAdminPrincipal } from "./guard";

export class AdminDatabaseUnavailableError extends Error {
  public readonly code = "ADMIN_DATABASE_UNAVAILABLE" as const;

  constructor() {
    super("DATABASE_URL is not configured, so admin writes are disabled.");
    this.name = "AdminDatabaseUnavailableError";
  }
}

export class ProductNotFoundError extends Error {
  public readonly code = "PRODUCT_NOT_FOUND" as const;

  constructor(productId: string) {
    super(`Product ${productId} was not found.`);
    this.name = "ProductNotFoundError";
  }
}

function adminDatabase(): { db: Database } {
  if (!process.env.DATABASE_URL) throw new AdminDatabaseUnavailableError();
  return { db: createDatabase() };
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Every product mutation leaves a revision snapshot and an audit trail behind. */
async function recordMutation(
  tx: Tx,
  actor: AuthenticatedPrincipal,
  input: {
    productId: string;
    status: ProductStatus;
    action: string;
    snapshot: Record<string, unknown>;
    before: Record<string, unknown> | null;
  },
): Promise<void> {
  const [previous] = await tx
    .select({ revisionNumber: productRevisions.revisionNumber })
    .from(productRevisions)
    .where(
      and(eq(productRevisions.tenantId, actor.tenantId), eq(productRevisions.productId, input.productId)),
    )
    .orderBy(sql`${productRevisions.revisionNumber} desc`)
    .limit(1);

  const revisionNumber = (previous?.revisionNumber ?? 0) + 1;

  const [revision] = await tx
    .insert(productRevisions)
    .values({
      tenantId: actor.tenantId,
      productId: input.productId,
      revisionNumber,
      status: input.status,
      snapshot: input.snapshot,
      authorUserId: actor.userId,
    })
    .returning({ id: productRevisions.id });

  await tx
    .update(products)
    .set({ currentRevisionId: revision.id, version: revisionNumber, updatedAt: new Date() })
    .where(and(eq(products.tenantId, actor.tenantId), eq(products.id, input.productId)));

  await tx.insert(auditEvents).values({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: input.action,
    targetType: "product",
    targetId: input.productId,
    outcome: "success",
    before: input.before,
    after: input.snapshot,
  });
}

/**
 * Variants are never deleted — order and cart rows point at them — so a variant
 * dropped from the form is retired by making it unavailable instead.
 */
async function syncVariants(tx: Tx, tenantId: string, productId: string, parsed: ProductFormInput) {
  const keptIds: string[] = [];

  for (const variant of parsed.variants) {
    const values = {
      sku: variant.sku,
      size: variant.size,
      color: variant.color,
      priceAmount: variant.priceAmount,
      compareAtPriceAmount: variant.compareAtPriceAmount,
      currency: ORDER_PRICING.currency,
      isAvailable: variant.isAvailable,
      stockQuantity: variant.stockQuantity,
      stockPolicy: variant.stockPolicy,
      updatedAt: new Date(),
    };

    if (variant.id) {
      await tx
        .update(productVariants)
        .set(values)
        .where(
          and(
            eq(productVariants.tenantId, tenantId),
            eq(productVariants.productId, productId),
            eq(productVariants.id, variant.id),
          ),
        );
      keptIds.push(variant.id);
      continue;
    }

    const [inserted] = await tx
      .insert(productVariants)
      .values({ tenantId, productId, ...values })
      .returning({ id: productVariants.id });
    keptIds.push(inserted.id);
  }

  await tx
    .update(productVariants)
    .set({ isAvailable: false, updatedAt: new Date() })
    .where(
      and(
        eq(productVariants.tenantId, tenantId),
        eq(productVariants.productId, productId),
        keptIds.length ? notInArray(productVariants.id, keptIds) : undefined,
      ),
    );
}

export class MediaKeyConflictError extends Error {
  public readonly code = "MEDIA_KEY_CONFLICT" as const;

  constructor(objectKey: string) {
    super(`The image path "${objectKey}" is already attached to another product.`);
    this.name = "MediaKeyConflictError";
  }
}

/** Media has no dependents, so the form is the whole truth for it. */
async function syncMedia(tx: Tx, tenantId: string, productId: string, parsed: ProductFormInput) {
  const keys = parsed.media.map((item) => item.objectKey);

  if (keys.length > 0) {
    const ownedByOther = await tx
      .select({ objectKey: mediaReferences.objectKey, productId: mediaReferences.productId })
      .from(mediaReferences)
      .where(and(eq(mediaReferences.tenantId, tenantId), inArray(mediaReferences.objectKey, keys)));
    const stolen = ownedByOther.find((row) => row.productId !== productId);
    if (stolen) throw new MediaKeyConflictError(stolen.objectKey);
  }

  await tx
    .delete(mediaReferences)
    .where(
      and(
        eq(mediaReferences.tenantId, tenantId),
        eq(mediaReferences.productId, productId),
        keys.length ? notInArray(mediaReferences.objectKey, keys) : undefined,
      ),
    );

  for (const item of parsed.media) {
    await tx
      .insert(mediaReferences)
      .values({ tenantId, productId, objectKey: item.objectKey, altText: item.altText })
      .onConflictDoUpdate({
        target: [mediaReferences.tenantId, mediaReferences.objectKey],
        set: { altText: item.altText, updatedAt: new Date() },
      });
  }
}

const PUBLISHED_STATUSES: readonly ProductStatus[] = ["published", "archived"];

/** Publishing (or archiving) is a publisher-grade act; plain edits are not. */
async function authorizeForStatus(status: ProductStatus): Promise<AuthenticatedPrincipal> {
  return requireAdminPrincipal(
    PUBLISHED_STATUSES.includes(status) ? PRODUCT_PUBLISHER_ROLES : PRODUCT_EDITOR_ROLES,
  );
}

export class UnreachableProductStatusError extends Error {
  public readonly code = "UNREACHABLE_PRODUCT_STATUS" as const;

  constructor(status: ProductStatus) {
    super(`A new product cannot start as ${status}. Create it, then move it there.`);
    this.name = "UnreachableProductStatusError";
  }
}

export async function createProduct(input: unknown): Promise<string> {
  const parsed = productFormSchema.parse(input);
  if (!(CREATABLE_STATUSES as readonly ProductStatus[]).includes(parsed.status)) {
    throw new UnreachableProductStatusError(parsed.status);
  }
  const actor = await authorizeForStatus(parsed.status);
  const { db } = adminDatabase();

  return db.transaction(async (tx) => {
    // The products_status_transition trigger requires every product to be born
    // in draft; draft -> published is the only legal move out of it, so an
    // "archived" or "unpublished" creation is not expressible and is refused
    // above rather than attempted here.
    const [product] = await tx
      .insert(products)
      .values({
        tenantId: actor.tenantId,
        handle: parsed.handle,
        title: parsed.title,
        description: parsed.description,
        status: "draft",
      })
      .returning({ id: products.id });

    if (parsed.status !== "draft") {
      await tx
        .update(products)
        .set({ status: parsed.status, updatedAt: new Date() })
        .where(and(eq(products.tenantId, actor.tenantId), eq(products.id, product.id)));
    }

    await syncVariants(tx, actor.tenantId, product.id, parsed);
    await syncMedia(tx, actor.tenantId, product.id, parsed);
    await recordMutation(tx, actor, {
      productId: product.id,
      status: parsed.status,
      action: "product.created",
      snapshot: parsed,
      before: null,
    });

    return product.id;
  });
}

export async function updateProduct(input: unknown): Promise<string> {
  const parsed = productFormSchema.parse(input);
  if (!parsed.id) throw new ProductNotFoundError("(missing id)");
  const productId = parsed.id;
  // Require at least editor role up-front, then re-authorize against the persisted
  // current status inside the locked row read so a catalog_editor cannot edit or
  // unpublish a live published or archived product.
  const actor = await authorizeForStatus(parsed.status);
  const { db } = adminDatabase();

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(products)
      .where(and(eq(products.tenantId, actor.tenantId), eq(products.id, productId)))
      .limit(1)
      .for("update");
    if (!current) throw new ProductNotFoundError(productId);

    if (PUBLISHED_STATUSES.includes(current.status) || current.status !== parsed.status) {
      await requireAdminPrincipal(PRODUCT_PUBLISHER_ROLES);
    }

    await tx
      .update(products)
      .set({
        handle: parsed.handle,
        title: parsed.title,
        description: parsed.description,
        status: parsed.status,
        updatedAt: new Date(),
      })
      .where(and(eq(products.tenantId, actor.tenantId), eq(products.id, productId)));

    await syncVariants(tx, actor.tenantId, productId, parsed);
    await syncMedia(tx, actor.tenantId, productId, parsed);
    await recordMutation(tx, actor, {
      productId,
      status: parsed.status,
      action: "product.updated",
      snapshot: parsed,
      before: { title: current.title, handle: current.handle, status: current.status },
    });
  });

  return productId;
}

/** Publish / unpublish / archive without round-tripping the whole form. */
export async function setProductStatus(productId: string, status: ProductStatus): Promise<string> {
  const actor = await requireAdminPrincipal(PRODUCT_PUBLISHER_ROLES);
  const { db } = adminDatabase();

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(products)
      .where(and(eq(products.tenantId, actor.tenantId), eq(products.id, productId)))
      .limit(1)
      .for("update");
    if (!current) throw new ProductNotFoundError(productId);

    await tx
      .update(products)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(products.tenantId, actor.tenantId), eq(products.id, productId)));

    await recordMutation(tx, actor, {
      productId,
      status,
      action: `product.${status}`,
      snapshot: { id: productId, title: current.title, handle: current.handle, status },
      before: { status: current.status },
    });
  });

  return productId;
}
