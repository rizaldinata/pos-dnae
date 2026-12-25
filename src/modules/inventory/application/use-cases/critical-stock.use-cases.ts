import type {
  CriticalStockItem,
  IStockRepository,
} from "@/modules/inventory/domain/repositories/stock.repository";
import type { DomainError } from "@/shared/kernel/errors";
import { err, isErr, ok, type Result } from "@/shared/kernel/result";

export interface CriticalStockSummary {
  count: number;
  items: CriticalStockItem[];
}

/**
 * Ringkasan stok kritis untuk mobile (track_stock = true, status menipis/habis).
 * Terpisah dari use case low stock web agar perilaku dashboard web tidak berubah.
 */
export class GetCriticalStockSummaryUseCase {
  constructor(private readonly stocks: IStockRepository) {}

  public async execute(
    limit = 5
  ): Promise<Result<CriticalStockSummary, DomainError>> {
    const [countResult, itemsResult] = await Promise.all([
      this.stocks.countCriticalStock(),
      this.stocks.listCriticalStockItems(limit),
    ]);
    if (isErr(countResult)) {
      return err(countResult.error);
    }
    if (isErr(itemsResult)) {
      return err(itemsResult.error);
    }
    return ok({
      count: countResult.data,
      items: itemsResult.data,
    });
  }
}
