import type { Result } from "@/shared/kernel/result";
import type { DomainError } from "@/shared/kernel/errors";
import type { NotificationType } from "@/modules/notifications/domain/entities/notification";

export interface CreatePendingNotificationInput {
  type: NotificationType;
  dedupeKey: string;
  refId: string;
  payload: Record<string, unknown>;
}

export interface INotificationLogRepository {
  /**
   * Membuat log pending. Mengembalikan `null` (bukan error) bila dedupe key
   * sudah ada (unique violation 23505).
   */
  createPending(
    input: CreatePendingNotificationInput
  ): Promise<Result<{ id: string } | null, DomainError>>;
  markSent(id: string): Promise<Result<void, DomainError>>;
  markFailed(id: string, error: string): Promise<Result<void, DomainError>>;
  markSkipped(id: string, reason?: string): Promise<Result<void, DomainError>>;
}
