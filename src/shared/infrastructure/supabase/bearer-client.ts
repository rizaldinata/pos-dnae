import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";

function getSupabaseEnv() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      "Missing Supabase environment variables: NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be defined"
    );
  }

  return { supabaseUrl, supabaseAnonKey };
}

function createStatelessClient(accessToken?: string): SupabaseClient<Database> {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseEnv();

  return createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: accessToken
      ? { headers: { Authorization: `Bearer ${accessToken}` } }
      : undefined,
  });
}

/**
 * Supabase client stateless untuk request mobile dengan Bearer token.
 * Tidak membaca/menulis cookie sesi web.
 */
export function createSupabaseBearerClient(
  accessToken: string
): SupabaseClient<Database> {
  const token = accessToken.trim();
  if (!token) {
    throw new Error("Access token is required to create a bearer client");
  }
  return createStatelessClient(token);
}

/**
 * Supabase anon client stateless (tanpa cookie/session) untuk alur auth mobile
 * sebelum token tersedia (login/refresh).
 */
export function createSupabaseAnonClient(): SupabaseClient<Database> {
  return createStatelessClient();
}
