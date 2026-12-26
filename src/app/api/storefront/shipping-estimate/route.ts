import { getAppContainer } from "@/di/container";
import { isErr } from "@/shared/kernel/result";

export const dynamic = "force-dynamic";

/**
 * POST /api/storefront/shipping-estimate — estimasi jarak & ongkir untuk
 * titik pengiriman yang dipilih pelanggan. Tanpa login.
 *
 * Hasilnya hanya untuk tampilan. Saat pesanan dibuat, server menghitung ulang
 * ongkir dari koordinat yang sama sebelum menyimpan.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ message: "Body tidak valid" }, { status: 400 });
  }

  const payload = body as { latitude?: unknown; longitude?: unknown } | null;
  const latitude =
    typeof payload?.latitude === "number" ? payload.latitude : Number.NaN;
  const longitude =
    typeof payload?.longitude === "number" ? payload.longitude : Number.NaN;

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return Response.json(
      { message: "Titik lokasi tidak valid" },
      { status: 400 }
    );
  }

  const container = await getAppContainer();
  const result = await container.orders.estimateShipping.execute({
    latitude,
    longitude,
  });
  if (isErr(result)) {
    return Response.json(
      { message: result.error.message, code: result.error.code },
      { status: 400 }
    );
  }

  return Response.json(result.data);
}
