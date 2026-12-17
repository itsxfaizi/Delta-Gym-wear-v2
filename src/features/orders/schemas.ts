import { z } from "zod";

import { ORDER_STATUSES } from "./types";

/** Permissive PK shape: 03xxxxxxxxx, +923xxxxxxxxx, or 0092…, spaces/dashes allowed. */
const phoneSchema = z
  .string()
  .trim()
  .min(10, "Enter a valid Pakistani mobile number, for example 03001234567.")
  .max(24, "Mobile number is too long.")
  .transform((value) => value.replace(/[\s-]/g, ""))
  .refine((value) => /^(?:\+92|0092|92|0)3\d{9}$/.test(value), {
    message: "Enter a valid Pakistani mobile number, for example 03001234567.",
  });

export const addressSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name.").max(120, "Full name is too long."),
  phone: phoneSchema,
  line1: z.string().trim().min(4, "Enter your street address.").max(200, "Street address is too long."),
  line2: z.string().trim().max(200, "Apartment or suite is too long.").nullish().transform((value) => value || null),
  city: z.string().trim().min(2, "Enter your city.").max(80, "City name is too long."),
  province: z.string().trim().min(2, "Enter your province or region.").max(80, "Province name is too long."),
  postalCode: z
    .string()
    .trim()
    .regex(/^(?:\d{5})?$/, "Postal code must be 5 digits.")
    .nullish()
    .transform((value) => value || null),
  country: z.string().trim().length(2).default("PK"),
});

export const checkoutLineSchema = z.object({
  // Not .uuid(): the development seed catalog uses slug ids, and the real guard is
  // the variant lookup in placeCodOrder, which throws UnknownVariantError.
  productVariantId: z.string().min(1).max(128),
  quantity: z.number().int().min(1).max(99),
});

export const checkoutInputSchema = z.object({
  contactEmail: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254, "Email address is too long."),
  contactPhone: phoneSchema,
  shippingAddress: addressSchema,
  notes: z.string().trim().max(1000, "Order notes must be under 1,000 characters.").nullish().transform((value) => value || null),
  lines: z.array(checkoutLineSchema).min(1, "Your cart is empty.").max(50),
});

export const orderStatusTransitionSchema = z.object({
  orderId: z.string().uuid(),
  nextStatus: z.enum(ORDER_STATUSES),
});

export type AddressInput = z.infer<typeof addressSchema>;
export type CheckoutLineInput = z.infer<typeof checkoutLineSchema>;
export type CheckoutInput = z.infer<typeof checkoutInputSchema>;
export type OrderStatusTransitionInput = z.infer<typeof orderStatusTransitionSchema>;
