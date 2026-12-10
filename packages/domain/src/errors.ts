import type { QFlowErrorCode } from './constants.js';

/** Typed domain error carrying a canonical QFlow error code. */
export class DomainError extends Error {
  readonly code: QFlowErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: QFlowErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}
