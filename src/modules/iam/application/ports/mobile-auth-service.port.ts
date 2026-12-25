import type { Result } from "@/shared/kernel/result";
import type { DomainError } from "@/shared/kernel/errors";
import type { SessionIdentity } from "@/modules/iam/application/ports/auth-service.port";

export interface MobileSession {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  expiresAt: number;
  userId: string;
  email: string;
}

export type MobileLogoutScope = "local" | "global";

export interface IMobileAuthService {
  signIn(
    email: string,
    password: string
  ): Promise<Result<MobileSession, DomainError>>;
  refreshSession(
    refreshToken: string
  ): Promise<Result<MobileSession, DomainError>>;
  getUserFromToken(
    accessToken: string
  ): Promise<Result<SessionIdentity, DomainError>>;
  revokeSession(
    accessToken: string,
    scope?: MobileLogoutScope
  ): Promise<Result<void, DomainError>>;
}
