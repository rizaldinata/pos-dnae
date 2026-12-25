import type { StockStatus } from "@/modules/inventory/domain/services/stock-policy";
import type { DomainError } from "@/shared/kernel/errors";
import type { Result } from "@/shared/kernel/result";

/** Satu baris `stock_overview` yang sudah dipetakan ke kebutuhan widget. */
export interface MobileStockWidgetRow {
  variantId: string;
  productId: string;
  productName: string;
  variantName: string;
  sku: string;
  qty: number;
  minStock: number;
  trackStock: boolean;
  status: StockStatus;
}

export interface MobileStockWidgetReader {
  /** Semua varian produk aktif, urut nama produk lalu nama varian. */
  listAll(): Promise<Result<MobileStockWidgetRow[], DomainError>>;
}
