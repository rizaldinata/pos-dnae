import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GetMobileStockWidgetUseCase } from "@/modules/mobile/application/use-cases/get-mobile-stock-widget.use-case";
import type {
  MobileStockWidgetReader,
  MobileStockWidgetRow,
} from "@/modules/mobile/application/ports/mobile-stock-widget.port";
import { SupabaseMobileStockWidgetRepository } from "@/modules/mobile/infrastructure/supabase-mobile-stock-widget.repository";
import { User } from "@/modules/iam/domain/entities/user";
import { mobilePermissionErrorResponse } from "@/modules/mobile/presentation/auth-guard";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";
import { err, ok, type Result } from "@/shared/kernel/result";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";

const rows: MobileStockWidgetRow[] = [
  {
    variantId: "variant-beras",
    productId: "product-beras",
    productName: "Beras",
    variantName: "5 kg",
    sku: "BRS-5",
    qty: 1,
    minStock: 3,
    trackStock: true,
    status: "menipis",
  },
  {
    variantId: "variant-indomie",
    productId: "product-indomie",
    productName: "Indomie",
    variantName: "",
    sku: "IMI-01",
    qty: 2,
    minStock: 5,
    trackStock: true,
    status: "habis",
  },
  {
    variantId: "variant-jasa",
    productId: "product-jasa",
    productName: "Jasa Rakit",
    variantName: "Layanan",
    sku: "JSA-01",
    qty: 0,
    minStock: 0,
    trackStock: false,
    status: "habis",
  },
  {
    variantId: "variant-gula",
    productId: "product-gula",
    productName: "Gula",
    variantName: "1 kg",
    sku: "GLA-1",
    qty: 20,
    minStock: 5,
    trackStock: true,
    status: "normal",
  },
];

function makeReader(
  result: Result<MobileStockWidgetRow[], DomainError> = ok(rows)
) {
  const listAll = vi.fn(async () => result);
  const reader: MobileStockWidgetReader = { listAll };
  return { reader, listAll };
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

describe("GetMobileStockWidgetUseCase", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T08:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("mengirim semua varian urut nama produk lalu varian", async () => {
    const { reader, listAll } = makeReader();
    const useCase = new GetMobileStockWidgetUseCase(reader);

    const result = await useCase.execute();

    expect(listAll).toHaveBeenCalledOnce();
    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.data.updated_at).toBe("2026-12-25T08:00:00.000Z");
    expect(result.data.total).toBe(4);
    expect(result.data.items.map((item) => item.name)).toEqual([
      "Beras - 5 kg",
      "Gula - 1 kg",
      "Indomie",
      "Jasa Rakit - Layanan",
    ]);
  });

  it("memetakan stok, min_stock, dan status untuk pewarnaan widget", async () => {
    const { reader } = makeReader();
    const useCase = new GetMobileStockWidgetUseCase(reader);

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    const byId = Object.fromEntries(
      result.data.items.map((item) => [item.id, item])
    );
    expect(byId["variant-beras"]).toMatchObject({
      product_name: "Beras",
      variant_name: "5 kg",
      stock: 1,
      min_stock: 3,
      status: "menipis",
      track_stock: true,
    });
    expect(byId["variant-gula"]).toMatchObject({
      stock: 20,
      status: "normal",
    });
    // Varian tanpa pelacakan stok tidak boleh diwarnai menipis/habis.
    expect(byId["variant-jasa"]).toMatchObject({
      stock: 0,
      status: null,
      track_stock: false,
    });
  });

  it("tidak memotong jumlah item (semua varian dikirim)", async () => {
    const many: MobileStockWidgetRow[] = Array.from(
      { length: 250 },
      (_, index) => ({
        variantId: `variant-${index}`,
        productId: "product-1",
        productName: "Produk",
        variantName: `Varian ${String(index).padStart(3, "0")}`,
        sku: `SKU-${index}`,
        qty: index,
        minStock: 5,
        trackStock: true,
        status: "normal",
      })
    );
    const { reader } = makeReader(ok(many));
    const useCase = new GetMobileStockWidgetUseCase(reader);

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.total).toBe(250);
      expect(result.data.items).toHaveLength(250);
    }
  });

  it("meneruskan error repository", async () => {
    const { reader } = makeReader(err(new InvariantViolationError("db down")));
    const useCase = new GetMobileStockWidgetUseCase(reader);

    const result = await useCase.execute();

    expect(result.success).toBe(false);
  });
});

describe("SupabaseMobileStockWidgetRepository", () => {
  function makeRow(index: number) {
    return {
      variant_id: `variant-${index}`,
      product_id: "product-1",
      product_name: "Produk",
      variant_name: `Varian ${index}`,
      sku: `SKU-${index}`,
      min_stock: "5",
      track_stock: true,
      qty: String(index),
      status: "menipis",
    };
  }

  it("mengambil semua halaman stock_overview dan memetakan tipe data", async () => {
    const pageOne = Array.from({ length: 1000 }, (_, index) => makeRow(index));
    const pageTwo = [makeRow(1000), makeRow(1001)];
    const range = vi.fn(async (from: number) => ({
      data: from === 0 ? pageOne : pageTwo,
      error: null,
    }));
    const builder = {
      order: vi.fn(() => builder),
      range,
    };
    const select = vi.fn(() => builder);
    const from = vi.fn(() => ({ select }));
    const repository = new SupabaseMobileStockWidgetRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.listAll();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toHaveLength(1002);
      expect(result.data[1]).toEqual({
        variantId: "variant-1",
        productId: "product-1",
        productName: "Produk",
        variantName: "Varian 1",
        sku: "SKU-1",
        qty: 1,
        minStock: 5,
        trackStock: true,
        status: "menipis",
      });
    }
    expect(from).toHaveBeenCalledWith("stock_overview");
    expect(builder.order).toHaveBeenNthCalledWith(1, "product_name", {
      ascending: true,
    });
    expect(builder.order).toHaveBeenNthCalledWith(2, "variant_name", {
      ascending: true,
    });
    expect(builder.order).toHaveBeenNthCalledWith(3, "sku", {
      ascending: true,
    });
    expect(range).toHaveBeenNthCalledWith(1, 0, 999);
    expect(range).toHaveBeenNthCalledWith(2, 1000, 1999);
  });

  it("meneruskan error database", async () => {
    const range = vi.fn(async () => ({
      data: null,
      error: { message: "boom" },
    }));
    const builder = {
      order: vi.fn(() => builder),
      range,
    };
    const select = vi.fn(() => builder);
    const from = vi.fn(() => ({ select }));
    const repository = new SupabaseMobileStockWidgetRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.listAll();

    expect(result.success).toBe(false);
  });
});

describe("Permission stock.manage widget stok mobile", () => {
  it("user tanpa stock.manage mendapat 403", () => {
    const response = mobilePermissionErrorResponse(
      makeUser(["order.manage"]),
      "stock.manage"
    );

    expect(response?.status).toBe(403);
  });

  it("user dengan stock.manage diizinkan", () => {
    const response = mobilePermissionErrorResponse(
      makeUser(["stock.manage"]),
      "stock.manage"
    );

    expect(response).toBeNull();
  });
});
