import type { Result } from "@/shared/kernel/result";
import type { DomainError } from "@/shared/kernel/errors";
import type { StockAlertState } from "@/modules/notifications/domain/entities/stock-alert-state";

export interface IStockAlertStateRepository {
  /** Semua state dengan is_low = true. */
  listLowStates(): Promise<Result<StockAlertState[], DomainError>>;
  getOrCreate(variantId: string): Promise<Result<StockAlertState, DomainError>>;
  /** Menaikkan episode varian dan mengembalikan nomor episode baru. */
  nextEpisode(variantId: string): Promise<Result<number, DomainError>>;
  setLow(
    variantId: string,
    episode: number
  ): Promise<Result<void, DomainError>>;
  /** Set is_low = false tanpa mengubah episode. */
  setNormal(variantId: string): Promise<Result<void, DomainError>>;
}
