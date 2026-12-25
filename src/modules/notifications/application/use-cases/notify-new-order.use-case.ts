import { z } from "zod";
import type { IDeviceTokenRepository } from "@/modules/notifications/domain/repositories/device-token.repository";
import type { INotificationLogRepository } from "@/modules/notifications/domain/repositories/notification-log.repository";
import type {
  IPushSender,
  PushMessage,
  PushSendResult,
} from "@/modules/notifications/application/ports/push-sender.port";
import type { OrderNewNotificationPayload } from "@/modules/notifications/domain/entities/notification";
import { PushNotConfiguredError } from "@/modules/notifications/domain/errors";
import { ValidationError, type DomainError } from "@/shared/kernel/errors";
import { err, isErr, ok, type Result } from "@/shared/kernel/result";
import { formatRupiah } from "@/shared/lib/format-rupiah";

const ORDER_PERMISSION = "order.manage";

const NotifyNewOrderSchema = z.object({
  orderId: z.string().trim().min(1, { error: "ID pesanan wajib diisi" }),
  orderNo: z.string().trim().min(1, { error: "Nomor pesanan wajib diisi" }),
  total: z.number().finite().nonnegative({ error: "Total tidak valid" }),
});

export interface NotifyNewOrderInput {
  orderId: string;
  orderNo: string;
  total: number;
}

/**
 * Notifikasi pesanan online baru ke perangkat user aktif ber-permission
 * `order.manage`. Dedupe per order; semua kegagalan ditangani best-effort
 * dan tidak boleh mengganggu alur pembuatan order.
 */
export class NotifyNewOrderUseCase {
  constructor(
    private readonly deviceTokens: IDeviceTokenRepository,
    private readonly notificationLogs: INotificationLogRepository,
    private readonly pushSender: IPushSender
  ) {}

  public async execute(
    input: NotifyNewOrderInput
  ): Promise<Result<void, DomainError>> {
    const parsed = NotifyNewOrderSchema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.map(String).join(".") || "_form";
        (fieldErrors[key] ??= []).push(issue.message);
      }
      return err(
        new ValidationError("Data notifikasi pesanan tidak valid", fieldErrors)
      );
    }

    const { orderId, orderNo, total } = parsed.data;
    const dataPayload: OrderNewNotificationPayload = {
      type: "order_new",
      order_id: orderId,
      order_no: orderNo,
      total: String(total),
      status: "pending",
    };

    try {
      const dedupeKey = `order_new:${orderId}`;
      const logResult = await this.notificationLogs.createPending({
        type: "order_new",
        dedupeKey,
        refId: orderId,
        payload: { ...dataPayload },
      });
      if (isErr(logResult)) {
        return err(logResult.error);
      }
      if (logResult.data === null) {
        // Duplikat: order ini sudah pernah diproses.
        return ok(undefined);
      }
      const logId = logResult.data.id;

      const recipientsResult =
        await this.deviceTokens.findActiveTokensByPermission(ORDER_PERMISSION);
      if (isErr(recipientsResult)) {
        await this.safeMarkFailed(logId, "RECIPIENT_LOOKUP_FAILED");
        return ok(undefined);
      }
      const tokens = [
        ...new Set(
          recipientsResult.data.map((recipient) => recipient.fcmToken)
        ),
      ];
      if (tokens.length === 0) {
        await this.safeMarkSkipped(logId, "NO_RECIPIENTS");
        return ok(undefined);
      }

      const message: PushMessage = {
        title: "Pesanan baru",
        body: `Pesanan ${orderNo} masuk — ${formatRupiah(total)}`,
        data: { ...dataPayload },
      };

      let sendResult: Result<PushSendResult, DomainError>;
      try {
        sendResult = await this.pushSender.sendToTokens(tokens, message);
      } catch {
        await this.safeMarkFailed(logId, "FCM_DELIVERY_FAILED");
        return ok(undefined);
      }
      if (isErr(sendResult)) {
        if (sendResult.error instanceof PushNotConfiguredError) {
          await this.safeMarkSkipped(logId, "PUSH_NOT_CONFIGURED");
        } else {
          await this.safeMarkFailed(
            logId,
            sendResult.error.message || "FCM_DELIVERY_FAILED"
          );
        }
        return ok(undefined);
      }

      if (sendResult.data.invalidTokens.length > 0) {
        await this.safeDeactivateTokens(sendResult.data.invalidTokens);
      }

      if (sendResult.data.sent > 0) {
        await this.safeMarkSent(logId);
      } else {
        await this.safeMarkFailed(logId, "FCM_DELIVERY_FAILED");
      }
      return ok(undefined);
    } catch {
      return err(new ValidationError("Gagal memproses notifikasi pesanan"));
    }
  }

  private async safeDeactivateTokens(fcmTokens: string[]): Promise<void> {
    try {
      await this.deviceTokens.deactivateTokens(fcmTokens);
    } catch {
      // Best-effort: kegagalan menonaktifkan token tidak boleh menggagalkan
      // pencatatan log notifikasi.
    }
  }

  private async safeMarkSent(logId: string): Promise<void> {
    try {
      await this.notificationLogs.markSent(logId);
    } catch {
      // Best-effort: kegagalan update log tidak boleh mengganggu order.
    }
  }

  private async safeMarkFailed(logId: string, reason: string): Promise<void> {
    try {
      await this.notificationLogs.markFailed(logId, reason);
    } catch {
      // Best-effort.
    }
  }

  private async safeMarkSkipped(logId: string, reason: string): Promise<void> {
    try {
      await this.notificationLogs.markSkipped(logId, reason);
    } catch {
      // Best-effort.
    }
  }
}
