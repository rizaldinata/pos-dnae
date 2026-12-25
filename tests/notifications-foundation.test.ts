import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  FcmPushSender,
  type FcmMessagingLike,
} from "@/modules/notifications/infrastructure/fcm-push-sender";
import { PushNotConfiguredError } from "@/modules/notifications/domain/errors";
import { SupabaseNotificationLogRepository } from "@/modules/notifications/infrastructure/supabase-notification-log.repository";
import { SupabaseStockAlertStateRepository } from "@/modules/notifications/infrastructure/supabase-stock-alert-state.repository";
import { SupabaseDeviceTokenRepository } from "@/modules/notifications/infrastructure/supabase-device-token.repository";
import type { PushMessage } from "@/modules/notifications/application/ports/push-sender.port";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";

const sampleMessage: PushMessage = {
  title: "Pesanan baru",
  body: "Pesanan ORD-20261224-0001 masuk — Rp 25.000",
  data: {
    type: "order_new",
    order_id: "order-1",
    order_no: "ORD-20261224-0001",
    total: "25000",
    status: "pending",
  },
};

interface FakeTable {
  [table: string]: Array<Record<string, unknown>>;
}

/** Fake admin client minimal dengan dukungan eq/in dan query builder thenable. */
function makeInMemoryAdmin(tables: FakeTable) {
  const from = vi.fn((table: string) => {
    const rows = tables[table] ?? [];
    const filters: Array<
      | { kind: "eq"; column: string; value: unknown }
      | { kind: "in"; column: string; values: unknown[] }
    > = [];

    const matches = () =>
      rows.filter((row) =>
        filters.every((filter) => {
          if (filter.kind === "eq") {
            return row[filter.column] === filter.value;
          }
          return filter.values.includes(row[filter.column]);
        })
      );

    const builder: Record<string, unknown> = {};
    builder.select = vi.fn(() => builder);
    builder.eq = vi.fn((column: string, value: unknown) => {
      filters.push({ kind: "eq", column, value });
      return builder;
    });
    builder.in = vi.fn((column: string, values: unknown[]) => {
      filters.push({ kind: "in", column, values });
      return builder;
    });
    builder.maybeSingle = vi.fn(async () => ({
      data: matches()[0] ?? null,
      error: null,
    }));
    builder.then = (
      resolve: (value: unknown) => unknown,
      reject?: (reason: unknown) => unknown
    ) =>
      Promise.resolve({ data: matches(), error: null }).then(resolve, reject);
    builder.fromTable = table;
    builder.filters = filters;
    return builder;
  });

  return { admin: { from } as unknown as SupabaseClient<Database>, from };
}

describe("FcmPushSender", () => {
  it("mengirim notification + data string dan memetakan token invalid", async () => {
    const sendEachForMulticast = vi.fn(
      async (
        message: Parameters<FcmMessagingLike["sendEachForMulticast"]>[0]
      ) => {
        void message;
        return {
          responses: [
            { success: true },
            {
              success: false,
              error: {
                code: "messaging/registration-token-not-registered",
              },
            },
            {
              success: false,
              error: { code: "messaging/internal-error" },
            },
          ],
          successCount: 1,
          failureCount: 2,
        };
      }
    );
    const messaging: FcmMessagingLike = { sendEachForMulticast };
    const sender = new FcmPushSender({ messaging });

    const result = await sender.sendToTokens(
      ["token-1", "token-2", "token-3"],
      sampleMessage
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        sent: 1,
        invalidTokens: ["token-2"],
        failed: 2,
      });
    }
    expect(sendEachForMulticast).toHaveBeenCalledTimes(1);
    expect(sendEachForMulticast).toHaveBeenCalledWith({
      tokens: ["token-1", "token-2", "token-3"],
      notification: {
        title: "Pesanan baru",
        body: "Pesanan ORD-20261224-0001 masuk — Rp 25.000",
      },
      data: sampleMessage.data,
    });
    const sentArg = sendEachForMulticast.mock.calls[0]?.[0];
    expect(sentArg).toBeDefined();
    if (sentArg) {
      expect(
        Object.values(sentArg.data).every((value) => typeof value === "string")
      ).toBe(true);
    }
  });

  it("memetakan messaging/invalid-registration-token ke invalidTokens", async () => {
    const messaging: FcmMessagingLike = {
      sendEachForMulticast: async () => ({
        responses: [
          {
            success: false,
            error: { code: "messaging/invalid-registration-token" },
          },
        ],
        successCount: 0,
        failureCount: 1,
      }),
    };
    const sender = new FcmPushSender({ messaging });

    const result = await sender.sendToTokens(["token-rusak"], sampleMessage);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        sent: 0,
        invalidTokens: ["token-rusak"],
        failed: 1,
      });
    }
  });

  it("env kosong menghasilkan PushNotConfiguredError tanpa throw", async () => {
    const sender = new FcmPushSender({ env: {} });

    const result = await sender.sendToTokens(["token-1"], sampleMessage);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(PushNotConfiguredError);
      expect(result.error.code).toBe("PUSH_NOT_CONFIGURED");
    }
  });

  it("token kosong tidak memanggil messaging dan mengembalikan nol", async () => {
    const sendEachForMulticast = vi.fn();
    const sender = new FcmPushSender({
      messaging: { sendEachForMulticast },
    });

    const result = await sender.sendToTokens([], sampleMessage);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        sent: 0,
        invalidTokens: [],
        failed: 0,
      });
    }
    expect(sendEachForMulticast).not.toHaveBeenCalled();
  });
});

describe("SupabaseNotificationLogRepository", () => {
  it("createPending mengembalikan null saat unique violation 23505", async () => {
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { code: "23505", message: "duplicate key" },
    });
    const select = vi.fn(() => ({ single }));
    const insert = vi.fn(() => ({ select }));
    const from = vi.fn(() => ({ insert }));
    const repository = new SupabaseNotificationLogRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.createPending({
      type: "order_new",
      dedupeKey: "order_new:order-1",
      refId: "order-1",
      payload: { order_no: "ORD-1" },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toBeNull();
    }
    expect(from).toHaveBeenCalledWith("notification_logs");
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "order_new",
        dedupe_key: "order_new:order-1",
        ref_id: "order-1",
        payload: { order_no: "ORD-1" },
        status: "pending",
      })
    );
  });

  it("createPending mengembalikan id log baru", async () => {
    const single = vi
      .fn()
      .mockResolvedValue({ data: { id: "log-1" }, error: null });
    const select = vi.fn(() => ({ single }));
    const insert = vi.fn(() => ({ select }));
    const from = vi.fn(() => ({ insert }));
    const repository = new SupabaseNotificationLogRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.createPending({
      type: "stock_low",
      dedupeKey: "stock_low:variant-1:1",
      refId: "variant-1",
      payload: { stock: "2" },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ id: "log-1" });
    }
  });

  it("markSent, markFailed, markSkipped mengupdate status dan field terkait", async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ update }));
    const repository = new SupabaseNotificationLogRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const sent = await repository.markSent("log-1");
    const failed = await repository.markFailed("log-1", "fcm belum siap");
    const skipped = await repository.markSkipped("log-1", "NO_RECIPIENTS");

    expect(sent.success).toBe(true);
    expect(failed.success).toBe(true);
    expect(skipped.success).toBe(true);
    expect(update).toHaveBeenNthCalledWith(1, {
      status: "sent",
      error: null,
      sent_at: expect.any(String),
    });
    expect(update).toHaveBeenNthCalledWith(2, {
      status: "failed",
      error: "fcm belum siap",
    });
    expect(update).toHaveBeenNthCalledWith(3, {
      status: "skipped",
      error: "NO_RECIPIENTS",
    });
    expect(eq).toHaveBeenCalledTimes(3);
    expect(eq).toHaveBeenCalledWith("id", "log-1");
  });

  it("error database selain duplikat dipetakan ke InvariantViolationError", async () => {
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { code: "42P01", message: "table missing" },
    });
    const select = vi.fn(() => ({ single }));
    const insert = vi.fn(() => ({ select }));
    const from = vi.fn(() => ({ insert }));
    const repository = new SupabaseNotificationLogRepository({
      from,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.createPending({
      type: "order_new",
      dedupeKey: "order_new:order-1",
      refId: "order-1",
      payload: {},
    });

    expect(result.success).toBe(false);
  });
});

describe("SupabaseDeviceTokenRepository recipients", () => {
  it("findActiveTokensByPermission memfilter user/token nonaktif dan role tanpa permission", async () => {
    const tables: FakeTable = {
      permissions: [
        { id: "perm-order", code: "order.manage" },
        { id: "perm-stock", code: "stock.manage" },
      ],
      role_permissions: [
        { role_id: "role-owner", permission_id: "perm-order" },
        { role_id: "role-kasir", permission_id: "perm-order" },
        { role_id: "role-gudang", permission_id: "perm-stock" },
      ],
      profiles: [
        { id: "user-owner", role_id: "role-owner", is_active: true },
        { id: "user-kasir-off", role_id: "role-kasir", is_active: false },
        { id: "user-gudang", role_id: "role-gudang", is_active: true },
        { id: "user-tanpa-role", role_id: null, is_active: true },
      ],
      device_tokens: [
        {
          user_id: "user-owner",
          fcm_token: "tok-owner-1",
          is_active: true,
        },
        {
          user_id: "user-owner",
          fcm_token: "tok-owner-2",
          is_active: true,
        },
        {
          user_id: "user-owner",
          fcm_token: "tok-owner-off",
          is_active: false,
        },
        {
          user_id: "user-kasir-off",
          fcm_token: "tok-kasir-off",
          is_active: true,
        },
        {
          user_id: "user-gudang",
          fcm_token: "tok-gudang",
          is_active: true,
        },
      ],
    };
    const { admin } = makeInMemoryAdmin(tables);
    const repository = new SupabaseDeviceTokenRepository(admin, admin);

    const result =
      await repository.findActiveTokensByPermission("order.manage");

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual([
        { userId: "user-owner", fcmToken: "tok-owner-1" },
        { userId: "user-owner", fcmToken: "tok-owner-2" },
      ]);
    }
  });

  it("findActiveTokensByPermission mengembalikan daftar kosong bila permission tidak ada atau tanpa role", async () => {
    const { admin } = makeInMemoryAdmin({});
    const repository = new SupabaseDeviceTokenRepository(admin, admin);

    const missingPermission =
      await repository.findActiveTokensByPermission("tidak.ada");
    expect(missingPermission).toEqual({ success: true, data: [] });

    const noRole = makeInMemoryAdmin({
      permissions: [{ id: "perm-1", code: "order.manage" }],
      role_permissions: [],
    });
    const repoNoRole = new SupabaseDeviceTokenRepository(
      noRole.admin,
      noRole.admin
    );
    const noRoleResult =
      await repoNoRole.findActiveTokensByPermission("order.manage");
    expect(noRoleResult).toEqual({ success: true, data: [] });
  });

  it("deactivateTokens menonaktifkan token unik lewat admin client", async () => {
    const inMock = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn(() => ({ in: inMock }));
    const from = vi.fn(() => ({ update }));
    const admin = { from } as unknown as SupabaseClient<Database>;
    const repository = new SupabaseDeviceTokenRepository(
      {} as SupabaseClient<Database>,
      admin
    );

    const result = await repository.deactivateTokens([
      "tok-1",
      "tok-1",
      "tok-2",
    ]);

    expect(result.success).toBe(true);
    expect(from).toHaveBeenCalledWith("device_tokens");
    expect(update).toHaveBeenCalledWith({ is_active: false });
    expect(inMock).toHaveBeenCalledWith("fcm_token", ["tok-1", "tok-2"]);
  });
});

describe("SupabaseStockAlertStateRepository", () => {
  function makeStateAdmin(options: {
    existingRows?: Array<Record<string, unknown>>;
  }) {
    const inserted: unknown[] = [];
    const upserted: unknown[] = [];
    const updated: unknown[] = [];
    const updatedFilters: Array<[string, unknown]> = [];

    const from = vi.fn(() => {
      const state: {
        kind?: "select" | "insert" | "update" | "upsert";
        payload?: unknown;
        filter?: [string, unknown];
      } = {};
      const builder: Record<string, unknown> = {};
      const matchingRows = () =>
        (options.existingRows ?? []).filter((row) =>
          state.filter ? row[state.filter[0]] === state.filter[1] : true
        );
      builder.select = vi.fn(() => {
        if (!state.kind) {
          state.kind = "select";
        }
        return builder;
      });
      builder.eq = vi.fn((col: string, val: unknown) => {
        if (state.kind === "select") {
          state.filter = [col, val];
        } else {
          updatedFilters.push([col, val]);
        }
        return builder;
      });
      builder.maybeSingle = vi.fn(async () => {
        const rows = matchingRows();
        return { data: rows[0] ?? null, error: null };
      });
      builder.then = (
        resolve: (value: unknown) => unknown,
        reject?: (reason: unknown) => unknown
      ) =>
        Promise.resolve({
          data: state.kind === "select" ? matchingRows() : [],
          error: null,
        }).then(resolve, reject);
      builder.insert = vi.fn((payload: unknown) => {
        state.kind = "insert";
        inserted.push(payload);
        return builder;
      });
      builder.update = vi.fn((payload: unknown) => {
        state.kind = "update";
        updated.push(payload);
        return builder;
      });
      builder.upsert = vi.fn((payload: unknown) => {
        state.kind = "upsert";
        upserted.push(payload);
        return Promise.resolve({ error: null });
      });
      builder.single = vi.fn(async () => ({
        data: {
          variant_id: "variant-1",
          is_low: false,
          episode: 0,
          updated_at: "2026-12-24T10:00:00.000Z",
        },
        error: null,
      }));
      return builder;
    });

    const admin = { from } as unknown as SupabaseClient<Database>;
    return { admin, from, inserted, upserted, updated, updatedFilters };
  }

  it("setLow meng-upsert is_low=true dengan episode baru", async () => {
    const { admin, upserted } = makeStateAdmin({});
    const repository = new SupabaseStockAlertStateRepository(admin);

    const result = await repository.setLow("variant-1", 1);

    expect(result.success).toBe(true);
    expect(upserted).toEqual([
      { variant_id: "variant-1", is_low: true, episode: 1 },
    ]);
  });

  it("setNormal hanya mengubah is_low=false dan mempertahankan episode", async () => {
    const { admin, updated, updatedFilters } = makeStateAdmin({});
    const repository = new SupabaseStockAlertStateRepository(admin);

    const result = await repository.setNormal("variant-1");

    expect(result.success).toBe(true);
    expect(updated).toEqual([{ is_low: false }]);
    expect(updatedFilters).toEqual([["variant_id", "variant-1"]]);
  });

  it("nextEpisode membaca state lalu menaikkan episode", async () => {
    const { admin, updated, updatedFilters } = makeStateAdmin({
      existingRows: [
        {
          variant_id: "variant-1",
          is_low: false,
          episode: 1,
          updated_at: "2026-12-24T10:00:00.000Z",
        },
      ],
    });
    const repository = new SupabaseStockAlertStateRepository(admin);

    const result = await repository.nextEpisode("variant-1");

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toBe(2);
    }
    expect(updated).toEqual([{ episode: 2 }]);
    expect(updatedFilters).toEqual([["variant_id", "variant-1"]]);
  });

  it("getOrCreate membuat state awal episode 0 bila belum ada", async () => {
    const { admin, inserted } = makeStateAdmin({ existingRows: [] });
    const repository = new SupabaseStockAlertStateRepository(admin);

    const result = await repository.getOrCreate("variant-1");

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        variantId: "variant-1",
        isLow: false,
        episode: 0,
        updatedAt: "2026-12-24T10:00:00.000Z",
      });
    }
    expect(inserted).toEqual([
      { variant_id: "variant-1", is_low: false, episode: 0 },
    ]);
  });

  it("listLowStates memfilter is_low=true", async () => {
    const { admin, from } = makeStateAdmin({
      existingRows: [
        {
          variant_id: "variant-1",
          is_low: true,
          episode: 2,
          updated_at: "2026-12-24T10:00:00.000Z",
        },
      ],
    });
    const repository = new SupabaseStockAlertStateRepository(admin);

    const result = await repository.listLowStates();

    expect(result.success).toBe(true);
    expect(from).toHaveBeenCalledWith("stock_alert_states");
    if (result.success) {
      expect(result.data).toEqual([
        {
          variantId: "variant-1",
          isLow: true,
          episode: 2,
          updatedAt: "2026-12-24T10:00:00.000Z",
        },
      ]);
    }
  });
});
