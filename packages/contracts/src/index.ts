export const healthResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['status'],
  properties: { status: { type: 'string', const: 'ok' } },
} as const;

export type HealthResponse = {
  status: typeof healthResponseSchema.properties.status.const;
};

export function isHealthResponse(value: unknown): value is HealthResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    'status' in value &&
    value.status === healthResponseSchema.properties.status.const
  );
}

export const apiErrorSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message'],
  properties: {
    code: {
      type: 'string',
      enum: [
        'NOT_FOUND',
        'BAD_REQUEST',
        'INTERNAL_ERROR',
        'UNAUTHORIZED',
        'FORBIDDEN',
        'AUTH_FAILED',
        'REGISTRATION_CLOSED',
        'RATE_LIMITED',
        'CONFLICT',
        'AGE_CONFIRMATION_REQUIRED',
        'MODEL_DISABLED',
      ],
    },
    message: { type: 'string' },
  },
} as const;

export type ApiError = {
  code: (typeof apiErrorSchema.properties.code.enum)[number];
  message: string;
};

export * from './account.js';
export * from './auth-validation.js';
export * from './children.js';
export * from './streaming.js';
export * from './chat.js';
export * from './knowledge-admin.js';

export * from './knowledge-chat.js';
export * from './activity.js';

export * from './actions.js';
export * from './memories.js';
export * from './data-deletions.js';
export * from './account-deletion.js';

export * from './discover.js';
