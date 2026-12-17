import { NextResponse, type NextRequest } from "next/server";

import { safeNextPath } from "@/features/account/schemas";
import { ensureCustomerId } from "@/server/account/customers";
import { createSupabaseServerClient } from "@/server/auth/supabase";

/**
 * Consumes the one-time code from a Supabase confirmation or recovery email and
 * exchanges it for a session cookie. Without this route those emails land on a
 * page that ignores the code, so signup confirmation and password reset dead-end.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const code = request.nextUrl.searchParams.get("code");
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=link", request.url));
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      console.error("auth callback: code exchange failed", error);
      return NextResponse.redirect(new URL("/login?error=link", request.url));
    }

    if (data.user) {
      await ensureCustomerId(data.user.id, {
        email: data.user.email ?? "",
        fullName: (data.user.user_metadata?.full_name as string | undefined) ?? null,
      }).catch((err) => {
        console.error("auth callback: customer link failed", err);
      });
    }
  } catch (error) {
    console.error("auth callback: supabase unavailable", error);
    return NextResponse.redirect(new URL("/login?error=link", request.url));
  }

  return NextResponse.redirect(new URL(next, request.url));
}
