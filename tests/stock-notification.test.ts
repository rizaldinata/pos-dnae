import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const containerMocks = vi.hoisted(() => ({
  getAppContainer: vi.fn(),
}));

vi.mock("@/di/container", () => ({
  getAppContainer: containerMocks.getAppContainer,
}));

import {
  ScanCriticalStockUseCase,
  type CriticalStockReader,
} from "@/modules/notifications/application/use-cases/scan-critical-stock.use-case";
import type { IPushSender } from "@/modules/notifications/application/ports/push-sender.port";
import type { IDeviceTokenRepository } from "@/modules/notifications/domain/repositories/device-token.repository";
import type {
  CreatePendingNotificationInput,
  INotificationLogRepository,
} from "@/modules/notifications/domain/repositories/notification-log.repository";
import type { IStockAlertStateRepository } from "@/modules/notifications/domain/repositories/stock-alert-state.repository";
import { PushNotConfiguredError } from "@/modules/notifications/domain/errors";
import type { StockAlertState } from "@/modules/notifications/domain/entities/stock-alert-state";
import type { DeviceTokenRecipient } from "@/modules/notifications/domain/entities/device-token";
import type { CriticalStockItem } from "@/modules/inventory/domain/repositories/stock.repository";
import { SupabaseStockRepository } from "@/modules/inventory/infrastructure/supabase-stock.repository";
import { notifyCriticalStockSafely } from "@/modules/notifications/presentation/notify-critical-stock";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";
import { err, ok, type Result } from "@/shared/kernel/result";
import type { AppContainer } from "@/di/container";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";
import type { PlacedOrder } from "@/modules/orders/domain/entities/order";
import { POST } from "@/app/api/storefront/orders/route";

const RECIPIENTS: DeviceTokenRecipient[] = [
  { userId: "user-owner", fcmToken: "tok-owner-1" },
  { userId: "user-gudang", fcmToken: "tok-gudang-1" },
];

function lowItem(
  overrides: Partial<CriticalStockItem> = {}
): CriticalStockItem {
  return {
    variantId: "variant-1",
    productName: "Indomie Goreng",
    variantName: "",
    qty: 2,
    minStock: 5,
    status: "menipis",
    ...overrides,
  };
}

function makeReader(items: CriticalStockItem[]) {
  const listAllCriticalStock = vi.fn(async () =>
    ok(items as CriticalStockItem[])
  );
  const reader: CriticalStockReader = { listAllCriticalStock };
  return {
    reader,
    listAllCriticalStock,
    setItems: (next: CriticalStockItem[]) =>
      items.splice(0, items.length, ...next),
  };
}

function makeStockAlertStates() {
  const states = new Map<string, StockAlertState>();

  const getOrCreate = vi.fn(
    async (
      variantId: string
    ): Promise<Result<StockAlertState, DomainError>> => {
      const existing = states.get(variantId);
      if (existing) {
        return ok({ ...existing });
      }
      const created: StockAlertState = {
        variantId,
        isLow: false,
        episode: 0,
        updatedAt: "2026-12-24T10:00:00.000Z",
      };
      states.set(variantId, created);
      return ok({ ...created });
    }
  );

  const nextEpisode = vi.fn(
    async (variantId: string): Promise<Result<number, DomainError>> => {
      const current = states.get(variantId) ?? {
        variantId,
        isLow: false,
        episode: 0,
        updatedAt: "2026-12-24T10:00:00.000Z",
      };
      const next = current.episode + 1;
      states.set(variantId, { ...current, episode: next });
      return ok(next);
    }
  );

  const setLow = vi.fn(
    async (
      variantId: string,
      episode: number
    ): Promise<Result<void, DomainError>> => {
      const current = states.get(variantId) ?? {
        variantId,
        isLow: false,
        episode: 0,
        updatedAt: "2026-12-24T10:00:00.000Z",
      };
      states.set(variantId, { ...current, isLow: true, episode });
      return ok(undefined);
    }
  );

  const setNormal = vi.fn(
    async (variantId: string): Promise<Result<void, DomainError>> => {
      const current = states.get(variantId);
      if (current) {
        states.set(variantId, { ...current, isLow: false });
      }
      return ok(undefined);
    }
  );

  const listLowStates = vi.fn(
    async (): Promise<Result<StockAlertState[], DomainError>> =>
      ok([...states.values()].filter((state) => state.isLow))
  );

  const repository: IStockAlertStateRepository = {
    listLowStates,
    getOrCreate,
    nextEpisode,
    setLow,
    setNormal,
  };

  return {
    repository,
    states,
    listLowStates,
    getOrCreate,
    nextEpisode,
    setLow,
    setNormal,
  };
}

interface StoredLog {
  id: string;
  input: CreatePendingNotificationInput;
  status: "pending" | "sent" | "failed" | "skipped";
  error: string | null;
  sentAt: string | null;
}

function makeNotificationLogRepository(options?: {
  throwForDedupeKey?: string;
}) {
  const byDedupeKey = new Map<string, StoredLog>();
  const byId = new Map<string, StoredLog>();
  let counter = 0;

  const createPending = vi.fn(
    async (
      input: CreatePendingNotificationInput
    ): Promise<Result<{ id: string } | null, DomainError>> => {
      if (options?.throwForDedupeKey === input.dedupeKey) {
        throw new Error("db error");
      }
      if (byDedupeKey.has(input.dedupeKey)) {
        return ok(null);
      }
      counter += 1;
      const log: StoredLog = {
        id: `log-${counter}`,
        input,
        status: "pending",
        error: null,
        sentAt: null,
      };
      byDedupeKey.set(input.dedupeKey, log);
      byId.set(log.id, log);
      return ok({ id: log.id });
    }
  );

  const markSent = vi.fn(
    async (id: string): Promise<Result<void, DomainError>> => {
      const log = byId.get(id);
      if (log) {
        log.status = "sent";
        log.error = null;
        log.sentAt = "2026-12-24T10:00:00.000Z";
      }
      return ok(undefined);
    }
  );
  const markFailed = vi.fn(
    async (id: string, error: string): Promise<Result<void, DomainError>> => {
      const log = byId.get(id);
      if (log) {
        log.status = "failed";
        log.error = error;
      }
      return ok(undefined);
    }
  );
  const markSkipped = vi.fn(
    async (id: string, reason?: string): Promise<Result<void, DomainError>> => {
      const log = byId.get(id);
      if (log) {
        log.status = "skipped";
        log.error = reason ?? null;
      }
      return ok(undefined);
    }
  );

  const repository: INotificationLogRepository = {
    createPending,
    markSent,
    markFailed,
    markSkipped,
  };

  return {
    repository,
    byDedupeKey,
    createPending,
    markSent,
    markFailed,
    markSkipped,
  };
}

function makeDeviceTokenRepository(options?: {
  recipients?: DeviceTokenRecipient[];
}) {
  const findActiveTokensByPermission = vi.fn(async () =>
    ok(options?.recipients ?? RECIPIENTS)
  );
  const deactivateTokens = vi.fn(async () => ok(undefined));
  const repository: IDeviceTokenRepository = {
    upsertForUser: vi.fn(async () => {
      throw new Error("tidak dipakai");
    }),
    deactivateForUser: vi.fn(async () => ok(undefined)),
    deactivateAllForUser: vi.fn(async () => ok(undefined)),
    findActiveTokensByPermission,
    deactivateTokens,
  };
  return { repository, findActiveTokensByPermission, deactivateTokens };
}

function makePushSender(sendToTokens: IPushSender["sendToTokens"]): {
  sender: IPushSender;
  sendToTokens: ReturnType<typeof vi.fn>;
} {
  const mock = vi.fn(sendToTokens);
  return { sender: { sendToTokens: mock }, sendToTokens: mock };
}

function setup(options?: {
  items?: CriticalStockItem[];
  recipients?: DeviceTokenRecipient[];
  throwForDedupeKey?: string;
  sendToTokens?: IPushSender["sendToTokens"];
}) {
  const reader = makeReader(options?.items ?? [lowItem()]);
  const states = makeStockAlertStates();
  const logs = makeNotificationLogRepository({
    throwForDedupeKey: options?.throwForDedupeKey,
  });
  const devices = makeDeviceTokenRepository({
    recipients: options?.recipients,
  });
  const push = makePushSender(
    options?.sendToTokens ??
      (async () => ok({ sent: 2, invalidTokens: [], failed: 0 }))
  );
  const useCase = new ScanCriticalStockUseCase(
    reader.reader,
    states.repository,
    logs.repository,
    devices.repository,
    push.sender
  );
  return { useCase, reader, states, logs, devices, push };
}

describe("ScanCriticalStockUseCase", () => {
  it("varian aman menjadi kritis mengirim sekali dengan payload valid, log sent, state episode 1", async () => {
    const { useCase, reader, states, logs, devices, push } = setup();

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(reader.listAllCriticalStock).toHaveBeenCalledTimes(1);
    expect(devices.findActiveTokensByPermission).toHaveBeenCalledWith(
      "stock.manage"
    );
    expect(push.sendToTokens).toHaveBeenCalledTimes(1);
    expect(push.sendToTokens).toHaveBeenCalledWith(
      ["tok-owner-1", "tok-gudang-1"],
      {
        title: "Peringatan Stok Menipis",
        body: "Indomie Goreng tersisa 2 pcs",
        data: {
          type: "stock_low",
          variant_id: "variant-1",
          name: "Indomie Goreng",
          stock: "2",
          min_stock: "5",
          status: "menipis",
        },
      }
    );
    const [, message] = push.sendToTokens.mock.calls[0] as [
      string[],
      { data: Record<string, unknown> },
    ];
    expect(
      Object.values(message.data).every((value) => typeof value === "string")
    ).toBe(true);

    expect(states.states.get("variant-1")).toMatchObject({
      isLow: true,
      episode: 1,
    });
    const log = logs.byDedupeKey.get("stock_low:variant-1:1");
    expect(log?.input.type).toBe("stock_low");
    expect(log?.input.refId).toBe("variant-1");
    expect(log?.status).toBe("sent");
    expect(logs.markSent).toHaveBeenCalledWith("log-1");
  });

  it("scan berikutnya saat masih kritis tidak mengirim ulang", async () => {
    const { useCase, reader, states, devices, push } = setup();
    await useCase.execute();
    expect(push.sendToTokens).toHaveBeenCalledTimes(1);

    reader.setItems([lowItem({ qty: 1, status: "habis" })]);
    const second = await useCase.execute();

    expect(second.success).toBe(true);
    expect(push.sendToTokens).toHaveBeenCalledTimes(1);
    expect(devices.findActiveTokensByPermission).toHaveBeenCalledTimes(1);
    expect(states.states.get("variant-1")).toMatchObject({
      isLow: true,
      episode: 1,
    });
  });

  it("stok pulih men-set is_low=false lalu kritis lagi mengirim episode 2 dengan dedupe key baru", async () => {
    const { useCase, reader, states, logs, push } = setup();
    await useCase.execute();

    reader.setItems([]);
    const recovered = await useCase.execute();
    expect(recovered.success).toBe(true);
    expect(states.setNormal).toHaveBeenCalledWith("variant-1");
    expect(states.states.get("variant-1")).toMatchObject({
      isLow: false,
      episode: 1,
    });
    expect(push.sendToTokens).toHaveBeenCalledTimes(1);

    reader.setItems([lowItem({ qty: 1, status: "habis" })]);
    const again = await useCase.execute();

    expect(again.success).toBe(true);
    expect(states.states.get("variant-1")).toMatchObject({
      isLow: true,
      episode: 2,
    });
    expect(push.sendToTokens).toHaveBeenCalledTimes(2);
    expect(logs.byDedupeKey.has("stock_low:variant-1:1")).toBe(true);
    expect(logs.byDedupeKey.get("stock_low:variant-1:2")?.status).toBe("sent");
  });

  it("bundle kritis dari komponen ikut mengirim dengan nama produk - varian", async () => {
    const { useCase, push } = setup({
      items: [
        lowItem({
          variantId: "variant-bundle",
          productName: "Paket Hemat",
          variantName: "Reguler",
          qty: 1,
          minStock: 2,
          status: "menipis",
        }),
      ],
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(push.sendToTokens).toHaveBeenCalledWith(expect.any(Array), {
      title: "Peringatan Stok Menipis",
      body: "Paket Hemat - Reguler tersisa 1 pcs",
      data: {
        type: "stock_low",
        variant_id: "variant-bundle",
        name: "Paket Hemat - Reguler",
        stock: "1",
        min_stock: "2",
        status: "menipis",
      },
    });
  });

  it("memakai satuan produk pada body notifikasi", async () => {
    const { useCase, push } = setup({
      items: [
        lowItem({
          variantId: "variant-beras",
          productName: "Beras",
          variantName: "Premium",
          qty: 2.5,
          minStock: 5,
          unitShortName: "kg",
        }),
      ],
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(push.sendToTokens).toHaveBeenCalledWith(expect.any(Array), {
      title: "Peringatan Stok Menipis",
      body: "Beras - Premium tersisa 2,5 kg",
      data: {
        type: "stock_low",
        variant_id: "variant-beras",
        name: "Beras - Premium",
        stock: "2.5",
        min_stock: "5",
        status: "menipis",
      },
    });
  });

  it("env FCM kosong menandai log skipped dan use case tetap ok", async () => {
    const { useCase, logs, states } = setup({
      sendToTokens: async () => err(new PushNotConfiguredError()),
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(logs.markSkipped).toHaveBeenCalledWith(
      "log-1",
      "PUSH_NOT_CONFIGURED"
    );
    expect(logs.byDedupeKey.get("stock_low:variant-1:1")?.status).toBe(
      "skipped"
    );
    expect(states.states.get("variant-1")?.isLow).toBe(true);
  });

  it("FCM gagal menandai log failed tanpa throw", async () => {
    const { useCase, logs } = setup({
      sendToTokens: async () =>
        err(new InvariantViolationError("Gagal mengirim notifikasi push")),
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(logs.markFailed).toHaveBeenCalledWith(
      "log-1",
      "Gagal mengirim notifikasi push"
    );
    expect(logs.byDedupeKey.get("stock_low:variant-1:1")?.status).toBe(
      "failed"
    );
  });

  it("push sender melempar exception tidak diteruskan ke pemanggil", async () => {
    const { useCase, logs } = setup({
      sendToTokens: async () => {
        throw new Error("network error");
      },
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(logs.markFailed).toHaveBeenCalledWith(
      "log-1",
      "FCM_DELIVERY_FAILED"
    );
  });

  it("tidak ada penerima menandai log skipped NO_RECIPIENTS", async () => {
    const { useCase, logs, push } = setup({ recipients: [] });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(push.sendToTokens).not.toHaveBeenCalled();
    expect(logs.markSkipped).toHaveBeenCalledWith("log-1", "NO_RECIPIENTS");
  });

  it("token invalid dinonaktifkan dan log tetap sent", async () => {
    const { useCase, devices, logs } = setup({
      sendToTokens: async () =>
        ok({ sent: 1, invalidTokens: ["tok-rusak"], failed: 1 }),
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(devices.deactivateTokens).toHaveBeenCalledWith(["tok-rusak"]);
    expect(logs.byDedupeKey.get("stock_low:variant-1:1")?.status).toBe("sent");
  });

  it("beberapa varian kritis diproses semua dan error satu tidak menghentikan lainnya", async () => {
    const items = [
      lowItem({ variantId: "variant-1", productName: "Indomie" }),
      lowItem({
        variantId: "variant-2",
        productName: "Beras",
        qty: 4,
        minStock: 10,
      }),
    ];
    const { useCase, logs, push } = setup({
      items,
      throwForDedupeKey: "stock_low:variant-1:1",
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(push.sendToTokens).toHaveBeenCalledTimes(1);
    expect(push.sendToTokens).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({
        body: "Beras tersisa 4 pcs",
        data: expect.objectContaining({ variant_id: "variant-2" }),
      })
    );
    expect(logs.byDedupeKey.has("stock_low:variant-1:1")).toBe(false);
    expect(logs.byDedupeKey.get("stock_low:variant-2:1")?.status).toBe("sent");
  });

  it("status normal dari reader diabaikan dan tidak pernah dikirim", async () => {
    const { useCase, push, states } = setup({
      items: [lowItem({ status: "normal" })],
    });

    const result = await useCase.execute();

    expect(result.success).toBe(true);
    expect(push.sendToTokens).not.toHaveBeenCalled();
    expect(states.getOrCreate).not.toHaveBeenCalled();
  });
});

describe("SupabaseStockRepository.listAllCriticalStock", () => {
  it("memfilter track_stock=true dan status menipis/habis tanpa limit kecil", async () => {
    const eq = vi.fn();
    const inFilter = vi.fn();
    const order = vi.fn();
    const limit = vi.fn(async () => ({
      data: [
        {
          variant_id: "v-habis",
          product_name: "Indomie",
          variant_name: "Goreng",
          qty: "0",
          min_stock: "5",
          status: "habis",
          unit_name: "Piece",
          unit_short_name: "pcs",
        },
        {
          variant_id: "v-menipis",
          product_name: "Beras",
          variant_name: null,
          qty: 4,
          min_stock: 10,
          status: "menipis",
          unit_name: "Kilogram",
          unit_short_name: "kg",
        },
      ],
      error: null,
    }));
    const builder = {
      select: vi.fn(() => builder),
      eq,
      in: inFilter,
      order,
      limit,
    };
    eq.mockReturnValue(builder);
    inFilter.mockReturnValue(builder);
    order.mockReturnValue(builder);
    const from = vi.fn(() => builder);
    const repository = new SupabaseStockRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.listAllCriticalStock();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual([
        {
          variantId: "v-habis",
          productName: "Indomie",
          variantName: "Goreng",
          qty: 0,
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
    expect(from).toHaveBeenCalledWith("stock_overview");
    expect(eq).toHaveBeenCalledWith("track_stock", true);
    expect(inFilter).toHaveBeenCalledWith("status", ["menipis", "habis"]);
    expect(order).toHaveBeenCalledWith("product_name", { ascending: true });
    expect(limit).toHaveBeenCalledWith(1000);
  });

  it("meneruskan error database sebagai Result error", async () => {
    const builder = {
      select: vi.fn(() => builder),
      eq: vi.fn(() => builder),
      in: vi.fn(() => builder),
      order: vi.fn(() => builder),
      limit: vi.fn(async () => ({
        data: null,
        error: { message: "db down" },
      })),
    };
    const repository = new SupabaseStockRepository({
      from: vi.fn(() => builder),
    } as unknown as SupabaseClient<Database>);

    const result = await repository.listAllCriticalStock();

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(InvariantViolationError);
    }
  });
});

describe("notifyCriticalStockSafely", () => {
  it("menelan exception dari scan dan tidak melempar", async () => {
    const execute = vi.fn(async () => {
      throw new Error("scan down");
    });
    const container = {
      notifications: { scanCriticalStock: { execute } },
    } as unknown as AppContainer;

    await expect(notifyCriticalStockSafely(container)).resolves.toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/storefront/orders critical stock hook", () => {
  const placed: PlacedOrder = {
    id: "10000000-0000-4000-8000-000000000001",
    orderNo: "ORD-20261224-0001",
    subtotal: 25000,
    shippingCost: 0,
    total: 25000,
    createdAt: "2026-12-24T10:00:00.000Z",
  };

  afterEach(() => {
    containerMocks.getAppContainer.mockReset();
  });

  function mockContainer(options?: { scanReject?: boolean }) {
    const notifyNewOrderExecute = vi.fn(async () => ok(undefined));
    const scanExecute = options?.scanReject
      ? vi.fn(async () => {
          throw new Error("scan down");
        })
      : vi.fn(async () => ok(undefined));
    containerMocks.getAppContainer.mockResolvedValue({
      orders: {
        placeOrder: { execute: vi.fn(async () => ok(placed)) },
      },
      notifications: {
        notifyNewOrder: { execute: notifyNewOrderExecute },
        scanCriticalStock: { execute: scanExecute },
      },
    });
    return { notifyNewOrderExecute, scanExecute };
  }

  function makeRequest() {
    return new Request("http://localhost/api/storefront/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customerName: "Budi" }),
    });
  }

  it("memanggil scan critical stock setelah order sukses", async () => {
    const { notifyNewOrderExecute, scanExecute } = mockContainer();

    const response = await POST(makeRequest());

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      orderNo: placed.orderNo,
      subtotal: placed.subtotal,
      shippingCost: placed.shippingCost,
      total: placed.total,
      createdAt: placed.createdAt,
    });
    expect(notifyNewOrderExecute).toHaveBeenCalledTimes(1);
    expect(scanExecute).toHaveBeenCalledTimes(1);
  });

  it("scan gagal tidak mengubah respons sukses order", async () => {
    mockContainer({ scanReject: true });

    const response = await POST(makeRequest());

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      orderNo: placed.orderNo,
      subtotal: placed.subtotal,
      shippingCost: placed.shippingCost,
      total: placed.total,
      createdAt: placed.createdAt,
    });
  });
});
