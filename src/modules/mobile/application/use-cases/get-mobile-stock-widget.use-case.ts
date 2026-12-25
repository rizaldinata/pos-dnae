import type { StockStatus } from "@/modules/inventory/domain/services/stock-policy";
import type {
  MobileStockWidgetReader,
  MobileStockWidgetRow,
} from "@/modules/mobile/application/ports/mobile-stock-widget.port";
import type { DomainError } from "@/shared/kernel/errors";
import { err, isErr, ok, type Result } from "@/shared/kernel/result";

/**
 * `null` berarti varian tidak dilacak stoknya (`track_stock = false`), sehingga
 * klien tidak perlu mewarnai item tersebut sebagai menipis/habis.
 */
export type MobileStockWidgetStatus = StockStatus | null;

export interface MobileStockWidgetItem {
  /** `stock_overview.variant_id`. */
  id: string;
  product_id: string;
  product_name: string;
  variant_name: string;
  /** Nama tampilan: `product_name` + `" - "` + `variant_name` bila ada. */
  name: string;
  sku: string;
  /** `stock_overview.qty` (stok efektif bundle sudah dihitung view). */
  stock: number;
  min_stock: number;
  status: MobileStockWidgetStatus;
  track_stock: boolean;
}

export interface MobileStockWidgetSummary {
  updated_at: string;
  /** Jumlah seluruh item yang dikirim (tanpa batas/paginasi). */
  total: number;
  items: MobileStockWidgetItem[];
}

/**
 * Daftar stok seluruh varian produk untuk widget home Android.
 * Ringan dan datar: klien cukup merender daftar, warna item ditentukan dari
 * `status` (`menipis`/`habis`) dan `track_stock`.
 */
export class GetMobileStockWidgetUseCase {
  constructor(private readonly stocks: MobileStockWidgetReader) {}

  public async execute(): Promise<
    Result<MobileStockWidgetSummary, DomainError>
  > {
    const result = await this.stocks.listAll();
    if (isErr(result)) {
      return err(result.error);
    }

    const items = [...result.data]
      .sort(compareRows)
      .map((row): MobileStockWidgetItem => ({
        id: row.variantId,
        product_id: row.productId,
        product_name: row.productName,
        variant_name: row.variantName,
        name: formatItemName(row),
        sku: row.sku,
        stock: row.qty,
        min_stock: row.minStock,
        status: row.trackStock ? row.status : null,
        track_stock: row.trackStock,
      }));

    return ok({
      updated_at: new Date().toISOString(),
      total: items.length,
      items,
    });
  }
}

function compareRows(a: MobileStockWidgetRow, b: MobileStockWidgetRow): number {
  return (
    compareText(a.productName, b.productName) ||
    compareText(a.variantName, b.variantName) ||
    compareText(a.sku, b.sku)
  );
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, "id-ID");
}

export function formatItemName(row: {
  productName: string;
  variantName: string;
}): string {
  const variantName = row.variantName.trim();
  return variantName ? `${row.productName} - ${variantName}` : row.productName;
}
