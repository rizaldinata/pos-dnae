import type { Result } from "@/shared/kernel/result";
import type { DomainError } from "@/shared/kernel/errors";

/**
 * Titik integrasi penonaktifan token perangkat (FCM) saat logout mobile.
 * Diimplementasikan oleh repository device token (Sub-PRD 5.2).
 */
export interface IDeviceTokenRevoker {
  deactivateForUser(
    userId: string,
    fcmToken: string
  ): Promise<Result<void, DomainError>>;
  deactivateAllForUser(userId: string): Promise<Result<void, DomainError>>;
}
