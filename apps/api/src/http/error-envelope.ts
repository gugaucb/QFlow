import type { ApiErrorCode, ApiErrorEnvelope } from '@qflow/contracts';

/** Builds the canonical QFlow API error envelope with UTC server_now. */
export function createErrorEnvelope(
  requestId: string,
  code: ApiErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ApiErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
      request_id: requestId,
    },
    server_now: new Date().toISOString(),
  };
}
