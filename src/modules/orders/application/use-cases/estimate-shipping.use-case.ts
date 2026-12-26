import { isErr, ok, type Result } from "@/shared/kernel/result";
import type { DomainError } from "@/shared/kernel/errors";
import type { IStorefrontCatalogPort } from "../../domain/repositories/storefront-catalog.port";
import {
  calculateShipping,
  type ShippingQuote,
} from "../../domain/services/shipping-policy";

export interface EstimateShippingInput {
  latitude: number;
  longitude: number;
}

/**
 * Estimasi ongkir untuk ditampilkan di form checkout sebelum pesanan dibuat.
 * Hasilnya hanya untuk tampilan; saat pesanan disimpan, ongkir dihitung
 * ulang oleh PlaceOrderUseCase.
 */
export class EstimateShippingUseCase {
  constructor(private readonly catalog: IStorefrontCatalogPort) {}

  public async execute(
    input: EstimateShippingInput
  ): Promise<Result<ShippingQuote, DomainError>> {
    const settings = await this.catalog.getSettings();
    if (isErr(settings)) {
      return settings;
    }
    const quote = calculateShipping({
      customer: { lat: input.latitude, lng: input.longitude },
      store: {
        lat: settings.data.storeLatitude,
        lng: settings.data.storeLongitude,
      },
      maxDistanceKm: settings.data.maxDeliveryDistanceKm,
    });
    return ok(quote);
  }
}
