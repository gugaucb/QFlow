import type postgres from 'postgres';
import type {
  ApiErrorCode,
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
} from '@qflow/contracts';

/** Typed HTTP error mapped directly to the canonical QFlow error envelope. */
export class ApiHttpError extends Error {
  readonly statusCode: number;
  readonly code: ApiErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiHttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/** Converts a Date or ISO timestamp string returned by PostgreSQL into ISO-8601 UTC. */
export function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Extracts a PostgreSQL SQLSTATE error code from a postgres.js or wrapped error. */
export function extractPgCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null) {
    if ('code' in error && typeof error.code === 'string') {
      return error.code;
    }
    if ('cause' in error) {
      return extractPgCode((error as { cause?: unknown }).cause);
    }
  }
  return undefined;
}

/** Queries PostgreSQL authoritative UTC NOW() as an ISO-8601 string. */
export async function fetchServerNow(sql: postgres.Sql): Promise<string> {
  const rows = await sql<{ server_now: Date | string }[]>`SELECT NOW() AS server_now`;
  const raw = rows[0]?.server_now;
  return raw !== undefined ? toIsoString(raw) : new Date().toISOString();
}

/** Builds the canonical QFlow API error envelope with UTC server_now. */
export function createErrorEnvelope(
  requestId: string,
  code: ApiErrorCode,
  message: string,
  details?: Record<string, unknown>,
  serverNow: string = new Date().toISOString(),
): ApiErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      request_id: requestId,
    },
    server_now: serverNow,
  };
}

/** Builds the canonical QFlow API success envelope with authoritative server_now. */
export function createSuccessEnvelope<T>(
  data: T,
  serverNow: string,
): ApiSuccessEnvelope<T> {
  return {
    data,
    server_now: serverNow,
  };
}
