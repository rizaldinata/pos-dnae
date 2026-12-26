/**
 * Kebijakan ongkir pengiriman pesanan online.
 *
 * Aturan:
 * 1. Titik pelanggan di dalam Kota Mojokerto → gratis ongkir.
 * 2. Di luar Kota Mojokerto tetapi jarak ≤ 5 km dari toko → gratis ongkir.
 * 3. Di luar Kota Mojokerto dan jarak > 5 km → Rp2.000 per kelipatan 2 km
 *    dari kelebihan di atas 5 km (dibulatkan ke atas).
 * 4. Jika jarak melebihi batas maksimum pengiriman → pesanan ditolak.
 *
 * Jarak dihitung garis lurus (Haversine). Jika kelak ingin memakai jarak
 * rute jalan (mis. OSRM), cukup ganti implementasi `haversineKm`/fungsi
 * perhitungan di file ini tanpa mengubah use case.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Koordinat toko (dnae - gabin bar, Sooko, Mojokerto). */
export const DEFAULT_STORE_POINT: GeoPoint = {
  lat: -7.4879328,
  lng: 112.4348182,
};

/** Batas jarak pengiriman bawaan (km) bila pengaturan belum diisi. */
export const DEFAULT_MAX_DELIVERY_DISTANCE_KM = 15;

/** Radius bebas ongkir dari toko (km) untuk titik di luar Kota Mojokerto. */
export const FREE_RADIUS_KM = 5;

/** Panjang setiap kelipatan tarif (km). */
export const TARIFF_STEP_KM = 2;

/** Tarif per kelipatan (Rupiah). */
export const TARIFF_STEP_PRICE = 2000;

const EARTH_RADIUS_KM = 6371.0088;

/**
 * Batas administratif Kota Mojokerto, disederhanakan (toleransi ±60 m) dari
 * OpenStreetMap relation 12553602 (admin_level 5).
 * Data © OpenStreetMap contributors, ODbL.
 * Pasangan koordinat: [longitude, latitude].
 */
const KOTA_MOJOKERTO_BOUNDARY: ReadonlyArray<readonly [number, number]> = [
  [112.405515, -7.479091],
  [112.406349, -7.477147],
  [112.413963, -7.473515],
  [112.41226, -7.4685],
  [112.414017, -7.466577],
  [112.417888, -7.465682],
  [112.415365, -7.464296],
  [112.41588, -7.457174],
  [112.422897, -7.457093],
  [112.430748, -7.460135],
  [112.433937, -7.45983],
  [112.441566, -7.455192],
  [112.447418, -7.450203],
  [112.455517, -7.447227],
  [112.457523, -7.456687],
  [112.469056, -7.454959],
  [112.468497, -7.460748],
  [112.465027, -7.461269],
  [112.465015, -7.46233],
  [112.467991, -7.462286],
  [112.467265, -7.467189],
  [112.46479, -7.466908],
  [112.463994, -7.47104],
  [112.464778, -7.473132],
  [112.461327, -7.473153],
  [112.46051, -7.483082],
  [112.450804, -7.481878],
  [112.449551, -7.492351],
  [112.450323, -7.492578],
  [112.450131, -7.493509],
  [112.443579, -7.490575],
  [112.443775, -7.481749],
  [112.439759, -7.481437],
  [112.439778, -7.482295],
  [112.436544, -7.481617],
  [112.435243, -7.487578],
  [112.433121, -7.487155],
  [112.433329, -7.484814],
  [112.429748, -7.484141],
  [112.430119, -7.482742],
  [112.428118, -7.482344],
  [112.428511, -7.480485],
  [112.426287, -7.480813],
  [112.424942, -7.483637],
  [112.424103, -7.485645],
  [112.424416, -7.489906],
  [112.422959, -7.492928],
  [112.420327, -7.492509],
  [112.419911, -7.493351],
  [112.414656, -7.494976],
  [112.414599, -7.49232],
  [112.407547, -7.491657],
  [112.407531, -7.479035],
];

export type ShippingZone = "kota-mojokerto" | "radius" | "luar";

export type FreeShippingReason = "city" | "radius";

export interface ShippingQuote {
  /** Jarak garis lurus toko → pelanggan (km, dibulatkan 3 desimal). */
  distanceKm: number;
  /** true bila titik berada di dalam batas Kota Mojokerto. */
  insideKotaMojokerto: boolean;
  /** true bila jarak ≤ radius bebas ongkir. */
  withinFreeRadius: boolean;
  /** true bila jarak melebihi batas maksimum pengiriman. */
  outOfRange: boolean;
  /** Batas maksimum pengiriman yang dipakai pada perhitungan ini (km). */
  maxDistanceKm: number;
  /** Biaya ongkir (Rupiah). 0 bila gratis. */
  shippingCost: number;
  zone: ShippingZone;
  freeReason: FreeShippingReason | null;
}

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

/** Jarak lingkaran besar antara dua titik (km). */
export function haversineKm(from: GeoPoint, to: GeoPoint): number {
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  const clamped = Math.min(1, Math.max(0, a));
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(clamped));
}

function isValidPoint(point: GeoPoint): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

/**
 * Point-in-polygon (ray casting) untuk batas Kota Mojokerto.
 * Titik di luar koordinat valid dianggap di luar wilayah.
 */
export function isInKotaMojokerto(point: GeoPoint): boolean {
  if (!isValidPoint(point)) {
    return false;
  }
  const x = point.lng;
  const y = point.lat;
  let inside = false;
  for (let i = 0; i < KOTA_MOJOKERTO_BOUNDARY.length; i++) {
    const current = KOTA_MOJOKERTO_BOUNDARY[i]!;
    const next =
      KOTA_MOJOKERTO_BOUNDARY[(i + 1) % KOTA_MOJOKERTO_BOUNDARY.length]!;
    const [x1, y1] = current;
    const [x2, y2] = next;
    if (y1 > y !== y2 > y) {
      const intersectX = ((x2 - x1) * (y - y1)) / (y2 - y1) + x1;
      if (x < intersectX) {
        inside = !inside;
      }
    }
  }
  return inside;
}

function roundKm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Hitung jarak, zona, dan ongkir. Selalu mengembalikan hasil (termasuk
 * `outOfRange`) agar pemanggil dapat memutuskan menolak atau hanya
 * menampilkan informasi.
 */
export function calculateShipping(params: {
  customer: GeoPoint;
  store?: GeoPoint;
  maxDistanceKm?: number;
}): ShippingQuote {
  const store = params.store ?? DEFAULT_STORE_POINT;
  const maxDistanceKm =
    params.maxDistanceKm && params.maxDistanceKm > 0
      ? params.maxDistanceKm
      : DEFAULT_MAX_DELIVERY_DISTANCE_KM;

  const distanceKm = roundKm(haversineKm(store, params.customer));
  const insideKotaMojokerto = isInKotaMojokerto(params.customer);
  const withinFreeRadius = distanceKm <= FREE_RADIUS_KM;
  const outOfRange = distanceKm > maxDistanceKm;

  let shippingCost = 0;
  let freeReason: FreeShippingReason | null = null;

  if (insideKotaMojokerto) {
    freeReason = "city";
  } else if (withinFreeRadius) {
    freeReason = "radius";
  } else {
    const excessKm = Math.max(0, distanceKm - FREE_RADIUS_KM);
    shippingCost = Math.ceil(excessKm / TARIFF_STEP_KM) * TARIFF_STEP_PRICE;
  }

  const zone: ShippingZone = insideKotaMojokerto
    ? "kota-mojokerto"
    : withinFreeRadius
      ? "radius"
      : "luar";

  return {
    distanceKm,
    insideKotaMojokerto,
    withinFreeRadius,
    outOfRange,
    maxDistanceKm,
    shippingCost,
    zone,
    freeReason,
  };
}
