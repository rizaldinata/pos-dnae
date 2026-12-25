import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/shared/infrastructure/supabase/types";
import type {
  CreatePendingNotificationInput,
  INotificationLogRepository,
} from "@/modules/notifications/domain/repositories/notification-log.repository";
import { err, ok, type Result } from "@/shared/kernel/result";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";

export class SupabaseNotificationLogRepository implements INotificationLogRepository {
  constructor(private readonly adminClient: SupabaseClient<Database>) {}

  public async createPending(
    input: CreatePendingNotificationInput
  ): Promise<Result<{ id: string } | null, DomainError>> {
    const { data, error } = await this.adminClient
      .from("notification_logs")
      .insert({
        type: input.type,
        dedupe_key: input.dedupeKey,
        ref_id: input.refId,
        payload: input.payload as NonNullable<Json>,
        status: "pending",
      })
      .select("id")
      .single();

    if (error) {
      if (error.code === "23505") {
        return ok(null);
      }
      return err(new InvariantViolationError("Gagal membuat log notifikasi"));
    }
    if (!data) {
      return err(new InvariantViolationError("Gagal membuat log notifikasi"));
    }
    return ok({ id: data.id });
  }

  public async markSent(id: string): Promise<Result<void, DomainError>> {
    return this.updateLog(id, {
      status: "sent",
      error: null,
      sent_at: new Date().toISOString(),
    });
  }

  public async markFailed(
    id: string,
    errorMessage: string
  ): Promise<Result<void, DomainError>> {
    return this.updateLog(id, {
      status: "failed",
      error: truncateError(errorMessage),
    });
  }

  public async markSkipped(
    id: string,
    reason?: string
  ): Promise<Result<void, DomainError>> {
    return this.updateLog(id, {
      status: "skipped",
      error: reason ? truncateError(reason) : null,
    });
  }

  private async updateLog(
    id: string,
    values: {
      status: "sent" | "failed" | "skipped";
      error: string | null;
      sent_at?: string;
    }
  ): Promise<Result<void, DomainError>> {
    const { error } = await this.adminClient
      .from("notification_logs")
      .update(values)
      .eq("id", id);
    if (error) {
      return err(
        new InvariantViolationError("Gagal memperbarui log notifikasi")
      );
    }
    return ok(undefined);
  }
}

function truncateError(message: string): string {
  return message.slice(0, 500);
}
