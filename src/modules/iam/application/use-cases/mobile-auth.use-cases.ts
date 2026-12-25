import type { ZodError } from "zod";
import type { IUserRepository } from "@/modules/iam/domain/repositories/user.repository";
import type {
  IMobileAuthService,
  MobileSession,
} from "@/modules/iam/application/ports/mobile-auth-service.port";
import type { IDeviceTokenRevoker } from "@/modules/iam/application/ports/device-token-revoker.port";
import {
  mobileLoginSchema,
  mobileLogoutSchema,
  mobileRefreshSchema,
} from "@/modules/iam/application/dto/mobile-auth.dto";
import type { User } from "@/modules/iam/domain/entities/user";
import {
  InvalidCredentialsError,
  InvalidTokenError,
  UserInactiveError,
  UserNotFoundError,
} from "@/modules/iam/domain/errors";
import {
  AuthorizationError,
  ValidationError,
  type DomainError,
} from "@/shared/kernel/errors";
import { err, isErr, ok, type Result } from "@/shared/kernel/result";

const MOBILE_ALLOWED_PERMISSIONS = [
  "order.manage",
  "stock.manage",
  "report.view",
] as const;

export type UserRepositoryFactory = (accessToken: string) => IUserRepository;

export interface MobileAuthUser {
  id: string;
  email: string;
  full_name: string;
  role: { id: string; name: string };
  permissions: string[];
}

export interface MobileAuthResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  expires_at: number;
  user: MobileAuthUser;
}

function toValidationError(error: ZodError): ValidationError {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_form";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return new ValidationError("Input tidak valid", fieldErrors);
}

function toAuthResponse(
  session: MobileSession,
  user: User
): MobileAuthResponse {
  return {
    access_token: session.accessToken,
    refresh_token: session.refreshToken,
    token_type: session.tokenType,
    expires_in: session.expiresIn,
    expires_at: session.expiresAt,
    user: {
      id: user.id,
      email: user.email,
      full_name: user.fullName,
      role: { id: user.roleId, name: user.roleName },
      permissions: user.permissions,
    },
  };
}

function hasMobileAccess(user: User): boolean {
  return MOBILE_ALLOWED_PERMISSIONS.some((code) => user.hasPermission(code));
}

async function revokeQuietly(
  auth: IMobileAuthService,
  accessToken: string
): Promise<void> {
  await auth.revokeSession(accessToken, "local");
}

function validateUserForMobile(
  user: User | null,
  userId: string
): Result<User, DomainError> {
  if (user === null) {
    return err(new UserNotFoundError(userId));
  }
  if (!user.isActive) {
    return err(new UserInactiveError());
  }
  if (!hasMobileAccess(user)) {
    return err(
      new AuthorizationError("Akun ini tidak memiliki akses ke aplikasi mobile")
    );
  }
  return ok(user);
}

export class MobileLoginUseCase {
  constructor(
    private readonly auth: IMobileAuthService,
    private readonly users: UserRepositoryFactory
  ) {}

  public async execute(
    rawInput: unknown
  ): Promise<Result<MobileAuthResponse, DomainError>> {
    const parsed = mobileLoginSchema.safeParse(rawInput);
    if (!parsed.success) {
      return err(toValidationError(parsed.error));
    }

    const signInResult = await this.auth.signIn(
      parsed.data.email,
      parsed.data.password
    );
    if (isErr(signInResult)) {
      return err(new InvalidCredentialsError());
    }

    const session = signInResult.data;
    const userRepository = this.users(session.accessToken);
    const userResult = await userRepository.findById(session.userId);
    if (isErr(userResult)) {
      await revokeQuietly(this.auth, session.accessToken);
      return err(userResult.error);
    }

    const validated = validateUserForMobile(userResult.data, session.userId);
    if (isErr(validated)) {
      await revokeQuietly(this.auth, session.accessToken);
      return err(validated.error);
    }

    return ok(toAuthResponse(session, validated.data));
  }
}

export class RefreshMobileSessionUseCase {
  constructor(
    private readonly auth: IMobileAuthService,
    private readonly users: UserRepositoryFactory
  ) {}

  public async execute(
    rawInput: unknown
  ): Promise<Result<MobileAuthResponse, DomainError>> {
    const parsed = mobileRefreshSchema.safeParse(rawInput);
    if (!parsed.success) {
      return err(toValidationError(parsed.error));
    }

    const refreshResult = await this.auth.refreshSession(
      parsed.data.refresh_token
    );
    if (isErr(refreshResult)) {
      return err(new InvalidTokenError());
    }

    const session = refreshResult.data;
    const userRepository = this.users(session.accessToken);
    const userResult = await userRepository.findById(session.userId);
    if (isErr(userResult)) {
      await revokeQuietly(this.auth, session.accessToken);
      return err(userResult.error);
    }

    const validated = validateUserForMobile(userResult.data, session.userId);
    if (isErr(validated)) {
      await revokeQuietly(this.auth, session.accessToken);
      return err(validated.error);
    }

    return ok(toAuthResponse(session, validated.data));
  }
}

export class MobileLogoutUseCase {
  constructor(
    private readonly auth: IMobileAuthService,
    private readonly deviceTokens?: IDeviceTokenRevoker
  ) {}

  public async execute(
    rawInput: unknown,
    accessToken: string
  ): Promise<Result<{ ok: true }, DomainError>> {
    const parsed = mobileLogoutSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return err(toValidationError(parsed.error));
    }

    const identityResult = await this.auth.getUserFromToken(accessToken);
    if (isErr(identityResult)) {
      return err(new InvalidTokenError());
    }

    if (this.deviceTokens) {
      try {
        if (parsed.data.fcm_token) {
          await this.deviceTokens.deactivateForUser(
            identityResult.data.userId,
            parsed.data.fcm_token
          );
        } else {
          await this.deviceTokens.deactivateAllForUser(
            identityResult.data.userId
          );
        }
      } catch {
        // Best-effort: kegagalan menonaktifkan token tidak membatalkan revoke sesi.
      }
    }

    const revokeResult = await this.auth.revokeSession(accessToken, "local");
    if (isErr(revokeResult)) {
      return err(revokeResult.error);
    }

    return ok({ ok: true });
  }
}
