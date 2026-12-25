import { authenticateMobileRequest } from "@/modules/mobile/presentation/auth-guard";
import { errorResponse, jsonError } from "@/modules/mobile/presentation/http";
import { isErr } from "@/shared/kernel/result";

export const dynamic = "force-dynamic";

async function parseJsonBody(
  request: Request
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return {
      ok: false,
      response: jsonError("Body tidak valid", 400, "VALIDATION_ERROR"),
    };
  }
}

/**
 * POST /api/mobile/devices — registrasi/upsert token perangkat FCM.
 */
export async function POST(request: Request) {
  const auth = await authenticateMobileRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const body = await parseJsonBody(request);
  if (!body.ok) {
    return body.response;
  }

  try {
    const result =
      await auth.container.notifications.registerDeviceToken.execute(
        auth.user.id,
        body.value
      );
    if (isErr(result)) {
      return errorResponse(result.error);
    }
    return Response.json(result.data);
  } catch {
    return jsonError("Terjadi kesalahan pada server", 500, "INTERNAL_ERROR");
  }
}

/**
 * DELETE /api/mobile/devices — nonaktifkan token perangkat milik user.
 */
export async function DELETE(request: Request) {
  const auth = await authenticateMobileRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  const body = await parseJsonBody(request);
  if (!body.ok) {
    return body.response;
  }

  try {
    const result =
      await auth.container.notifications.deactivateDeviceToken.execute(
        auth.user.id,
        body.value
      );
    if (isErr(result)) {
      return errorResponse(result.error);
    }
    return Response.json({ ok: true });
  } catch {
    return jsonError("Terjadi kesalahan pada server", 500, "INTERNAL_ERROR");
  }
}
