import { getMobileAuthContainer } from "@/di/container";
import { errorResponse, jsonError } from "@/modules/mobile/presentation/http";
import { isErr } from "@/shared/kernel/result";

export const dynamic = "force-dynamic";

/**
 * POST /api/mobile/auth/refresh — perbarui sesi mobile dengan refresh_token.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Body tidak valid", 400, "VALIDATION_ERROR");
  }

  try {
    const container = getMobileAuthContainer();
    const result = await container.mobile.refreshSession.execute(body);
    if (isErr(result)) {
      return errorResponse(result.error);
    }
    return Response.json(result.data);
  } catch {
    return jsonError("Terjadi kesalahan pada server", 500, "INTERNAL_ERROR");
  }
}
