import { describe, expect, it } from "vitest";
import {
  calculateShipping,
  DEFAULT_STORE_POINT,
  haversineKm,
  isInKotaMojokerto,
  type GeoPoint,
} from "@/modules/orders/domain/services/shipping-policy";

/** Titik di selatan toko pada jarak tertentu (garis lurus ≈ km). */
function pointSouth(km: number): GeoPoint {
  const KM_PER_DEGREE = 111.1949266;
  return {
    lat: DEFAULT_STORE_POINT.lat - km / KM_PER_DEGREE,
    lng: DEFAULT_STORE_POINT.lng,
  };
}

describe("haversineKm", () => {
  it("nol untuk titik yang sama", () => {
    expect(haversineKm(DEFAULT_STORE_POINT, DEFAULT_STORE_POINT)).toBe(0);
  });

  it("simetris dan mendekati jarak yang diharapkan", () => {
    const target = pointSouth(8);
    expect(haversineKm(DEFAULT_STORE_POINT, target)).toBeCloseTo(8, 1);
    expect(haversineKm(target, DEFAULT_STORE_POINT)).toBeCloseTo(8, 1);
  });
});

describe("isInKotaMojokerto", () => {
  it("mengenali titik di pusat Kota Mojokerto", () => {
    expect(isInKotaMojokerto({ lat: -7.4722, lng: 112.4336 })).toBe(true);
  });

  it("menolak titik di Sooko (lokasi toko) dan luar kota", () => {
    expect(isInKotaMojokerto(DEFAULT_STORE_POINT)).toBe(false);
    expect(isInKotaMojokerto({ lat: -7.65, lng: 112.55 })).toBe(false);
  });

  it("menolak koordinat tidak valid", () => {
    expect(isInKotaMojokerto({ lat: Number.NaN, lng: 112 })).toBe(false);
    expect(isInKotaMojokerto({ lat: 91, lng: 0 })).toBe(false);
  });
});

describe("calculateShipping", () => {
  it("gratis untuk titik di dalam Kota Mojokerto meski > 5 km", () => {
    const quote = calculateShipping({
      customer: { lat: -7.455, lng: 112.469 },
    });
    expect(quote.insideKotaMojokerto).toBe(true);
    expect(quote.distanceKm).toBeGreaterThan(5);
    expect(quote.shippingCost).toBe(0);
    expect(quote.freeReason).toBe("city");
  });

  it("gratis dalam radius 5 km dari toko", () => {
    const quote = calculateShipping({ customer: pointSouth(3) });
    expect(quote.insideKotaMojokerto).toBe(false);
    expect(quote.withinFreeRadius).toBe(true);
    expect(quote.shippingCost).toBe(0);
    expect(quote.freeReason).toBe("radius");
  });

  it("tepat 5 km masih gratis", () => {
    const quote = calculateShipping({ customer: pointSouth(5) });
    expect(quote.distanceKm).toBeCloseTo(5, 2);
    expect(quote.withinFreeRadius).toBe(true);
    expect(quote.shippingCost).toBe(0);
  });

  it.each([
    [6, 2000],
    [8, 4000],
    [10, 6000],
    [12, 8000],
  ])("%i km → Rp%s", (km, expected) => {
    const quote = calculateShipping({ customer: pointSouth(km) });
    expect(quote.zone).toBe("luar");
    expect(quote.freeReason).toBeNull();
    expect(quote.shippingCost).toBe(expected);
  });

  it("memakai jarak desimal tanpa pembulatan awal", () => {
    // 5.1 km → kelebihan 0.1 km → satu kelipatan 2 km.
    const quote = calculateShipping({ customer: pointSouth(5.1) });
    expect(quote.distanceKm).toBeCloseTo(5.1, 2);
    expect(quote.shippingCost).toBe(2000);
  });

  it("menandai titik di luar batas maksimum", () => {
    const quote = calculateShipping({
      customer: pointSouth(20),
      maxDistanceKm: 15,
    });
    expect(quote.distanceKm).toBeCloseTo(20, 1);
    expect(quote.outOfRange).toBe(true);
    expect(quote.maxDistanceKm).toBe(15);
  });

  it("memakai koordinat toko dan batas dari parameter", () => {
    const store: GeoPoint = { lat: -7.5, lng: 112.5 };
    const quote = calculateShipping({
      customer: { lat: -7.5, lng: 112.5 },
      store,
      maxDistanceKm: 3,
    });
    expect(quote.distanceKm).toBe(0);
    expect(quote.shippingCost).toBe(0);
    expect(quote.outOfRange).toBe(false);
  });
});
