import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
  type DomainError,
} from "@/shared/kernel/errors";
import {
  InvalidCredentialsError,
  InvalidTokenError,
  UserInactiveError,
  UserNotFoundError,
} from "@/modules/iam/domain/errors";

export function jsonError(
  message: string,
  status: number,
  code?: string
): Response {
  const body: { message: string; code?: string } = { message };
  if (code) {
    body.code = code;
  }
  return Response.json(body, { status });
}

export function jsonOk(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export interface MappedDomainError {
  status: number;
  message: string;
  code?: string;
}

export function mapDomainError(error: DomainError): MappedDomainError {
  if (error instanceof ValidationError) {
    return { status: 400, message: error.message, code: error.code };
  }
  if (
    error instanceof InvalidCredentialsError ||
    error instanceof InvalidTokenError ||
    error instanceof UserNotFoundError
  ) {
    return { status: 401, message: error.message, code: error.code };
  }
  if (
    error instanceof UserInactiveError ||
    error instanceof AuthorizationError
  ) {
    return { status: 403, message: error.message, code: error.code };
  }
  if (error instanceof NotFoundError) {
    return { status: 404, message: error.message, code: error.code };
  }
  if (error instanceof ConflictError) {
    return { status: 409, message: error.message, code: error.code };
  }
  return {
    status: 500,
    message: "Terjadi kesalahan pada server",
    code: "INTERNAL_ERROR",
  };
}

export function errorResponse(error: DomainError): Response {
  const mapped = mapDomainError(error);
  return jsonError(mapped.message, mapped.status, mapped.code);
}
