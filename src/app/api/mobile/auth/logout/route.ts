import { authenticateMobileRequest } from "@/modules/mobile/presentation/auth-guard";
import { errorResponse, jsonError } from "@/modules/mobile/presentation/http";
import { isErr } from "@/shared/kernel/result";

export const dynamic = "force-dynamic";

/**
 * POST /api/mobile/auth/logout — cabut sesi Supabase mobile (Bearer token).
 */
export async function POST(request: Request) {
  let body: unknown = {};
  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      body = JSON.parse(text);
    }
  } catch {
    return jsonError("Body tidak valid", 400, "VALIDATION_ERROR");
  }

  const auth = await authenticateMobileRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const result = await auth.container.mobile.logout.execute(
      body,
      auth.accessToken
    );
    if (isErr(result)) {
      return errorResponse(result.error);
    }
    return Response.json({ ok: true });
  } catch {
    return jsonError("Terjadi kesalahan pada server", 500, "INTERNAL_ERROR");
  }
}
