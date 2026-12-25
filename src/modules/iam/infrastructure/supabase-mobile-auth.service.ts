import type { Session, SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";
import { createSupabaseAnonClient } from "@/shared/infrastructure/supabase/bearer-client";
import type { SessionIdentity } from "@/modules/iam/application/ports/auth-service.port";
import type {
  IMobileAuthService,
  MobileLogoutScope,
  MobileSession,
} from "@/modules/iam/application/ports/mobile-auth-service.port";
import { err, ok, type Result } from "@/shared/kernel/result";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";

function toMobileSession(
  session: Session,
  fallbackEmail: string
): MobileSession {
  const expiresIn = session.expires_in ?? 0;
  const expiresAt =
    session.expires_at ?? Math.floor(Date.now() / 1000) + expiresIn;

  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    tokenType: session.token_type ?? "bearer",
    expiresIn,
    expiresAt,
    userId: session.user.id,
    email: session.user.email ?? fallbackEmail,
  };
}

/**
 * Layanan auth mobile berbasis Supabase Auth tanpa cookie/persist session.
 * Tidak mengubah perilaku login web (SupabaseAuthService).
 */
export class SupabaseMobileAuthService implements IMobileAuthService {
  private client: SupabaseClient<Database> | undefined;

  constructor(client?: SupabaseClient<Database>) {
    this.client = client;
  }

  private getClient(): SupabaseClient<Database> {
    if (!this.client) {
      this.client = createSupabaseAnonClient();
    }
    return this.client;
  }

  public async signIn(
    email: string,
    password: string
  ): Promise<Result<MobileSession, DomainError>> {
    const { data, error } = await this.getClient().auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data.session || !data.user) {
      return err(
        new InvariantViolationError(error?.message ?? "Login mobile gagal")
      );
    }

    return ok(toMobileSession(data.session, email));
  }

  public async refreshSession(
    refreshToken: string
  ): Promise<Result<MobileSession, DomainError>> {
    const { data, error } = await this.getClient().auth.refreshSession({
      refresh_token: refreshToken,
    });

    if (error || !data.session || !data.user) {
      return err(
        new InvariantViolationError(
          error?.message ?? "Sesi mobile tidak dapat diperbarui"
        )
      );
    }

    return ok(toMobileSession(data.session, ""));
  }

  public async getUserFromToken(
    accessToken: string
  ): Promise<Result<SessionIdentity, DomainError>> {
    if (!accessToken.trim()) {
      return err(new InvariantViolationError("Token akses kosong"));
    }

    const { data, error } = await this.getClient().auth.getUser(accessToken);
    if (error || !data.user) {
      return err(
        new InvariantViolationError(error?.message ?? "Token tidak valid")
      );
    }

    return ok({ userId: data.user.id, email: data.user.email ?? "" });
  }

  public async revokeSession(
    accessToken: string,
    scope: MobileLogoutScope = "local"
  ): Promise<Result<void, DomainError>> {
    if (!accessToken.trim()) {
      return err(new InvariantViolationError("Token akses kosong"));
    }

    // GoTrue /logout dengan JWT pengguna; anon key + header Authorization user.
    const { error } = await this.getClient().auth.admin.signOut(
      accessToken,
      scope
    );
    if (error) {
      const status = (error as { status?: number }).status;
      // 401/403/404 = token sudah tidak aktif, anggap sesi sudah tercabut.
      if (status === 401 || status === 403 || status === 404) {
        return ok(undefined);
      }
      return err(new InvariantViolationError(error.message));
    }

    return ok(undefined);
  }
}
