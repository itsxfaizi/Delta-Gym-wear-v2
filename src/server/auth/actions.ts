"use server";

import { redirect } from "next/navigation";

import {
  forgotPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
  type ActionResult,
} from "@/features/account/schemas";
import { ensureCustomerId } from "@/server/account/customers";
import { getServerEnv } from "@/server/env";

import { createSupabaseServerClient } from "./supabase";

const AUTH_UNAVAILABLE = "Authentication is temporarily unavailable. Please try again shortly.";

/** Auth failures are returned as data; an uncaught throw would leak a stack to the client. */
function failure(message: string): ActionResult {
  return { ok: false, message };
}

export async function signUp(rawInput: unknown): Promise<ActionResult> {
  const parsed = signUpSchema.safeParse(rawInput);
  if (!parsed.success) return failure("Check the highlighted fields and try again.");

  const { email, password, fullName } = parsed.data;
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  let appUrl: string;
  try {
    appUrl = getServerEnv().APP_URL;
    supabase = await createSupabaseServerClient();
  } catch (error) {
    console.error("signUp unavailable", error);
    return failure(AUTH_UNAVAILABLE);
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: fullName },
      emailRedirectTo: `${appUrl}/auth/callback`,
    },
  });

  if (error) {
    // Generic on purpose: the raw Supabase message ("User already registered") turns
    // signup into an account-enumeration oracle. signIn and reset are already generic.
    console.error("signUp failed", error);
    return failure("We could not create that account. Check your details and try again.");
  }

  // Only link a customer row once a verified session exists. When email confirmation
  // is required, /auth/callback creates/links the row after the link is verified —
  // preventing unverified signups or duplicate email probes from touching customers.
  if (data.session && data.user) {
    try {
      await ensureCustomerId(data.user.id, { email: data.user.email ?? email, fullName });
    } catch {
      // The identity exists; a failed profile write must not block sign-up.
    }
  }

  return { ok: true };
}

export async function signIn(rawInput: unknown): Promise<ActionResult> {
  const parsed = signInSchema.safeParse(rawInput);
  if (!parsed.success) return failure("Check the highlighted fields and try again.");

  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch (error) {
    console.error("signIn unavailable", error);
    return failure(AUTH_UNAVAILABLE);
  }

  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  // Deliberately generic: never reveal whether the email exists.
  if (error) return failure("That email and password combination is not recognised.");

  return { ok: true };
}

export async function signOut(): Promise<void> {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch (error) {
    console.error("signOut unavailable", error);
  }
  redirect("/login");
}

export async function requestPasswordReset(rawInput: unknown): Promise<ActionResult> {
  const parsed = forgotPasswordSchema.safeParse(rawInput);
  if (!parsed.success) return failure("Enter a valid email address.");

  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  let appUrl: string;
  try {
    appUrl = getServerEnv().APP_URL;
    supabase = await createSupabaseServerClient();
  } catch (error) {
    console.error("requestPasswordReset unavailable", error);
    return failure(AUTH_UNAVAILABLE);
  }

  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${appUrl}/auth/callback?next=/reset-password`,
  });

  // Always reports success so the endpoint cannot be used to enumerate accounts.
  return { ok: true };
}

/**
 * Completes a reset: the recovery link is exchanged for a session by
 * /auth/callback, so by the time this runs Supabase has an authenticated user.
 */
export async function updatePassword(rawInput: unknown): Promise<ActionResult> {
  const parsed = resetPasswordSchema.safeParse(rawInput);
  if (!parsed.success) return failure("Check the password fields and try again.");

  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch (error) {
    console.error("updatePassword unavailable", error);
    return failure(AUTH_UNAVAILABLE);
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });

  if (error) {
    console.error("updatePassword failed", error);
    return failure("That reset link has expired. Request a new one.");
  }

  return { ok: true };
}
