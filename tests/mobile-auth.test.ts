import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  MobileLoginUseCase,
  MobileLogoutUseCase,
  RefreshMobileSessionUseCase,
  type UserRepositoryFactory,
} from "@/modules/iam/application/use-cases/mobile-auth.use-cases";
import type {
  IMobileAuthService,
  MobileSession,
} from "@/modules/iam/application/ports/mobile-auth-service.port";
import type { IDeviceTokenRevoker } from "@/modules/iam/application/ports/device-token-revoker.port";
import type { IUserRepository } from "@/modules/iam/domain/repositories/user.repository";
import { User } from "@/modules/iam/domain/entities/user";
import {
  InvalidCredentialsError,
  InvalidTokenError,
  UserInactiveError,
} from "@/modules/iam/domain/errors";
import {
  AuthorizationError,
  ConflictError,
  InvariantViolationError,
  NotFoundError,
  ValidationError,
  type DomainError,
} from "@/shared/kernel/errors";
import { err, ok, type Result } from "@/shared/kernel/result";
import {
  errorResponse,
  mapDomainError,
} from "@/modules/mobile/presentation/http";
import { authenticateMobileRequest } from "@/modules/mobile/presentation/auth-guard";

const baseSession: MobileSession = {
  accessToken: "access-1",
  refreshToken: "refresh-1",
  tokenType: "bearer",
  expiresIn: 3600,
  expiresAt: 1799999999,
  userId: "user-1",
  email: "owner@pos.local",
};

function makeUser(overrides?: {
  isActive?: boolean;
  permissions?: string[];
}): User {
  return User.create(
    {
      email: "owner@pos.local",
      fullName: "Owner",
      roleId: "role-1",
      roleName: "Owner",
      permissions: overrides?.permissions ?? [
        "order.manage",
        "stock.manage",
        "report.view",
      ],
      isActive: overrides?.isActive ?? true,
    },
    "user-1"
  );
}

function makeRepositoryFactory(result: Result<User | null, DomainError>): {
  factory: UserRepositoryFactory;
  tokens: string[];
} {
  const tokens: string[] = [];
  const repository: IUserRepository = {
    findById: async () => result,
    findByEmail: async () => ok(null),
    findAll: async () => ok([]),
    create: async () => err(new InvariantViolationError("not used")),
    update: async () => err(new InvariantViolationError("not used")),
    setPinHash: async () => ok(undefined),
    recordPinFailure: async () => ok({ attempts: 0, lockedUntil: null }),
    resetPinAttempts: async () => ok(undefined),
    getPinStatus: async () =>
      ok({ pinSet: false, attempts: 0, lockedUntil: null, isActive: true }),
  };

  return {
    tokens,
    factory: (accessToken) => {
      tokens.push(accessToken);
      return repository;
    },
  };
}

function makeAuthService(overrides?: Partial<IMobileAuthService>) {
  const calls = {
    signIn: [] as [string, string][],
    refreshSession: [] as string[],
    getUserFromToken: [] as string[],
    revokeSession: [] as [string, string | undefined][],
  };

  const auth: IMobileAuthService = {
    signIn: async (email, password) => {
      calls.signIn.push([email, password]);
      return ok(baseSession);
    },
    refreshSession: async (refreshToken) => {
      calls.refreshSession.push(refreshToken);
      return ok({
        ...baseSession,
        accessToken: "access-2",
        refreshToken: "refresh-2",
      });
    },
    getUserFromToken: async (accessToken) => {
      calls.getUserFromToken.push(accessToken);
      return ok({ userId: "user-1", email: "owner@pos.local" });
    },
    revokeSession: async (accessToken, scope) => {
      calls.revokeSession.push([accessToken, scope]);
      return ok(undefined);
    },
    ...overrides,
  };

  return { auth, calls };
}

function expectStatus(result: Result<unknown, DomainError>, status: number) {
  expect(result.success).toBe(false);
  if (!result.success) {
    expect(mapDomainError(result.error).status).toBe(status);
  }
}

describe("MobileLoginUseCase", () => {
  it("login sukses mengembalikan token, user, role, dan permissions", async () => {
    const { auth, calls } = makeAuthService();
    const { factory, tokens } = makeRepositoryFactory(ok(makeUser()));
    const useCase = new MobileLoginUseCase(auth, factory);

    const result = await useCase.execute({
      email: "owner@pos.local",
      password: "rahasia",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        access_token: "access-1",
        refresh_token: "refresh-1",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: 1799999999,
        user: {
          id: "user-1",
          email: "owner@pos.local",
          full_name: "Owner",
          role: { id: "role-1", name: "Owner" },
          permissions: ["order.manage", "stock.manage", "report.view"],
        },
      });
    }
    expect(calls.signIn).toEqual([["owner@pos.local", "rahasia"]]);
    expect(tokens).toEqual(["access-1"]);
  });

  it("login kredensial salah dipetakan ke 401", async () => {
    const { auth } = makeAuthService({
      signIn: async () => err(new InvariantViolationError("Invalid login")),
    });
    const { factory } = makeRepositoryFactory(ok(makeUser()));
    const useCase = new MobileLoginUseCase(auth, factory);

    const result = await useCase.execute({
      email: "owner@pos.local",
      password: "salah",
    });

    expectStatus(result, 401);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(InvalidCredentialsError);
    }
  });

  it("login akun nonaktif ditolak 403 dan sesi direvoke", async () => {
    const { auth, calls } = makeAuthService();
    const { factory } = makeRepositoryFactory(
      ok(makeUser({ isActive: false }))
    );
    const useCase = new MobileLoginUseCase(auth, factory);

    const result = await useCase.execute({
      email: "owner@pos.local",
      password: "rahasia",
    });

    expectStatus(result, 403);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(UserInactiveError);
    }
    expect(calls.revokeSession).toEqual([["access-1", "local"]]);
  });

  it("login user tanpa permission terkait ditolak 403 dan sesi direvoke", async () => {
    const { auth, calls } = makeAuthService();
    const { factory } = makeRepositoryFactory(
      ok(makeUser({ permissions: ["sale.create"] }))
    );
    const useCase = new MobileLoginUseCase(auth, factory);

    const result = await useCase.execute({
      email: "owner@pos.local",
      password: "rahasia",
    });

    expectStatus(result, 403);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(AuthorizationError);
    }
    expect(calls.revokeSession).toEqual([["access-1", "local"]]);
  });

  it("body login tidak valid menghasilkan validation error 400", async () => {
    const { auth, calls } = makeAuthService();
    const { factory } = makeRepositoryFactory(ok(makeUser()));
    const useCase = new MobileLoginUseCase(auth, factory);

    const result = await useCase.execute({
      email: "bukan-email",
      password: "",
    });

    expectStatus(result, 400);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(ValidationError);
    }
    expect(calls.signIn).toHaveLength(0);
  });
});

describe("RefreshMobileSessionUseCase", () => {
  it("refresh sukses mengembalikan token baru dan data user terbaru", async () => {
    const { auth, calls } = makeAuthService();
    const { factory, tokens } = makeRepositoryFactory(
      ok(makeUser({ permissions: ["report.view"] }))
    );
    const useCase = new RefreshMobileSessionUseCase(auth, factory);

    const result = await useCase.execute({ refresh_token: "refresh-1" });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.access_token).toBe("access-2");
      expect(result.data.refresh_token).toBe("refresh-2");
      expect(result.data.user.permissions).toEqual(["report.view"]);
    }
    expect(calls.refreshSession).toEqual(["refresh-1"]);
    expect(tokens).toEqual(["access-2"]);
  });

  it("refresh token invalid menghasilkan error 401", async () => {
    const { auth } = makeAuthService({
      refreshSession: async () =>
        err(new InvariantViolationError("Invalid Refresh Token")),
    });
    const { factory } = makeRepositoryFactory(ok(makeUser()));
    const useCase = new RefreshMobileSessionUseCase(auth, factory);

    const result = await useCase.execute({ refresh_token: "invalid" });

    expectStatus(result, 401);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(InvalidTokenError);
    }
  });

  it("refresh user nonaktif ditolak 403 dan sesi baru direvoke", async () => {
    const { auth, calls } = makeAuthService();
    const { factory } = makeRepositoryFactory(
      ok(makeUser({ isActive: false }))
    );
    const useCase = new RefreshMobileSessionUseCase(auth, factory);

    const result = await useCase.execute({ refresh_token: "refresh-1" });

    expectStatus(result, 403);
    expect(calls.revokeSession).toEqual([["access-2", "local"]]);
  });

  it("body refresh tidak valid menghasilkan validation error 400", async () => {
    const { auth } = makeAuthService();
    const { factory } = makeRepositoryFactory(ok(makeUser()));
    const useCase = new RefreshMobileSessionUseCase(auth, factory);

    const result = await useCase.execute({ refresh_token: "" });

    expectStatus(result, 400);
  });
});

describe("MobileLogoutUseCase", () => {
  it("logout memanggil revoke session dan menonaktifkan device token", async () => {
    const { auth, calls } = makeAuthService();
    const deactivate = vi.fn(async () => ok(undefined));
    const deactivateAll = vi.fn(async () => ok(undefined));
    const deviceTokens: IDeviceTokenRevoker = {
      deactivateForUser: deactivate,
      deactivateAllForUser: deactivateAll,
    };
    const useCase = new MobileLogoutUseCase(auth, deviceTokens);

    const result = await useCase.execute({ fcm_token: "fcm-abc" }, "access-1");

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ ok: true });
    }
    expect(calls.getUserFromToken).toEqual(["access-1"]);
    expect(deactivate).toHaveBeenCalledWith("user-1", "fcm-abc");
    expect(deactivateAll).not.toHaveBeenCalled();
    expect(calls.revokeSession).toEqual([["access-1", "local"]]);
  });

  it("logout tanpa fcm_token menonaktifkan semua token user", async () => {
    const { auth, calls } = makeAuthService();
    const deactivate = vi.fn(async () => ok(undefined));
    const deactivateAll = vi.fn(async () => ok(undefined));
    const deviceTokens: IDeviceTokenRevoker = {
      deactivateForUser: deactivate,
      deactivateAllForUser: deactivateAll,
    };
    const useCase = new MobileLogoutUseCase(auth, deviceTokens);

    const result = await useCase.execute({}, "access-1");

    expect(result.success).toBe(true);
    expect(deactivate).not.toHaveBeenCalled();
    expect(deactivateAll).toHaveBeenCalledWith("user-1");
    expect(calls.revokeSession).toEqual([["access-1", "local"]]);
  });

  it("logout tetap revoke sesi bila penonaktifan token gagal", async () => {
    const { auth, calls } = makeAuthService();
    const deviceTokens: IDeviceTokenRevoker = {
      deactivateForUser: async () =>
        err(new InvariantViolationError("db error")),
      deactivateAllForUser: async () =>
        err(new InvariantViolationError("db error")),
    };
    const useCase = new MobileLogoutUseCase(auth, deviceTokens);

    const result = await useCase.execute({}, "access-1");

    expect(result.success).toBe(true);
    expect(calls.revokeSession).toEqual([["access-1", "local"]]);
  });

  it("logout dengan token invalid menghasilkan 401 tanpa revoke", async () => {
    const { auth, calls } = makeAuthService({
      getUserFromToken: async () =>
        err(new InvariantViolationError("invalid token")),
    });
    const useCase = new MobileLogoutUseCase(auth);

    const result = await useCase.execute({}, "token-rusak");

    expectStatus(result, 401);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(InvalidTokenError);
    }
    expect(calls.getUserFromToken).toEqual([]);
    expect(calls.revokeSession).toEqual([]);
  });

  it("logout body tidak valid menghasilkan validation error 400", async () => {
    const { auth } = makeAuthService();
    const useCase = new MobileLogoutUseCase(auth);

    const result = await useCase.execute({ fcm_token: 123 }, "access-1");

    expectStatus(result, 400);
  });
});

describe("Mobile auth guard & error helper", () => {
  it("menolak request tanpa header Authorization dengan 401", async () => {
    const request = new Request("http://localhost/api/mobile/auth/logout", {
      method: "POST",
    });
    const result = await authenticateMobileRequest(request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
      const body = (await result.response.json()) as {
        message: string;
        code?: string;
      };
      expect(body.message).toBeTruthy();
      expect(body.code).toBe("INVALID_TOKEN");
    }
  });

  it("menolak format token non-Bearer atau token kosong dengan 401", async () => {
    for (const header of ["Basic abc", "Bearer ", "Bearer"]) {
      const request = new Request("http://localhost/api/mobile/auth/logout", {
        method: "POST",
        headers: { Authorization: header },
      });
      const result = await authenticateMobileRequest(request);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.response.status).toBe(401);
      }
    }
  });

  it("memetakan error domain ke status HTTP yang aman", async () => {
    expect(mapDomainError(new ValidationError("x")).status).toBe(400);
    expect(mapDomainError(new InvalidCredentialsError()).status).toBe(401);
    expect(mapDomainError(new InvalidTokenError()).status).toBe(401);
    expect(mapDomainError(new AuthorizationError()).status).toBe(403);
    expect(mapDomainError(new UserInactiveError()).status).toBe(403);
    expect(mapDomainError(new NotFoundError("Produk")).status).toBe(404);
    expect(mapDomainError(new ConflictError("duplikat")).status).toBe(409);

    const internal = mapDomainError(
      new InvariantViolationError("password db bocor")
    );
    expect(internal.status).toBe(500);
    expect(internal.message).not.toContain("bocor");

    const response = errorResponse(new ConflictError("duplikat"));
    expect(response.status).toBe(409);
    const body = (await response.json()) as { message: string; code?: string };
    expect(body).toEqual({ message: "duplikat", code: "CONFLICT" });
  });
});
