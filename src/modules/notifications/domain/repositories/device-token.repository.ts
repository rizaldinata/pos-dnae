import type { Result } from "@/shared/kernel/result";
import type { DomainError } from "@/shared/kernel/errors";
import type {
  DeviceToken,
  DeviceTokenRecipient,
  RegisterDeviceInput,
} from "@/modules/notifications/domain/entities/device-token";

export interface IDeviceTokenRepository {
  upsertForUser(
    userId: string,
    input: RegisterDeviceInput
  ): Promise<Result<DeviceToken, DomainError>>;
  deactivateForUser(
    userId: string,
    fcmToken: string
  ): Promise<Result<void, DomainError>>;
  deactivateAllForUser(userId: string): Promise<Result<void, DomainError>>;
  /** Token aktif milik profil aktif yang role-nya punya permission tertentu. */
  findActiveTokensByPermission(
    permissionCode: string
  ): Promise<Result<DeviceTokenRecipient[], DomainError>>;
  /** Nonaktifkan token berdasarkan nilai FCM token (mis. token invalid dari FCM). */
  deactivateTokens(fcmTokens: string[]): Promise<Result<void, DomainError>>;
}
