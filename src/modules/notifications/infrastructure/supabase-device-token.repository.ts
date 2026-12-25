import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";
import type {
  DevicePlatform,
  DeviceToken,
  DeviceTokenRecipient,
  RegisterDeviceInput,
} from "@/modules/notifications/domain/entities/device-token";
import type { IDeviceTokenRepository } from "@/modules/notifications/domain/repositories/device-token.repository";
import { err, ok, type Result } from "@/shared/kernel/result";
import {
  InvariantViolationError,
  NotFoundError,
  type DomainError,
} from "@/shared/kernel/errors";

const DEVICE_TOKEN_SELECT =
  "id,user_id,fcm_token,platform,device_name,is_active,last_seen_at,created_at,updated_at";

interface DeviceTokenRow {
  id: string;
  user_id: string;
  fcm_token: string;
  platform: string;
  device_name: string | null;
  is_active: boolean;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
}

function mapRowToDeviceToken(row: DeviceTokenRow): DeviceToken {
  return {
    id: row.id,
    userId: row.user_id,
    fcmToken: row.fcm_token,
    platform: row.platform as DevicePlatform,
    deviceName: row.device_name,
    isActive: row.is_active,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SupabaseDeviceTokenRepository implements IDeviceTokenRepository {
  constructor(
    private readonly client: SupabaseClient<Database>,
    private readonly adminClient: SupabaseClient<Database>
  ) {}

  public async upsertForUser(
    userId: string,
    input: RegisterDeviceInput
  ): Promise<Result<DeviceToken, DomainError>> {
    // Service role dipakai hanya di server setelah user diverifikasi guard,
    // agar token yang sama bisa dipindahkan ke user yang sedang login.
    const { data, error } = await this.adminClient
      .from("device_tokens")
      .upsert(
        {
          user_id: userId,
          fcm_token: input.fcmToken,
          platform: input.platform,
          device_name: input.deviceName ?? null,
          is_active: true,
          last_seen_at: new Date().toISOString(),
        },
        { onConflict: "fcm_token" }
      )
      .select(DEVICE_TOKEN_SELECT)
      .single();

    if (error || !data) {
      return err(
        new InvariantViolationError("Gagal menyimpan token perangkat")
      );
    }

    return ok(mapRowToDeviceToken(data as unknown as DeviceTokenRow));
  }

  public async deactivateForUser(
    userId: string,
    fcmToken: string
  ): Promise<Result<void, DomainError>> {
    // Filter user_id eksplisit + RLS (client bearer) menjaga kepemilikan token.
    const { data, error } = await this.client
      .from("device_tokens")
      .update({ is_active: false })
      .eq("user_id", userId)
      .eq("fcm_token", fcmToken)
      .select("id");

    if (error) {
      return err(
        new InvariantViolationError("Gagal menonaktifkan token perangkat")
      );
    }
    if (!data || data.length === 0) {
      return err(new NotFoundError("Token perangkat"));
    }

    return ok(undefined);
  }

  public async deactivateAllForUser(
    userId: string
  ): Promise<Result<void, DomainError>> {
    const { error } = await this.client
      .from("device_tokens")
      .update({ is_active: false })
      .eq("user_id", userId);

    if (error) {
      return err(
        new InvariantViolationError("Gagal menonaktifkan token perangkat")
      );
    }

    return ok(undefined);
  }

  public async findActiveTokensByPermission(
    permissionCode: string
  ): Promise<Result<DeviceTokenRecipient[], DomainError>> {
    const { data: permission, error: permissionError } = await this.adminClient
      .from("permissions")
      .select("id")
      .eq("code", permissionCode)
      .maybeSingle();
    if (permissionError) {
      return err(
        new InvariantViolationError("Gagal membaca permission notifikasi")
      );
    }
    if (!permission) {
      return ok([]);
    }

    const { data: rolePermissions, error: rolePermissionError } =
      await this.adminClient
        .from("role_permissions")
        .select("role_id")
        .eq("permission_id", permission.id);
    if (rolePermissionError) {
      return err(new InvariantViolationError("Gagal membaca role permission"));
    }
    const roleIds = (rolePermissions ?? []).map((row) => row.role_id);
    if (roleIds.length === 0) {
      return ok([]);
    }

    const { data: profiles, error: profileError } = await this.adminClient
      .from("profiles")
      .select("id")
      .eq("is_active", true)
      .in("role_id", roleIds);
    if (profileError) {
      return err(new InvariantViolationError("Gagal membaca profil penerima"));
    }
    const userIds = (profiles ?? []).map((row) => row.id);
    if (userIds.length === 0) {
      return ok([]);
    }

    const { data: tokens, error: tokenError } = await this.adminClient
      .from("device_tokens")
      .select("user_id,fcm_token")
      .eq("is_active", true)
      .in("user_id", userIds);
    if (tokenError) {
      return err(new InvariantViolationError("Gagal membaca token perangkat"));
    }

    const seen = new Set<string>();
    const recipients: DeviceTokenRecipient[] = [];
    for (const row of tokens ?? []) {
      if (seen.has(row.fcm_token)) {
        continue;
      }
      seen.add(row.fcm_token);
      recipients.push({
        userId: row.user_id,
        fcmToken: row.fcm_token,
      });
    }
    return ok(recipients);
  }

  public async deactivateTokens(
    fcmTokens: string[]
  ): Promise<Result<void, DomainError>> {
    const uniqueTokens = [
      ...new Set(fcmTokens.filter((token) => token.length > 0)),
    ];
    if (uniqueTokens.length === 0) {
      return ok(undefined);
    }
    const { error } = await this.adminClient
      .from("device_tokens")
      .update({ is_active: false })
      .in("fcm_token", uniqueTokens);
    if (error) {
      return err(
        new InvariantViolationError("Gagal menonaktifkan token perangkat")
      );
    }
    return ok(undefined);
  }
}
