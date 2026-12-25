import type { CriticalStockItem } from "@/modules/inventory/domain/repositories/stock.repository";
import type { IDeviceTokenRepository } from "@/modules/notifications/domain/repositories/device-token.repository";
import type { INotificationLogRepository } from "@/modules/notifications/domain/repositories/notification-log.repository";
import type { IStockAlertStateRepository } from "@/modules/notifications/domain/repositories/stock-alert-state.repository";
import type {
  IPushSender,
  PushMessage,
  PushSendResult,
} from "@/modules/notifications/application/ports/push-sender.port";
import type { StockLowNotificationPayload } from "@/modules/notifications/domain/entities/notification";
import { PushNotConfiguredError } from "@/modules/notifications/domain/errors";
import type { DomainError } from "@/shared/kernel/errors";
import { err, isErr, ok, type Result } from "@/shared/kernel/result";

const STOCK_PERMISSION = "stock.manage";

export interface CriticalStockReader {
  /** Semua varian track_stock=true berstatus menipis/habis dari stock_overview. */
  listAllCriticalStock(): Promise<Result<CriticalStockItem[], DomainError>>;
}

/**
 * Sinkronisasi episode stok kritis dan pengiriman push ke user ber-permission
 * `stock.manage`. Best-effort: kegagalan satu varian atau FCM tidak menghentikan
 * varian lain dan tidak pernah melempar exception ke pemanggil.
 */
export class ScanCriticalStockUseCase {
  constructor(
    private readonly stockReader: CriticalStockReader,
    private readonly stockAlertStates: IStockAlertStateRepository,
    private readonly notificationLogs: INotificationLogRepository,
    private readonly deviceTokens: IDeviceTokenRepository,
    private readonly pushSender: IPushSender
  ) {}

  public async execute(): Promise<Result<void, DomainError>> {
    try {
      const currentResult = await this.stockReader.listAllCriticalStock();
      if (isErr(currentResult)) {
        return err(currentResult.error);
      }
      const lowStatesResult = await this.stockAlertStates.listLowStates();
      if (isErr(lowStatesResult)) {
        return err(lowStatesResult.error);
      }

      const lowItems = currentResult.data.filter(
        (item) => item.status === "menipis" || item.status === "habis"
      );
      const lowVariantIds = new Set(lowItems.map((item) => item.variantId));

      // Varian yang sudah pulih dari episode kritis sebelumnya.
      for (const state of lowStatesResult.data) {
        if (!lowVariantIds.has(state.variantId)) {
          try {
            await this.stockAlertStates.setNormal(state.variantId);
          } catch {
            // Best-effort: lanjutkan sinkronisasi varian lain.
          }
        }
      }

      for (const item of lowItems) {
        try {
          await this.processCriticalItem(item);
        } catch {
          // Best-effort: error satu varian tidak menghentikan varian lain.
        }
      }

      return ok(undefined);
    } catch {
      return ok(undefined);
    }
  }

  private async processCriticalItem(item: CriticalStockItem): Promise<void> {
    const stateResult = await this.stockAlertStates.getOrCreate(item.variantId);
    if (isErr(stateResult)) {
      return;
    }
    // Masih dalam episode kritis yang sama → tidak spam.
    if (stateResult.data.isLow) {
      return;
    }

    const episodeResult = await this.stockAlertStates.nextEpisode(
      item.variantId
    );
    if (isErr(episodeResult)) {
      return;
    }
    const episode = episodeResult.data;
    const setLowResult = await this.stockAlertStates.setLow(
      item.variantId,
      episode
    );
    if (isErr(setLowResult)) {
      return;
    }

    const dedupeKey = `stock_low:${item.variantId}:${episode}`;
    const logResult = await this.notificationLogs.createPending({
      type: "stock_low",
      dedupeKey,
      refId: item.variantId,
      payload: { ...buildPayload(item) },
    });
    if (isErr(logResult) || logResult.data === null) {
      return;
    }
    const logId = logResult.data.id;

    const recipientsResult =
      await this.deviceTokens.findActiveTokensByPermission(STOCK_PERMISSION);
    if (isErr(recipientsResult)) {
      await this.safeMarkFailed(logId, "RECIPIENT_LOOKUP_FAILED");
      return;
    }
    const tokens = [
      ...new Set(recipientsResult.data.map((recipient) => recipient.fcmToken)),
    ];
    if (tokens.length === 0) {
      await this.safeMarkSkipped(logId, "NO_RECIPIENTS");
      return;
    }

    const name = formatItemName(item);
    const payload = buildPayload(item);
    const message: PushMessage = {
      title: "Peringatan Stok Menipis",
      body: `${name} tersisa ${formatQuantity(item.qty)} ${formatUnit(item)}`,
      data: { ...payload },
    };

    let sendResult: Result<PushSendResult, DomainError>;
    try {
      sendResult = await this.pushSender.sendToTokens(tokens, message);
    } catch {
      await this.safeMarkFailed(logId, "FCM_DELIVERY_FAILED");
      return;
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
      return;
    }

    if (sendResult.data.invalidTokens.length > 0) {
      await this.safeDeactivateTokens(sendResult.data.invalidTokens);
    }

    if (sendResult.data.sent > 0) {
      await this.safeMarkSent(logId);
    } else {
      await this.safeMarkFailed(logId, "FCM_DELIVERY_FAILED");
    }
  }

  private async safeDeactivateTokens(fcmTokens: string[]): Promise<void> {
    try {
      await this.deviceTokens.deactivateTokens(fcmTokens);
    } catch {
      // Best-effort.
    }
  }

  private async safeMarkSent(logId: string): Promise<void> {
    try {
      await this.notificationLogs.markSent(logId);
    } catch {
      // Best-effort.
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

function formatItemName(item: CriticalStockItem): string {
  const variantName = item.variantName.trim();
  return variantName
    ? `${item.productName} - ${variantName}`
    : item.productName;
}

function formatQuantity(value: number): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return "0";
  }
  return numeric.toLocaleString("id-ID");
}

/** Utamakan satuan pendek (pcs/kg), lalu nama satuan, lalu fallback "pcs". */
function formatUnit(item: CriticalStockItem): string {
  const shortName = item.unitShortName?.trim();
  if (shortName) {
    return shortName;
  }
  const name = item.unitName?.trim();
  if (name) {
    return name;
  }
  return "pcs";
}

function buildPayload(item: CriticalStockItem): StockLowNotificationPayload {
  return {
    type: "stock_low",
    variant_id: item.variantId,
    name: formatItemName(item),
    stock: String(item.qty),
    min_stock: String(item.minStock),
    status: item.status,
  };
}
