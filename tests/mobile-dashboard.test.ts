import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  GetMobileDashboardSummaryUseCase,
  type MobileDashboardCriticalStockReader,
  type MobileDashboardOrderReader,
  type MobileDashboardSalesReportReader,
} from "@/modules/mobile/application/use-cases/get-mobile-dashboard-summary.use-case";
import { GetCriticalStockSummaryUseCase } from "@/modules/inventory/application/use-cases/critical-stock.use-cases";
import type {
  CriticalStockItem,
  IStockRepository,
} from "@/modules/inventory/domain/repositories/stock.repository";
import { SupabaseStockRepository } from "@/modules/inventory/infrastructure/supabase-stock.repository";
import type { RecentOrder } from "@/modules/orders/domain/repositories/order.repository";
import { SupabaseOrderRepository } from "@/modules/orders/infrastructure/supabase-order.repository";
import type { SalesReport } from "@/modules/reporting/application/use-cases/get-sales-report.use-case";
import { User } from "@/modules/iam/domain/entities/user";
import { mobilePermissionErrorResponse } from "@/modules/mobile/presentation/auth-guard";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";
import { err, ok, type Result } from "@/shared/kernel/result";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";

const criticalItems: CriticalStockItem[] = [
  {
    variantId: "variant-1",
    productName: "Indomie Goreng",
    variantName: "",
    qty: 2,
    minStock: 5,
    status: "habis",
  },
  {
    variantId: "variant-2",
    productName: "Beras",
    variantName: "5 kg",
    qty: 1,
    minStock: 3,
    status: "menipis",
  },
];

const recentOrders: RecentOrder[] = [
  {
    id: "order-1",
    orderNo: "ORD-20261224-0001",
    total: 25000,
    status: "pending",
    createdAt: "2026-12-24T09:50:00.000Z",
  },
  {
    id: "order-2",
    orderNo: "ORD-20261224-0002",
    total: 50000,
    status: "completed",
    createdAt: "2026-12-24T09:40:00.000Z",
  },
];

function makeSalesReport(
  date: string,
  netSales: number,
  transactions: number
): SalesReport {
  return {
    mode: "daily",
    label: date,
    days: [
      {
        day: date,
        transactions,
        grossSales: netSales,
        discountTotal: 0,
        netSales,
        itemsSold: transactions,
      },
    ],
    totals: {
      transactions,
      grossSales: netSales,
      discountTotal: 0,
      netSales,
      itemsSold: transactions,
      averagePerTransaction:
        transactions > 0 ? Math.round(netSales / transactions) : 0,
    },
  };
}

function makeDeps(overrides?: {
  criticalResult?: Result<
    { count: number; items: CriticalStockItem[] },
    DomainError
  >;
  pendingResult?: Result<number, DomainError>;
  recentResult?: Result<RecentOrder[], DomainError>;
  reportResult?: Result<SalesReport, DomainError>;
}) {
  const criticalExecute = vi.fn(
    async () =>
      overrides?.criticalResult ?? ok({ count: 3, items: criticalItems })
  );
  const countPendingOrders = vi.fn(
    async () => overrides?.pendingResult ?? ok(2)
  );
  const listRecentOrders = vi.fn(
    async () => overrides?.recentResult ?? ok(recentOrders)
  );
  const reportExecute = vi.fn(async () => {
    return (
      overrides?.reportResult ?? ok(makeSalesReport("2026-12-24", 1500000, 12))
    );
  });

  const criticalStock: MobileDashboardCriticalStockReader = {
    execute: criticalExecute,
  };
  const orders: MobileDashboardOrderReader = {
    countPendingOrders,
    listRecentOrders,
  };
  const salesReport: MobileDashboardSalesReportReader = {
    execute: reportExecute,
  };

  return {
    useCase: new GetMobileDashboardSummaryUseCase(
      criticalStock,
      orders,
      salesReport
    ),
    criticalExecute,
    countPendingOrders,
    listRecentOrders,
    reportExecute,
  };
}

function makeUser(permissions: string[]): User {
  return User.create(
    {
      email: "user@pos.local",
      fullName: "User",
      roleId: "role-1",
      roleName: "Role",
      permissions,
      isActive: true,
    },
    "user-1"
  );
}

describe("GetMobileDashboardSummaryUseCase", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("mengembalikan semua field sesuai kontrak dan payload kecil", async () => {
    const { useCase, criticalExecute, listRecentOrders, reportExecute } =
      makeDeps();

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.data).toEqual({
      updated_at: "2026-12-24T10:00:00.000Z",
      low_stock_count: 3,
      incoming_orders_count: 2,
      today_revenue_summary: {
        date: "2026-12-24",
        net_sales: 1500000,
        transactions: 12,
      },
      critical_items: [
        {
          id: "variant-1",
          name: "Indomie Goreng",
          stock: 2,
          min_stock: 5,
        },
        {
          id: "variant-2",
          name: "Beras - 5 kg",
          stock: 1,
          min_stock: 3,
        },
      ],
      recent_orders: [
        {
          id: "order-1",
          order_no: "ORD-20261224-0001",
          total: 25000,
          status: "pending",
          created_at: "2026-12-24T09:50:00.000Z",
        },
        {
          id: "order-2",
          order_no: "ORD-20261224-0002",
          total: 50000,
          status: "completed",
          created_at: "2026-12-24T09:40:00.000Z",
        },
      ],
    });
    expect(criticalExecute).toHaveBeenCalledWith(5);
    expect(listRecentOrders).toHaveBeenCalledWith(5);
    expect(reportExecute).toHaveBeenCalledWith({
      mode: "daily",
      date: "2026-12-24",
    });
    expect(JSON.stringify(result.data).length).toBeLessThan(10_000);
  });

  it("membatasi critical_items dan recent_orders maksimal 5", async () => {
    const manyCritical: CriticalStockItem[] = Array.from(
      { length: 7 },
      (_, i) => ({
        variantId: `variant-${i + 1}`,
        productName: `Produk ${i + 1}`,
        variantName: "",
        qty: i,
        minStock: 5,
        status: "menipis",
      })
    );
    const manyOrders: RecentOrder[] = Array.from({ length: 7 }, (_, i) => ({
      id: `order-${i + 1}`,
      orderNo: `ORD-${i + 1}`,
      total: 1000 * (i + 1),
      status: "pending",
      createdAt: `2026-12-24T0${i}:00:00.000Z`,
    }));
    const { useCase, criticalExecute, listRecentOrders } = makeDeps({
      criticalResult: ok({ count: 7, items: manyCritical }),
      recentResult: ok(manyOrders),
    });

    const result = await useCase.execute();

    expect(criticalExecute).toHaveBeenCalledWith(5);
    expect(listRecentOrders).toHaveBeenCalledWith(5);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.critical_items).toHaveLength(5);
      expect(result.data.critical_items.map((item) => item.id)).toEqual([
        "variant-1",
        "variant-2",
        "variant-3",
        "variant-4",
        "variant-5",
      ]);
      expect(result.data.recent_orders).toHaveLength(5);
      expect(result.data.recent_orders.map((order) => order.id)).toEqual([
        "order-1",
        "order-2",
        "order-3",
        "order-4",
        "order-5",
      ]);
    }
  });

  it("memakai tanggal Asia/Jakarta untuk laporan harian", async () => {
    vi.setSystemTime(new Date("2026-12-24T18:30:00.000Z"));
    const { useCase, reportExecute } = makeDeps({
      reportResult: ok(makeSalesReport("2026-12-25", 750000, 4)),
    });

    const result = await useCase.execute();

    expect(reportExecute).toHaveBeenCalledWith({
      mode: "daily",
      date: "2026-12-25",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.updated_at).toBe("2026-12-24T18:30:00.000Z");
      expect(result.data.today_revenue_summary).toEqual({
        date: "2026-12-25",
        net_sales: 750000,
        transactions: 4,
      });
    }
  });

  it("today_revenue_summary null bila laporan harian gagal", async () => {
    const { useCase } = makeDeps({
      reportResult: err(new InvariantViolationError("rpc fail")),
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.today_revenue_summary).toBeNull();
      expect(result.data.low_stock_count).toBe(3);
      expect(result.data.incoming_orders_count).toBe(2);
    }
  });

  it("meneruskan error repository low stock/orders", async () => {
    const { useCase } = makeDeps({
      pendingResult: err(new InvariantViolationError("db down")),
    });

    const result = await useCase.execute();

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(InvariantViolationError);
    }
  });
});

describe("GetCriticalStockSummaryUseCase", () => {
  function makeStockRepo(overrides?: Partial<IStockRepository>) {
    const countCriticalStock = vi.fn(async () => ok(3));
    const listCriticalStockItems = vi.fn(async () => ok(criticalItems));
    const repository: IStockRepository = {
      getByVariantId: async () => ok(null),
      listOverview: async () =>
        ok({ items: [], total: 0, page: 1, pageSize: 20 }),
      getOverviewByVariantId: async () => ok(null),
      adjustStock: async () => {
        throw new InvariantViolationError("not used");
      },
      countLowStock: async () => ok(0),
      countCriticalStock,
      listCriticalStockItems,
      listAllCriticalStock: async () => ok(criticalItems),
      countExpiringBatches: async () => ok(0),
      listExpiringBatches: async () =>
        ok({ items: [], total: 0, page: 1, pageSize: 20 }),
      listBatchesByVariant: async () => ok([]),
      ...overrides,
    };
    return { repository, countCriticalStock, listCriticalStockItems };
  }

  it("menggabungkan jumlah dan item stok kritis", async () => {
    const { repository } = makeStockRepo();
    const useCase = new GetCriticalStockSummaryUseCase(repository);

    const result = await useCase.execute(5);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ count: 3, items: criticalItems });
    }
  });

  it("meneruskan error repository", async () => {
    const { repository } = makeStockRepo({
      countCriticalStock: async () =>
        err(new InvariantViolationError("db down")),
    });
    const useCase = new GetCriticalStockSummaryUseCase(repository);

    const result = await useCase.execute();

    expect(result.success).toBe(false);
  });
});

describe("SupabaseStockRepository critical stock", () => {
  it("countCriticalStock memfilter track_stock=true dan status menipis/habis", async () => {
    const inMock = vi.fn().mockResolvedValue({ count: 4, error: null });
    const eqMock = vi.fn(() => ({ in: inMock }));
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    const from = vi.fn(() => ({ select: selectMock }));
    const repository = new SupabaseStockRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.countCriticalStock();

    expect(result).toEqual(ok(4));
    expect(from).toHaveBeenCalledWith("stock_overview");
    expect(selectMock).toHaveBeenCalledWith("variant_id", {
      count: "exact",
      head: true,
    });
    expect(eqMock).toHaveBeenCalledWith("track_stock", true);
    expect(inMock).toHaveBeenCalledWith("status", ["menipis", "habis"]);
  });

  it("listCriticalStockItems memfilter track_stock=true, urut habis lalu menipis lalu nama", async () => {
    const habisRow = {
      variant_id: "v-habis",
      product_name: "Indomie",
      variant_name: "Goreng",
      qty: "2",
      min_stock: "5",
      status: "habis",
      unit_name: "Piece",
      unit_short_name: "pcs",
    };
    const menipisRow = {
      variant_id: "v-menipis",
      product_name: "Beras",
      variant_name: null,
      qty: 4,
      min_stock: 10,
      status: "menipis",
      unit_name: "Kilogram",
      unit_short_name: "kg",
    };
    const builders: {
      filters: Record<string, unknown>;
      order: ReturnType<typeof vi.fn>;
      limit: ReturnType<typeof vi.fn>;
    }[] = [];

    const from = vi.fn(() => {
      const filters: Record<string, unknown> = {};
      const limit = vi.fn(async () => ({
        data: filters.status === "habis" ? [habisRow, habisRow] : [menipisRow],
        error: null,
      }));
      const order = vi.fn(() => ({ limit }));
      const builder = {
        select: vi.fn(() => builder),
        eq: vi.fn((col: string, val: unknown) => {
          filters[col] = val;
          return builder;
        }),
        order,
      };
      builders.push({ filters, order, limit });
      return builder;
    });
    const repository = new SupabaseStockRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.listCriticalStockItems(3);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual([
        {
          variantId: "v-habis",
          productName: "Indomie",
          variantName: "Goreng",
          qty: 2,
          minStock: 5,
          status: "habis",
          unitName: "Piece",
          unitShortName: "pcs",
        },
        {
          variantId: "v-habis",
          productName: "Indomie",
          variantName: "Goreng",
          qty: 2,
          minStock: 5,
          status: "habis",
          unitName: "Piece",
          unitShortName: "pcs",
        },
        {
          variantId: "v-menipis",
          productName: "Beras",
          variantName: "",
          qty: 4,
          minStock: 10,
          status: "menipis",
          unitName: "Kilogram",
          unitShortName: "kg",
        },
      ]);
    }
    expect(builders).toHaveLength(2);
    expect(builders.map((b) => b.filters)).toEqual([
      { track_stock: true, status: "habis" },
      { track_stock: true, status: "menipis" },
    ]);
    for (const builder of builders) {
      expect(builder.order).toHaveBeenCalledWith("product_name", {
        ascending: true,
      });
      expect(builder.limit).toHaveBeenCalledWith(3);
    }
  });
});

describe("SupabaseOrderRepository dashboard queries", () => {
  it("countPendingOrders menghitung hanya status pending", async () => {
    const eqMock = vi.fn().mockResolvedValue({ count: 2, error: null });
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    const from = vi.fn(() => ({ select: selectMock }));
    const repository = new SupabaseOrderRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.countPendingOrders();

    expect(result).toEqual(ok(2));
    expect(from).toHaveBeenCalledWith("orders");
    expect(selectMock).toHaveBeenCalledWith("id", {
      count: "exact",
      head: true,
    });
    expect(eqMock).toHaveBeenCalledWith("status", "pending");
  });

  it("listRecentOrders mengambil field ringkas tanpa items, urut terbaru", async () => {
    const rows = [
      {
        id: "order-1",
        order_no: "ORD-20261224-0001",
        total: "25000.00",
        status: "pending",
        created_at: "2026-12-24T09:50:00.000Z",
      },
    ];
    const limitMock = vi.fn().mockResolvedValue({ data: rows, error: null });
    const orderMock = vi.fn(() => ({ limit: limitMock }));
    const selectMock = vi.fn(() => ({ order: orderMock }));
    const from = vi.fn(() => ({ select: selectMock }));
    const repository = new SupabaseOrderRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.listRecentOrders(5);

    expect(from).toHaveBeenCalledWith("orders");
    expect(selectMock).toHaveBeenCalledWith(
      "id, order_no, total, status, created_at"
    );
    expect(orderMock).toHaveBeenCalledWith("created_at", {
      ascending: false,
    });
    expect(limitMock).toHaveBeenCalledWith(5);
    expect(result).toEqual(
      ok([
        {
          id: "order-1",
          orderNo: "ORD-20261224-0001",
          total: 25000,
          status: "pending",
          createdAt: "2026-12-24T09:50:00.000Z",
        },
      ])
    );
  });
});

describe("Permission report.view dashboard mobile", () => {
  it("user tanpa report.view mendapat 403", async () => {
    const response = mobilePermissionErrorResponse(
      makeUser(["order.manage"]),
      "report.view"
    );

    expect(response).not.toBeNull();
    expect(response?.status).toBe(403);
    const body = (await response?.json()) as { message: string; code?: string };
    expect(body.message).toBeTruthy();
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("user dengan report.view diizinkan", () => {
    expect(
      mobilePermissionErrorResponse(makeUser(["report.view"]), "report.view")
    ).toBeNull();
  });
});
