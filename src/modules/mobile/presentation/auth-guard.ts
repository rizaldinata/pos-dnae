import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppContainer } from "@/di/container";
import { createMobileContainer } from "@/di/container";
import type { User } from "@/modules/iam/domain/entities/user";
import { InvalidTokenError } from "@/modules/iam/domain/errors";
import type { Database } from "@/shared/infrastructure/supabase/types";
import { isErr } from "@/shared/kernel/result";
import { AuthorizationError } from "@/shared/kernel/errors";
import { errorResponse, jsonError } from "@/modules/mobile/presentation/http";

export type MobileAuthSuccess = {
  ok: true;
  user: User;
  accessToken: string;
  supabase: SupabaseClient<Database>;
  container: AppContainer;
};

export type MobileAuthResult =
  MobileAuthSuccess | { ok: false; response: Response };

/**
 * Mengembalikan response 403 bila user tidak memiliki permission yang diminta,
 * atau null bila diizinkan.
 */
export function mobilePermissionErrorResponse(
  user: User,
  permission: string
): Response | null {
  if (user.hasPermission(permission)) {
    return null;
  }
  return errorResponse(
    new AuthorizationError("Anda tidak memiliki akses untuk aksi ini")
  );
}

export async function authenticateMobileRequest(
  request: Request
): Promise<MobileAuthResult> {
  const header = request.headers.get("authorization");
  if (!header) {
    return {
      ok: false,
      response: jsonError(
        "Header Authorization wajib berisi Bearer token",
        401,
        "INVALID_TOKEN"
      ),
    };
  }

  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const accessToken = match?.[1]?.trim();
  if (!accessToken) {
    return {
      ok: false,
      response: jsonError(
        "Format token tidak valid. Gunakan: Bearer <token>",
        401,
        "INVALID_TOKEN"
      ),
    };
  }

  try {
    const { supabase, container } = createMobileContainer(accessToken);
    const currentUser = await container.iam.getCurrentUser.execute();

    if (isErr(currentUser)) {
      return { ok: false, response: errorResponse(currentUser.error) };
    }
    if (currentUser.data === null) {
      return {
        ok: false,
        response: errorResponse(new InvalidTokenError()),
      };
    }

    return {
      ok: true,
      user: currentUser.data,
      accessToken,
      supabase,
      container,
    };
  } catch {
    return {
      ok: false,
      response: jsonError(
        "Terjadi kesalahan pada server",
        500,
        "INTERNAL_ERROR"
      ),
    };
  }
}
