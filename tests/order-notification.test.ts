import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const containerMocks = vi.hoisted(() => ({
  getAppContainer: vi.fn(),
}));

vi.mock("@/di/container", () => ({
  getAppContainer: containerMocks.getAppContainer,
}));

import { NotifyNewOrderUseCase } from "@/modules/notifications/application/use-cases/notify-new-order.use-case";
import type { IPushSender } from "@/modules/notifications/application/ports/push-sender.port";
import type { IDeviceTokenRepository } from "@/modules/notifications/domain/repositories/device-token.repository";
import type {
  CreatePendingNotificationInput,
  INotificationLogRepository,
} from "@/modules/notifications/domain/repositories/notification-log.repository";
import { PushNotConfiguredError } from "@/modules/notifications/domain/errors";
import type { DeviceTokenRecipient } from "@/modules/notifications/domain/entities/device-token";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";
import { err, ok, type Result } from "@/shared/kernel/result";
import type { PlacedOrder } from "@/modules/orders/domain/entities/order";
import { POST } from "@/app/api/storefront/orders/route";

const ORDER_ID = "10000000-0000-4000-8000-000000000001";
const ORDER_NO = "ORD-20261224-0001";
const TOTAL = 25000;

const RECIPIENTS: DeviceTokenRecipient[] = [
  { userId: "user-owner", fcmToken: "tok-owner-1" },
  { userId: "user-kasir", fcmToken: "tok-kasir-1" },
];

function makeDeviceTokenRepository(options?: {
  recipients?: DeviceTokenRecipient[];
  recipientsResult?: Result<DeviceTokenRecipient[], DomainError>;
  deactivateTokensResult?: Result<void, DomainError>;
}) {
  const findActiveTokensByPermission = vi.fn(
    async () =>
      options?.recipientsResult ?? ok(options?.recipients ?? RECIPIENTS)
  );
  const deactivateTokens = vi.fn(
    async () => options?.deactivateTokensResult ?? ok(undefined)
  );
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

interface StoredLog {
  id: string;
  input: CreatePendingNotificationInput;
  status: "pending" | "sent" | "failed" | "skipped";
  error: string | null;
  sentAt: string | null;
}

function makeNotificationLogRepository() {
  const byDedupeKey = new Map<string, StoredLog>();
  const byId = new Map<string, StoredLog>();
  let counter = 0;

  const createPending = vi.fn(
    async (
      input: CreatePendingNotificationInput
    ): Promise<Result<{ id: string } | null, DomainError>> => {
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
    createPending,
    markSent,
    markFailed,
    markSkipped,
    byDedupeKey,
    byId,
  };
}

function makePushSender(sendToTokens: IPushSender["sendToTokens"]): {
  sender: IPushSender;
  sendToTokens: ReturnType<typeof vi.fn>;
} {
  const mock = vi.fn(sendToTokens);
  return { sender: { sendToTokens: mock }, sendToTokens: mock };
}

describe("NotifyNewOrderUseCase", () => {
  it("order baru mengirim ke token order.manage dengan payload string valid dan log sent", async () => {
    const deviceTokens = makeDeviceTokenRepository();
    const logs = makeNotificationLogRepository();
    const { sender, sendToTokens } = makePushSender(async () =>
      ok({ sent: 2, invalidTokens: [], failed: 0 })
    );
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );

    const result = await useCase.execute({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });

    expect(result.success).toBe(true);
    expect(deviceTokens.findActiveTokensByPermission).toHaveBeenCalledWith(
      "order.manage"
    );
    expect(sendToTokens).toHaveBeenCalledTimes(1);
    expect(sendToTokens).toHaveBeenCalledWith(["tok-owner-1", "tok-kasir-1"], {
      title: "Pesanan baru",
      body: "Pesanan ORD-20261224-0001 masuk — Rp 25.000",
      data: {
        type: "order_new",
        order_id: ORDER_ID,
        order_no: ORDER_NO,
        total: "25000",
        status: "pending",
      },
    });
    const [, message] = sendToTokens.mock.calls[0] as [
      string[],
      { data: Record<string, unknown> },
    ];
    expect(
      Object.values(message.data).every((value) => typeof value === "string")
    ).toBe(true);

    const log = logs.byDedupeKey.get(`order_new:${ORDER_ID}`);
    expect(log?.input.type).toBe("order_new");
    expect(log?.input.refId).toBe(ORDER_ID);
    expect(log?.status).toBe("sent");
    expect(logs.markSent).toHaveBeenCalledWith("log-1");
    expect(deviceTokens.deactivateTokens).not.toHaveBeenCalled();
  });

  it("pemanggilan kedua dengan orderId sama tidak mengirim ulang (dedupe)", async () => {
    const deviceTokens = makeDeviceTokenRepository();
    const logs = makeNotificationLogRepository();
    const { sender, sendToTokens } = makePushSender(async () =>
      ok({ sent: 2, invalidTokens: [], failed: 0 })
    );
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );
    const input = { orderId: ORDER_ID, orderNo: ORDER_NO, total: TOTAL };

    const first = await useCase.execute(input);
    const second = await useCase.execute(input);

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(sendToTokens).toHaveBeenCalledTimes(1);
    expect(deviceTokens.findActiveTokensByPermission).toHaveBeenCalledTimes(1);
    expect(logs.createPending).toHaveBeenCalledTimes(2);
    expect(logs.byDedupeKey.size).toBe(1);
  });

  it("tidak ada penerima menandai log skipped NO_RECIPIENTS tanpa error", async () => {
    const deviceTokens = makeDeviceTokenRepository({ recipients: [] });
    const logs = makeNotificationLogRepository();
    const { sender, sendToTokens } = makePushSender(async () =>
      ok({ sent: 0, invalidTokens: [], failed: 0 })
    );
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );

    const result = await useCase.execute({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });

    expect(result).toEqual({ success: true, data: undefined });
    expect(sendToTokens).not.toHaveBeenCalled();
    expect(logs.markSkipped).toHaveBeenCalledWith("log-1", "NO_RECIPIENTS");
    expect(logs.byDedupeKey.get(`order_new:${ORDER_ID}`)?.status).toBe(
      "skipped"
    );
  });

  it("env FCM kosong menandai log skipped PUSH_NOT_CONFIGURED dan use case tetap ok", async () => {
    const deviceTokens = makeDeviceTokenRepository();
    const logs = makeNotificationLogRepository();
    const { sender } = makePushSender(async () =>
      err(new PushNotConfiguredError())
    );
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );

    const result = await useCase.execute({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });

    expect(result.success).toBe(true);
    expect(logs.markSkipped).toHaveBeenCalledWith(
      "log-1",
      "PUSH_NOT_CONFIGURED"
    );
    expect(logs.byDedupeKey.get(`order_new:${ORDER_ID}`)?.status).toBe(
      "skipped"
    );
    expect(deviceTokens.deactivateTokens).not.toHaveBeenCalled();
  });

  it("FCM gagal menandai log failed dan use case tetap ok", async () => {
    const deviceTokens = makeDeviceTokenRepository();
    const logs = makeNotificationLogRepository();
    const { sender } = makePushSender(async () =>
      err(new InvariantViolationError("Gagal mengirim notifikasi push"))
    );
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );

    const result = await useCase.execute({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });

    expect(result.success).toBe(true);
    expect(logs.markFailed).toHaveBeenCalledWith(
      "log-1",
      "Gagal mengirim notifikasi push"
    );
    expect(logs.byDedupeKey.get(`order_new:${ORDER_ID}`)?.status).toBe(
      "failed"
    );
  });

  it("push sender melempar exception tidak diteruskan ke pemanggil", async () => {
    const deviceTokens = makeDeviceTokenRepository();
    const logs = makeNotificationLogRepository();
    const { sender } = makePushSender(async () => {
      throw new Error("network error");
    });
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );

    const result = await useCase.execute({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });

    expect(result.success).toBe(true);
    expect(logs.markFailed).toHaveBeenCalledWith(
      "log-1",
      "FCM_DELIVERY_FAILED"
    );
  });

  it("semua pengiriman gagal (0 terkirim) menandai log failed", async () => {
    const deviceTokens = makeDeviceTokenRepository();
    const logs = makeNotificationLogRepository();
    const { sender } = makePushSender(async () =>
      ok({ sent: 0, invalidTokens: [], failed: 2 })
    );
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );

    const result = await useCase.execute({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });

    expect(result.success).toBe(true);
    expect(logs.markFailed).toHaveBeenCalledWith(
      "log-1",
      "FCM_DELIVERY_FAILED"
    );
  });

  it("token invalid dari hasil kirim dinonaktifkan dan log tetap sent", async () => {
    const deviceTokens = makeDeviceTokenRepository();
    const logs = makeNotificationLogRepository();
    const { sender } = makePushSender(async () =>
      ok({ sent: 1, invalidTokens: ["tok-rusak"], failed: 1 })
    );
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );

    const result = await useCase.execute({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });

    expect(result.success).toBe(true);
    expect(deviceTokens.deactivateTokens).toHaveBeenCalledWith(["tok-rusak"]);
    expect(logs.markSent).toHaveBeenCalledWith("log-1");
    expect(logs.byDedupeKey.get(`order_new:${ORDER_ID}`)?.status).toBe("sent");
  });

  it("kegagalan deactivateTokens tidak menggagalkan pencatatan log sent", async () => {
    const deviceTokens = makeDeviceTokenRepository({
      deactivateTokensResult: err(
        new InvariantViolationError("gagal update token")
      ),
    });
    const logs = makeNotificationLogRepository();
    const { sender } = makePushSender(async () =>
      ok({ sent: 1, invalidTokens: ["tok-rusak"], failed: 0 })
    );
    const useCase = new NotifyNewOrderUseCase(
      deviceTokens.repository,
      logs.repository,
      sender
    );

    const result = await useCase.execute({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });

    expect(result.success).toBe(true);
    expect(logs.byDedupeKey.get(`order_new:${ORDER_ID}`)?.status).toBe("sent");
  });
});

describe("POST /api/storefront/orders notification hook", () => {
  const placed: PlacedOrder = {
    id: ORDER_ID,
    orderNo: ORDER_NO,
    subtotal: TOTAL,
    shippingCost: 0,
    total: TOTAL,
    createdAt: "2026-12-24T10:00:00.000Z",
  };

  afterEach(() => {
    containerMocks.getAppContainer.mockReset();
  });

  function mockContainer(options?: { notifyReject?: boolean }) {
    const placeOrderExecute = vi.fn(async () => ok(placed));
    const notifyExecute = options?.notifyReject
      ? vi.fn(async () => {
          throw new Error("notify down");
        })
      : vi.fn(async () => ok(undefined));
    const scanExecute = vi.fn(async () => ok(undefined));
    containerMocks.getAppContainer.mockResolvedValue({
      orders: { placeOrder: { execute: placeOrderExecute } },
      notifications: {
        notifyNewOrder: { execute: notifyExecute },
        scanCriticalStock: { execute: scanExecute },
      },
    });
    return { placeOrderExecute, notifyExecute, scanExecute };
  }

  function makeRequest() {
    return new Request("http://localhost/api/storefront/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customerName: "Budi" }),
    });
  }

  it("memicu notifyNewOrder dan mempertahankan respons 201 yang sama", async () => {
    const { notifyExecute } = mockContainer();

    const response = await POST(makeRequest());

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      orderNo: ORDER_NO,
      subtotal: placed.subtotal,
      shippingCost: placed.shippingCost,
      total: TOTAL,
      createdAt: placed.createdAt,
    });
    expect(notifyExecute).toHaveBeenCalledWith({
      orderId: ORDER_ID,
      orderNo: ORDER_NO,
      total: TOTAL,
    });
  });

  it("kegagalan notifikasi tidak mengubah respons sukses order", async () => {
    mockContainer({ notifyReject: true });

    const response = await POST(makeRequest());

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      orderNo: ORDER_NO,
      subtotal: placed.subtotal,
      shippingCost: placed.shippingCost,
      total: TOTAL,
      createdAt: placed.createdAt,
    });
  });

  it("tidak memicu notifikasi bila pembuatan order gagal", async () => {
    const notifyExecute = vi.fn(async () => ok(undefined));
    const scanExecute = vi.fn(async () => ok(undefined));
    containerMocks.getAppContainer.mockResolvedValue({
      orders: {
        placeOrder: {
          execute: vi.fn(async () =>
            err(new InvariantViolationError("stok habis"))
          ),
        },
      },
      notifications: {
        notifyNewOrder: { execute: notifyExecute },
        scanCriticalStock: { execute: scanExecute },
      },
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(400);
    expect(notifyExecute).not.toHaveBeenCalled();
  });
});
