import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";
import type { StockStatus } from "@/modules/inventory/domain/services/stock-policy";
import type {
  MobileStockWidgetReader,
  MobileStockWidgetRow,
} from "@/modules/mobile/application/ports/mobile-stock-widget.port";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";
import { err, ok, type Result } from "@/shared/kernel/result";

const WIDGET_SELECT =
  "variant_id,product_id,product_name,variant_name,sku,min_stock,track_stock,qty,status";

/** Batas satu halaman PostgREST; sisa varian diambil lewat halaman berikutnya. */
const PAGE_SIZE = 1000;

const VALID_STATUSES: StockStatus[] = ["normal", "menipis", "habis"];

interface StockWidgetOverviewRow {
  variant_id: string | null;
  product_id: string | null;
  product_name: string | null;
  variant_name: string | null;
  sku: string | null;
  min_stock: number | string | null;
  track_stock: boolean | null;
  qty: number | string | null;
  status: string | null;
}

/**
 * Read model khusus widget mobile yang membaca `stock_overview` dengan client
 * bearer user (RLS `security_invoker` tetap berlaku). Semua varian diambil
 * dengan paginasi internal agar tidak terpotong batas `max_rows` PostgREST.
 */
export class SupabaseMobileStockWidgetRepository implements MobileStockWidgetReader {
  constructor(private readonly client: SupabaseClient<Database>) {}

  public async listAll(): Promise<Result<MobileStockWidgetRow[], DomainError>> {
    const items: MobileStockWidgetRow[] = [];
    let from = 0;

    for (;;) {
      const { data, error } = await this.client
        .from("stock_overview")
        .select(WIDGET_SELECT)
        .order("product_name", { ascending: true })
        .order("variant_name", { ascending: true })
        .order("sku", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) {
        return err(
          new InvariantViolationError(`Database error: ${error.message}`)
        );
      }

      const rows = (data ?? []) as unknown as StockWidgetOverviewRow[];
      for (const row of rows) {
        if (!row.variant_id || !row.product_id) {
          continue;
        }
        const status = VALID_STATUSES.includes(row.status as StockStatus)
          ? (row.status as StockStatus)
          : "normal";
        items.push({
          variantId: row.variant_id,
          productId: row.product_id,
          productName: row.product_name ?? "-",
          variantName: row.variant_name ?? "",
          sku: row.sku ?? "",
          qty: Number(row.qty ?? 0),
          minStock: Number(row.min_stock ?? 0),
          trackStock: row.track_stock ?? true,
          status,
        });
      }

      if (rows.length < PAGE_SIZE) {
        break;
      }
      from += PAGE_SIZE;
    }

    return ok(items);
  }
}
