import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  DeactivateDeviceTokenUseCase,
  RegisterDeviceTokenUseCase,
} from "@/modules/notifications/application/use-cases/device-token.use-cases";
import type { IDeviceTokenRepository } from "@/modules/notifications/domain/repositories/device-token.repository";
import type {
  DeviceToken,
  RegisterDeviceInput,
} from "@/modules/notifications/domain/entities/device-token";
import { SupabaseDeviceTokenRepository } from "@/modules/notifications/infrastructure/supabase-device-token.repository";
import { MobileLogoutUseCase } from "@/modules/iam/application/use-cases/mobile-auth.use-cases";
import type { IMobileAuthService } from "@/modules/iam/application/ports/mobile-auth-service.port";
import { NotFoundError } from "@/shared/kernel/errors";
import { err, ok, type Result } from "@/shared/kernel/result";
import type { DomainError } from "@/shared/kernel/errors";
import { mapDomainError } from "@/modules/mobile/presentation/http";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";

function makeToken(overrides?: Partial<DeviceToken>): DeviceToken {
  return {
    id: "token-1",
    userId: "user-1",
    fcmToken: "fcm-token-123",
    platform: "android",
    deviceName: "HP Kasir",
    isActive: true,
    lastSeenAt: "2026-12-24T10:00:00.000Z",
    createdAt: "2026-12-24T09:00:00.000Z",
    updatedAt: "2026-12-24T10:00:00.000Z",
    ...overrides,
  };
}

function makeRepository(overrides?: Partial<IDeviceTokenRepository>) {
  const upsertForUser = vi.fn(
    async (_userId: string, input: RegisterDeviceInput) =>
      ok(
        makeToken({
          fcmToken: input.fcmToken,
          platform: input.platform,
          deviceName: input.deviceName ?? null,
        })
      )
  );
  const deactivateForUser = vi.fn(async () => ok(undefined));
  const deactivateAllForUser = vi.fn(async () => ok(undefined));
  const findActiveTokensByPermission = vi.fn(async () => ok([]));
  const deactivateTokens = vi.fn(async () => ok(undefined));
  const repository: IDeviceTokenRepository = {
    upsertForUser,
    deactivateForUser,
    deactivateAllForUser,
    findActiveTokensByPermission,
    deactivateTokens,
    ...overrides,
  };
  return {
    repository,
    upsertForUser,
    deactivateForUser,
    deactivateAllForUser,
    findActiveTokensByPermission,
    deactivateTokens,
  };
}

function expectStatus(result: Result<unknown, DomainError>, status: number) {
  expect(result.success).toBe(false);
  if (!result.success) {
    expect(mapDomainError(result.error).status).toBe(status);
  }
}

describe("RegisterDeviceTokenUseCase", () => {
  it("register valid memanggil upsert dengan userId dari sesi dan data tervalidasi", async () => {
    const { repository, upsertForUser } = makeRepository();
    const useCase = new RegisterDeviceTokenUseCase(repository);

    const result = await useCase.execute("user-1", {
      fcm_token: "fcm-token-123",
      platform: "android",
      device_name: "  HP Kasir  ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        id: "token-1",
        platform: "android",
        device_name: "HP Kasir",
        is_active: true,
        last_seen_at: "2026-12-24T10:00:00.000Z",
        updated_at: "2026-12-24T10:00:00.000Z",
      });
      expect(
        (result.data as unknown as Record<string, unknown>).fcm_token
      ).toBeUndefined();
    }
    expect(upsertForUser).toHaveBeenCalledWith("user-1", {
      fcmToken: "fcm-token-123",
      platform: "android",
      deviceName: "HP Kasir",
    });
  });

  it("mengabaikan user_id dari body dan memakai userId dari sesi", async () => {
    const { repository, upsertForUser } = makeRepository();
    const useCase = new RegisterDeviceTokenUseCase(repository);

    const result = await useCase.execute("user-sesi", {
      fcm_token: "fcm-token-123",
      platform: "ios",
      user_id: "user-lain",
    });

    expect(result.success).toBe(true);
    expect(upsertForUser).toHaveBeenCalledWith("user-sesi", {
      fcmToken: "fcm-token-123",
      platform: "ios",
      deviceName: undefined,
    });
  });

  it("register token yang sudah ada (upsert) berhasil", async () => {
    const existing = makeToken({ id: "token-existing" });
    const upsertForUser = vi.fn(async () => ok(existing));
    const { repository } = makeRepository({ upsertForUser });
    const useCase = new RegisterDeviceTokenUseCase(repository);

    const first = await useCase.execute("user-1", {
      fcm_token: "fcm-token-123",
      platform: "android",
    });
    const second = await useCase.execute("user-1", {
      fcm_token: "fcm-token-123",
      platform: "ios",
    });

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    if (second.success) {
      expect(second.data.id).toBe("token-existing");
      expect(second.data.platform).toBe("android");
    }
    expect(upsertForUser).toHaveBeenCalledTimes(2);
  });

  it("register dengan body invalid menghasilkan 400 dan tidak memanggil repository", async () => {
    const { repository, upsertForUser } = makeRepository();
    const useCase = new RegisterDeviceTokenUseCase(repository);

    const invalidInputs = [
      { fcm_token: "", platform: "android" },
      { fcm_token: "x".repeat(4097), platform: "android" },
      { fcm_token: "fcm-token-123", platform: "windows" },
    ];

    for (const input of invalidInputs) {
      const result = await useCase.execute("user-1", input);
      expectStatus(result, 400);
    }
    expect(upsertForUser).not.toHaveBeenCalled();
  });
});

describe("DeactivateDeviceTokenUseCase", () => {
  it("deactivate token milik user berhasil mengembalikan { ok: true }", async () => {
    const { repository, deactivateForUser } = makeRepository();
    const useCase = new DeactivateDeviceTokenUseCase(repository);

    const result = await useCase.execute("user-1", {
      fcm_token: "fcm-token-123",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ ok: true });
    }
    expect(deactivateForUser).toHaveBeenCalledWith("user-1", "fcm-token-123");
  });

  it("deactivate token tidak ditemukan menghasilkan 404", async () => {
    const { repository } = makeRepository({
      deactivateForUser: async () => err(new NotFoundError("Token perangkat")),
    });
    const useCase = new DeactivateDeviceTokenUseCase(repository);

    const result = await useCase.execute("user-1", {
      fcm_token: "fcm-token-tidak-ada",
    });

    expectStatus(result, 404);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(NotFoundError);
    }
  });

  it("deactivate dengan body invalid menghasilkan 400", async () => {
    const { repository, deactivateForUser } = makeRepository();
    const useCase = new DeactivateDeviceTokenUseCase(repository);

    const result = await useCase.execute("user-1", { fcm_token: "" });

    expectStatus(result, 400);
    expect(deactivateForUser).not.toHaveBeenCalled();
  });
});

describe("Integrasi logout dengan device token", () => {
  function makeAuth(): IMobileAuthService {
    return {
      signIn: async () => err(new NotFoundError("not used")),
      refreshSession: async () => err(new NotFoundError("not used")),
      getUserFromToken: async () =>
        ok({ userId: "user-1", email: "owner@pos.local" }),
      revokeSession: async () => ok(undefined),
    };
  }

  it("logout dengan fcm_token hanya menonaktifkan token itu", async () => {
    const { repository, deactivateForUser, deactivateAllForUser } =
      makeRepository();
    const useCase = new MobileLogoutUseCase(makeAuth(), repository);

    const result = await useCase.execute(
      { fcm_token: "fcm-token-123" },
      "access-1"
    );

    expect(result.success).toBe(true);
    expect(deactivateForUser).toHaveBeenCalledWith("user-1", "fcm-token-123");
    expect(deactivateAllForUser).not.toHaveBeenCalled();
  });

  it("logout tanpa fcm_token menonaktifkan semua token user", async () => {
    const { repository, deactivateForUser, deactivateAllForUser } =
      makeRepository();
    const useCase = new MobileLogoutUseCase(makeAuth(), repository);

    const result = await useCase.execute({}, "access-1");

    expect(result.success).toBe(true);
    expect(deactivateForUser).not.toHaveBeenCalled();
    expect(deactivateAllForUser).toHaveBeenCalledWith("user-1");
  });
});

describe("SupabaseDeviceTokenRepository filter user", () => {
  it("deactivateForUser memfilter user_id dan fcm_token", async () => {
    const selectMock = vi
      .fn()
      .mockResolvedValue({ data: [{ id: "token-1" }], error: null });
    const secondEq = vi.fn(() => ({ select: selectMock }));
    const firstEq = vi.fn(() => ({ eq: secondEq }));
    const update = vi.fn(() => ({ eq: firstEq }));
    const from = vi.fn(() => ({ update }));
    const client = { from } as unknown as SupabaseClient<Database>;
    const adminClient = {} as SupabaseClient<Database>;
    const repository = new SupabaseDeviceTokenRepository(client, adminClient);

    const result = await repository.deactivateForUser("user-1", "fcm-123");

    expect(result.success).toBe(true);
    expect(from).toHaveBeenCalledWith("device_tokens");
    expect(update).toHaveBeenCalledWith({ is_active: false });
    expect(firstEq).toHaveBeenCalledWith("user_id", "user-1");
    expect(secondEq).toHaveBeenCalledWith("fcm_token", "fcm-123");
  });

  it("deactivateForUser mengembalikan NotFoundError bila tidak ada baris cocok", async () => {
    const selectMock = vi.fn().mockResolvedValue({ data: [], error: null });
    const secondEq = vi.fn(() => ({ select: selectMock }));
    const firstEq = vi.fn(() => ({ eq: secondEq }));
    const update = vi.fn(() => ({ eq: firstEq }));
    const from = vi.fn(() => ({ update }));
    const client = { from } as unknown as SupabaseClient<Database>;
    const repository = new SupabaseDeviceTokenRepository(
      client,
      {} as SupabaseClient<Database>
    );

    const result = await repository.deactivateForUser("user-1", "fcm-other");

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(NotFoundError);
    }
  });

  it("upsertForUser memakai admin client dan user_id eksplisit", async () => {
    const single = vi.fn().mockResolvedValue({
      data: {
        id: "token-1",
        user_id: "user-1",
        fcm_token: "fcm-123",
        platform: "android",
        device_name: "HP Kasir",
        is_active: true,
        last_seen_at: "2026-12-24T10:00:00.000Z",
        created_at: "2026-12-24T09:00:00.000Z",
        updated_at: "2026-12-24T10:00:00.000Z",
      },
      error: null,
    });
    const select = vi.fn(() => ({ single }));
    const upsert = vi.fn(() => ({ select }));
    const adminFrom = vi.fn(() => ({ upsert }));
    const clientFrom = vi.fn();
    const adminClient = {
      from: adminFrom,
    } as unknown as SupabaseClient<Database>;
    const client = { from: clientFrom } as unknown as SupabaseClient<Database>;
    const repository = new SupabaseDeviceTokenRepository(client, adminClient);

    const result = await repository.upsertForUser("user-1", {
      fcmToken: "fcm-123",
      platform: "android",
      deviceName: "HP Kasir",
    });

    expect(result.success).toBe(true);
    expect(clientFrom).not.toHaveBeenCalled();
    expect(adminFrom).toHaveBeenCalledWith("device_tokens");
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: "user-1",
        fcm_token: "fcm-123",
        platform: "android",
        device_name: "HP Kasir",
        is_active: true,
      }),
      { onConflict: "fcm_token" }
    );
  });
});
