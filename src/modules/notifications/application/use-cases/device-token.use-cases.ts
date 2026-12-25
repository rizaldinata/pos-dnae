import type { ZodError } from "zod";
import type { IDeviceTokenRepository } from "@/modules/notifications/domain/repositories/device-token.repository";
import {
  deactivateDeviceSchema,
  registerDeviceSchema,
} from "@/modules/notifications/application/dto/device-token.dto";
import type { DevicePlatform } from "@/modules/notifications/domain/entities/device-token";
import { ValidationError, type DomainError } from "@/shared/kernel/errors";
import { err, isErr, ok, type Result } from "@/shared/kernel/result";

export interface RegisteredDevice {
  id: string;
  platform: DevicePlatform;
  device_name: string | null;
  is_active: boolean;
  last_seen_at: string;
  updated_at: string;
}

function toValidationError(error: ZodError): ValidationError {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_form";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return new ValidationError("Input tidak valid", fieldErrors);
}

export class RegisterDeviceTokenUseCase {
  constructor(private readonly deviceTokens: IDeviceTokenRepository) {}

  public async execute(
    userId: string,
    rawInput: unknown
  ): Promise<Result<RegisteredDevice, DomainError>> {
    const parsed = registerDeviceSchema.safeParse(rawInput);
    if (!parsed.success) {
      return err(toValidationError(parsed.error));
    }

    const result = await this.deviceTokens.upsertForUser(userId, {
      fcmToken: parsed.data.fcm_token,
      platform: parsed.data.platform,
      deviceName: parsed.data.device_name,
    });
    if (isErr(result)) {
      return err(result.error);
    }

    const token = result.data;
    return ok({
      id: token.id,
      platform: token.platform,
      device_name: token.deviceName,
      is_active: token.isActive,
      last_seen_at: token.lastSeenAt,
      updated_at: token.updatedAt,
    });
  }
}

export class DeactivateDeviceTokenUseCase {
  constructor(private readonly deviceTokens: IDeviceTokenRepository) {}

  public async execute(
    userId: string,
    rawInput: unknown
  ): Promise<Result<{ ok: true }, DomainError>> {
    const parsed = deactivateDeviceSchema.safeParse(rawInput);
    if (!parsed.success) {
      return err(toValidationError(parsed.error));
    }

    const result = await this.deviceTokens.deactivateForUser(
      userId,
      parsed.data.fcm_token
    );
    if (isErr(result)) {
      return err(result.error);
    }

    return ok({ ok: true });
  }
}
