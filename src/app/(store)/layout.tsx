import type { ReactNode } from "react";
import { StorefrontShell } from "@/components/storefront/storefront-shell";
import { FavoritesProvider } from "@/components/storefront/favorites";
import type { AccountState } from "@/components/account/account-menu";
import { getAuthenticatedUser } from "@/server/auth/session";

/** Resolved here so the header never has to ask Supabase from the client. */
async function loadAccountState(): Promise<AccountState> {
  try {
    const user = await getAuthenticatedUser();
    return user ? { signedIn: true, email: user.email ?? null } : { signedIn: false, email: null };
  } catch {
    // Supabase not configured in this environment: the storefront renders signed out.
    return { signedIn: false, email: null };
  }
}

/**
 * Structural boundary for public storefront routes.
 * Deliberately does NOT fetch the full catalog so `/` and non-catalog routes
 * incur zero catalog DB queries and never fail with 500 during a catalog DB outage.
 */
export default async function StoreLayout({ children }: Readonly<{ children: ReactNode }>) {
  const account = await loadAccountState();
  return (
    <div data-route-surface="store">
      <FavoritesProvider>
        <StorefrontShell account={account}>{children}</StorefrontShell>
      </FavoritesProvider>
    </div>
  );
}
