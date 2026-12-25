import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/infrastructure/supabase/types";
import type { StockAlertState } from "@/modules/notifications/domain/entities/stock-alert-state";
import type { IStockAlertStateRepository } from "@/modules/notifications/domain/repositories/stock-alert-state.repository";
import { err, isErr, ok, type Result } from "@/shared/kernel/result";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";

const STATE_SELECT = "variant_id,is_low,episode,updated_at";

interface StockAlertStateRow {
  variant_id: string;
  is_low: boolean;
  episode: number;
  updated_at: string;
}

function mapRow(row: StockAlertStateRow): StockAlertState {
  return {
    variantId: row.variant_id,
    isLow: row.is_low,
    episode: Number(row.episode),
    updatedAt: row.updated_at,
  };
}

export class SupabaseStockAlertStateRepository implements IStockAlertStateRepository {
  constructor(private readonly adminClient: SupabaseClient<Database>) {}

  public async listLowStates(): Promise<
    Result<StockAlertState[], DomainError>
  > {
    const { data, error } = await this.adminClient
      .from("stock_alert_states")
      .select(STATE_SELECT)
      .eq("is_low", true);
    if (error) {
      return err(
        new InvariantViolationError("Gagal membaca state stok kritis")
      );
    }
    const rows = (data ?? []) as unknown as StockAlertStateRow[];
    return ok(rows.map(mapRow));
  }

  public async getOrCreate(
    variantId: string
  ): Promise<Result<StockAlertState, DomainError>> {
    const existing = await this.findByVariantId(variantId);
    if (isErr(existing)) {
      return err(existing.error);
    }
    if (existing.data) {
      return ok(existing.data);
    }

    const { data, error } = await this.adminClient
      .from("stock_alert_states")
      .insert({
        variant_id: variantId,
        is_low: false,
        episode: 0,
      })
      .select(STATE_SELECT)
      .single();
    if (error) {
      // Balapan insert: baris sudah dibuat proses lain, baca ulang.
      if (error.code === "23505") {
        return this.findByVariantId(variantId).then((again) =>
          isErr(again) || !again.data
            ? err(
                new InvariantViolationError("Gagal membaca state stok kritis")
              )
            : ok(again.data)
        );
      }
      return err(
        new InvariantViolationError("Gagal membuat state stok kritis")
      );
    }
    if (!data) {
      return err(
        new InvariantViolationError("Gagal membuat state stok kritis")
      );
    }
    return ok(mapRow(data as unknown as StockAlertStateRow));
  }

  public async nextEpisode(
    variantId: string
  ): Promise<Result<number, DomainError>> {
    const current = await this.getOrCreate(variantId);
    if (isErr(current)) {
      return err(current.error);
    }
    const next = current.data.episode + 1;
    const { error } = await this.adminClient
      .from("stock_alert_states")
      .update({ episode: next })
      .eq("variant_id", variantId);
    if (error) {
      return err(
        new InvariantViolationError("Gagal memperbarui episode stok kritis")
      );
    }
    return ok(next);
  }

  public async setLow(
    variantId: string,
    episode: number
  ): Promise<Result<void, DomainError>> {
    const { error } = await this.adminClient.from("stock_alert_states").upsert(
      {
        variant_id: variantId,
        is_low: true,
        episode,
      },
      { onConflict: "variant_id" }
    );
    if (error) {
      return err(
        new InvariantViolationError("Gagal menandai state stok kritis")
      );
    }
    return ok(undefined);
  }

  public async setNormal(
    variantId: string
  ): Promise<Result<void, DomainError>> {
    const { error } = await this.adminClient
      .from("stock_alert_states")
      .update({ is_low: false })
      .eq("variant_id", variantId);
    if (error) {
      return err(
        new InvariantViolationError("Gagal menandai state stok normal")
      );
    }
    return ok(undefined);
  }

  private async findByVariantId(
    variantId: string
  ): Promise<Result<StockAlertState | null, DomainError>> {
    const { data, error } = await this.adminClient
      .from("stock_alert_states")
      .select(STATE_SELECT)
      .eq("variant_id", variantId)
      .maybeSingle();
    if (error) {
      return err(
        new InvariantViolationError("Gagal membaca state stok kritis")
      );
    }
    if (!data) {
      return ok(null);
    }
    return ok(mapRow(data as unknown as StockAlertStateRow));
  }
}
