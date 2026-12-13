import type { ApiErrorCode, ApiErrorEnvelope } from '@qflow/contracts';

export class ApiTransportError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;
  readonly serverNow?: string;

  constructor(params: {
    status: number;
    code: ApiErrorCode;
    message: string;
    details?: Record<string, unknown>;
    requestId?: string;
    serverNow?: string;
  }) {
    super(params.message);
    this.name = 'ApiTransportError';
    this.status = params.status;
    this.code = params.code;
    if (params.details !== undefined) {
      this.details = params.details;
    }
    if (params.requestId !== undefined) {
      this.requestId = params.requestId;
    }
    if (params.serverNow !== undefined) {
      this.serverNow = params.serverNow;
    }
  }
}

export function buildApiTransportError(
  status: number,
  errEnvelope: Partial<ApiErrorEnvelope>,
  fallbackMessage: string,
): ApiTransportError {
  return new ApiTransportError({
    status,
    code: errEnvelope.error?.code ?? 'INTERNAL_ERROR',
    message: errEnvelope.error?.message ?? fallbackMessage,
    ...(errEnvelope.error?.details !== undefined
      ? { details: errEnvelope.error.details }
      : {}),
    ...(errEnvelope.error?.request_id !== undefined
      ? { requestId: errEnvelope.error.request_id }
      : {}),
    ...(errEnvelope.server_now !== undefined
      ? { serverNow: errEnvelope.server_now }
      : {}),
  });
}
