"use server";

import { redirect } from "next/navigation";
import { z, ZodError } from "zod";

import { OutOfStockError } from "@/features/orders/inventory";
import { checkoutInputSchema, type CheckoutInput } from "@/features/orders/schemas";
import { ensureCustomerId } from "@/server/account/customers";
import { getAuthenticatedUser } from "@/server/auth/session";
import { CheckoutKeyConflictError, UnknownVariantError, placeCodOrder } from "@/server/orders/mutations";
import { OrdersDatabaseUnavailableError } from "@/server/orders/queries";
import { rememberPlacedOrder } from "@/server/orders/receipt-access";

export type CheckoutActionResult = { ok: false; message: string };

/**
 * Attaches the order to the signed-in customer; a guest checkout stays
 * anonymous. The customer record is created here if it does not exist yet —
 * this checkout is the first moment the shopper has one.
 */
async function resolveCustomerId(input: CheckoutInput): Promise<string | null> {
  const user = await getAuthenticatedUser();
  if (!user) return null;

  const customerId = await ensureCustomerId(user.id, {
    email: user.email ?? "",
    fullName: input.shippingAddress.fullName,
    phone: input.contactPhone,
  });
  if (!customerId) throw new Error("Could not link checkout to the authenticated customer");
  return customerId;
}

function toMessage(error: unknown): string {
  if (error instanceof OutOfStockError) {
    const items = error.shortfalls
      .map((item) => `${item.sku ?? item.productVariantId} (${item.available} left, you asked for ${item.requested})`)
      .join(", ");
    return `We no longer have enough stock for ${items}. Update the quantity in your cart and try again.`;
  }
  if (error instanceof CheckoutKeyConflictError) {
    return error.message;
  }
  if (error instanceof UnknownVariantError) {
    return "An item in your cart is no longer available. Remove it and try again.";
  }
  if (error instanceof OrdersDatabaseUnavailableError) {
    return "Checkout is temporarily unavailable. Please try again shortly.";
  }
  if (error instanceof ZodError) {
    return "Some of the details you entered are not valid. Please check the form and try again.";
  }
  console.error("checkout: placing the order failed", error);
  return "We could not place your order. Please try again.";
}

/**
 * Re-validates the checkout payload server-side (placeCodOrder parses it with the
 * same zod schema the form uses) and redirects to the order receipt on success.
 */
export async function placeOrderAction(rawInput: unknown, checkoutKey: unknown): Promise<CheckoutActionResult | void> {
  let orderNumber: string;

  try {
    const key = z.uuid().parse(checkoutKey);
    const input = checkoutInputSchema.parse(rawInput);
    const order = await placeCodOrder(input, { customerId: await resolveCustomerId(input), checkoutKey: key });
    orderNumber = order.orderNumber;
    if (!order.customerId) await rememberPlacedOrder(order.id);
  } catch (error) {
    return { ok: false, message: toMessage(error) };
  }

  redirect(`/orders/${orderNumber}`);
}
