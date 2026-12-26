export const STORE_SETTING_KEYS = [
  "store.name",
  "store.address",
  "store.phone",
  "store.logo_url",
  "store.latitude",
  "store.longitude",
  "shipping.max_distance_km",
  "receipt.footer",
  "payment.qris_image_url",
] as const;

export type StoreSettingKey = (typeof STORE_SETTING_KEYS)[number];

export function isStoreSettingKey(key: string): key is StoreSettingKey {
  return (STORE_SETTING_KEYS as readonly string[]).includes(key);
}

export interface StoreSettings {
  storeName: string;
  storeAddress: string;
  storePhone: string;
  storeLogoUrl: string;
  /** Koordinat toko untuk perhitungan ongkir/pengiriman. */
  storeLatitude: number;
  storeLongitude: number;
  /** Batas maksimum jarak pengiriman (km). */
  maxDeliveryDistanceKm: number;
  receiptFooter: string;
  /** Path/URL gambar QRIS toko (bucket store-assets); kosong bila belum diatur. */
  qrisImageUrl: string;
}

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  storeName: "Toko DNAE",
  storeAddress: "Jl. Contoh No. 1, Jakarta",
  storePhone: "0812-0000-0000",
  storeLogoUrl: "",
  storeLatitude: -7.4879328,
  storeLongitude: 112.4348182,
  maxDeliveryDistanceKm: 15,
  receiptFooter: "Terima kasih telah berbelanja.",
  qrisImageUrl: "",
};

export function mapRecordToStoreSettings(
  record: Record<string, unknown>
): StoreSettings {
  const pick = (key: string, fallback: string): string => {
    const value = record[key];
    return typeof value === "string" ? value : fallback;
  };
  const pickNumber = (key: string, fallback: number): number => {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    return fallback;
  };
  return {
    storeName: pick("store.name", DEFAULT_STORE_SETTINGS.storeName),
    storeAddress: pick("store.address", DEFAULT_STORE_SETTINGS.storeAddress),
    storePhone: pick("store.phone", DEFAULT_STORE_SETTINGS.storePhone),
    storeLogoUrl: pick("store.logo_url", DEFAULT_STORE_SETTINGS.storeLogoUrl),
    storeLatitude: pickNumber(
      "store.latitude",
      DEFAULT_STORE_SETTINGS.storeLatitude
    ),
    storeLongitude: pickNumber(
      "store.longitude",
      DEFAULT_STORE_SETTINGS.storeLongitude
    ),
    maxDeliveryDistanceKm: pickNumber(
      "shipping.max_distance_km",
      DEFAULT_STORE_SETTINGS.maxDeliveryDistanceKm
    ),
    receiptFooter: pick("receipt.footer", DEFAULT_STORE_SETTINGS.receiptFooter),
    qrisImageUrl: pick(
      "payment.qris_image_url",
      DEFAULT_STORE_SETTINGS.qrisImageUrl
    ),
  };
}
