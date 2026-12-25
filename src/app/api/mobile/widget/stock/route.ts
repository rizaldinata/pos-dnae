import {
  authenticateMobileRequest,
  mobilePermissionErrorResponse,
} from "@/modules/mobile/presentation/auth-guard";
import { errorResponse, jsonError } from "@/modules/mobile/presentation/http";
import { isErr } from "@/shared/kernel/result";

export const dynamic = "force-dynamic";

/**
 * GET /api/mobile/widget/stock — daftar stok semua varian produk untuk widget
 * home Android. Ringan, tanpa paginasi: setiap item berisi nama varian, stok,
 * `min_stock`, dan `status` (normal/menipis/habis) agar klien bisa mewarnai.
 */
export async function GET(request: Request) {
  const auth = await authenticateMobileRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const denied = mobilePermissionErrorResponse(auth.user, "stock.manage");
  if (denied) {
    return denied;
  }

  try {
    const result = await auth.container.mobile.getStockWidget.execute();
    if (isErr(result)) {
      return errorResponse(result.error);
    }
    const response = Response.json(result.data);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return jsonError("Terjadi kesalahan pada server", 500, "INTERNAL_ERROR");
  }
}
