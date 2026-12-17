import "server-only";

import { cookies } from "next/headers";

/**
 * Guest receipt access uses the private random order ID. Public order numbers
 * are sequential, and the cookie value is supplied by the browser.
 */
const RECEIPT_COOKIE = "delta-orders";
const REMEMBERED_LIMIT = 10;
const REMEMBERED_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

function readRemembered(value: string | undefined): string[] {
  return (value ?? "").split(",").filter(Boolean);
}

export async function rememberPlacedOrder(orderId: string): Promise<void> {
  const store = await cookies();
  const remembered = readRemembered(store.get(RECEIPT_COOKIE)?.value)
    .filter((remembers) => remembers !== orderId);

  store.set(RECEIPT_COOKIE, [...remembered, orderId].slice(-REMEMBERED_LIMIT).join(","), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: REMEMBERED_MAX_AGE_SECONDS,
    secure: process.env.NODE_ENV === "production",
  });
}

export async function hasPlacedOrder(orderId: string): Promise<boolean> {
  const store = await cookies();
  return readRemembered(store.get(RECEIPT_COOKIE)?.value).includes(orderId);
}
