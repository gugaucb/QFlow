import { z } from 'zod';
import { QFLOW_ERROR_CODES } from '@qflow/domain';
import { isoDateTimeSchema } from './common.js';

export const apiErrorCodeSchema = z.enum(QFLOW_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorBodySchema = z.object({
  code: apiErrorCodeSchema,
  message: z.string().min(1),
  details: z.record(z.unknown()).optional(),
  request_id: z.string().min(1),
});

export const apiErrorEnvelopeSchema = z.object({
  error: apiErrorBodySchema,
  server_now: isoDateTimeSchema,
});

export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export function createSuccessEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema,
    server_now: isoDateTimeSchema,
  });
}

export interface ApiSuccessEnvelope<T> {
  data: T;
  server_now: string;
}
