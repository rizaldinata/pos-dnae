import { err, isErr, ok, type Result } from "@/shared/kernel/result";
import { ValidationError, type DomainError } from "@/shared/kernel/errors";
import {
  DeliveryOutOfRangeError,
  mapPlaceOrderFailure,
  PlaceOrderError,
} from "../../domain/errors";
import type { PlacedOrder } from "../../domain/entities/order";
import type { IOrderRepository } from "../../domain/repositories/order.repository";
import type { IStorefrontCatalogPort } from "../../domain/repositories/storefront-catalog.port";
import { calculateShipping } from "../../domain/services/shipping-policy";
import { PlaceOrderSchema, type PlaceOrderData } from "../dto/place-order.dto";

/**
 * Membuat pesanan online dari halaman publik (tanpa login).
 * Validasi dilakukan dua lapis: schema zod di aplikasi + fungsi DB
 * (stok, produk aktif) secara atomik.
 *
 * Ongkir selalu dihitung ulang di server dari koordinat yang dikirim —
 * harga dari klien tidak pernah dipercaya.
 */
export class PlaceOrderUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly catalog: IStorefrontCatalogPort
  ) {}

  public async execute(
    raw: unknown
  ): Promise<Result<PlacedOrder, DomainError>> {
    const parsed = PlaceOrderSchema.safeParse(raw);
    if (!parsed.success) {
      return err(
        new ValidationError(
          "Data pesanan tidak valid",
          Object.fromEntries(
            parsed.error.issues.map((issue) => [
              issue.path.join(".") || "form",
              [issue.message],
            ])
          )
        )
      );
    }
    const data: PlaceOrderData = parsed.data;

    let deliveryLat: number | null = null;
    let deliveryLng: number | null = null;
    let distanceKm = 0;
    let shippingCost = 0;

    if (data.fulfillment === "delivery") {
      const settings = await this.catalog.getSettings();
      if (isErr(settings)) {
        return err(settings.error);
      }
      const latitude = data.deliveryLat;
      const longitude = data.deliveryLng;
      // Schema sudah menjamin keduanya terisi untuk delivery.
      if (latitude === undefined || longitude === undefined) {
        return err(
          new ValidationError("Data pesanan tidak valid", {
            deliveryLat: ["Titik lokasi pengiriman wajib dipilih"],
          })
        );
      }

      const quote = calculateShipping({
        customer: { lat: latitude, lng: longitude },
        store: {
          lat: settings.data.storeLatitude,
          lng: settings.data.storeLongitude,
        },
        maxDistanceKm: settings.data.maxDeliveryDistanceKm,
      });

      if (quote.outOfRange) {
        return err(new DeliveryOutOfRangeError(quote.maxDistanceKm));
      }

      deliveryLat = latitude;
      deliveryLng = longitude;
      distanceKm = quote.distanceKm;
      shippingCost = quote.shippingCost;
    }

    const placed = await this.orders.placeOrder({
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      fulfillment: data.fulfillment,
      address: data.address,
      note: data.note,
      paymentType: data.paymentType,
      items: data.items,
      deliveryLat,
      deliveryLng,
      distanceKm,
      shippingCost,
    });
    if (!placed.success) {
      // Kode error RPC diterjemahkan ke pesan yang aman untuk pelanggan.
      const code = placed.error.message;
      return err(mapPlaceOrderFailure(code));
    }
    if (!placed.data.orderNo) {
      return err(new PlaceOrderError());
    }
    return ok(placed.data);
  }
}
