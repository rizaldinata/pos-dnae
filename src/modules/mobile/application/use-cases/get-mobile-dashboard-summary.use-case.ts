import type { CriticalStockItem } from "@/modules/inventory/domain/repositories/stock.repository";
import type { RecentOrder } from "@/modules/orders/domain/repositories/order.repository";
import type {
  SalesReport,
  SalesReportQueryInput,
} from "@/modules/reporting/application/use-cases/get-sales-report.use-case";
import type { DomainError } from "@/shared/kernel/errors";
import { err, isErr, ok, type Result } from "@/shared/kernel/result";
import { toISODateJakarta } from "@/shared/lib/date";

const MAX_ITEMS = 5;

export interface MobileDashboardCriticalStockReader {
  execute(
    limit?: number
  ): Promise<
    Result<{ count: number; items: CriticalStockItem[] }, DomainError>
  >;
}

export interface MobileDashboardOrderReader {
  countPendingOrders(): Promise<Result<number, DomainError>>;
  listRecentOrders(limit: number): Promise<Result<RecentOrder[], DomainError>>;
}

export interface MobileDashboardSalesReportReader {
  execute(
    input: SalesReportQueryInput
  ): Promise<Result<SalesReport, DomainError>>;
}

export interface MobileDashboardSummary {
  updated_at: string;
  low_stock_count: number;
  incoming_orders_count: number;
  today_revenue_summary: {
    date: string;
    net_sales: number;
    transactions: number;
  } | null;
  critical_items: {
    id: string;
    name: string;
    stock: number;
    min_stock: number;
  }[];
  recent_orders: {
    id: string;
    order_no: string;
    total: number;
    status: string;
    created_at: string;
  }[];
}

/**
 * Ringkasan dashboard mobile (< 10 KB) dari data aktual:
 * stock_overview, orders, dan laporan penjualan harian Asia/Jakarta.
 */
export class GetMobileDashboardSummaryUseCase {
  constructor(
    private readonly criticalStock: MobileDashboardCriticalStockReader,
    private readonly orders: MobileDashboardOrderReader,
    private readonly salesReport: MobileDashboardSalesReportReader
  ) {}

  public async execute(): Promise<Result<MobileDashboardSummary, DomainError>> {
    const now = new Date();
    const today = toISODateJakarta(now);

    const [stockResult, pendingResult, recentResult, reportResult] =
      await Promise.all([
        this.criticalStock.execute(MAX_ITEMS),
        this.orders.countPendingOrders(),
        this.orders.listRecentOrders(MAX_ITEMS),
        this.salesReport.execute({ mode: "daily", date: today }),
      ]);

    if (isErr(stockResult)) {
      return err(stockResult.error);
    }
    if (isErr(pendingResult)) {
      return err(pendingResult.error);
    }
    if (isErr(recentResult)) {
      return err(recentResult.error);
    }

    const todayRevenueSummary = isErr(reportResult)
      ? null
      : {
          date: today,
          net_sales: Number(reportResult.data.totals.netSales),
          transactions: Number(reportResult.data.totals.transactions),
        };

    return ok({
      updated_at: now.toISOString(),
      low_stock_count: stockResult.data.count,
      incoming_orders_count: pendingResult.data,
      today_revenue_summary: todayRevenueSummary,
      critical_items: stockResult.data.items
        .slice(0, MAX_ITEMS)
        .map((item) => ({
          id: item.variantId,
          name: formatCriticalItemName(item),
          stock: Number(item.qty),
          min_stock: Number(item.minStock),
        })),
      recent_orders: recentResult.data.slice(0, MAX_ITEMS).map((order) => ({
        id: order.id,
        order_no: order.orderNo,
        total: Number(order.total),
        status: order.status,
        created_at: order.createdAt,
      })),
    });
  }
}

function formatCriticalItemName(item: CriticalStockItem): string {
  const variantName = item.variantName.trim();
  return variantName
    ? `${item.productName} - ${variantName}`
    : item.productName;
}
