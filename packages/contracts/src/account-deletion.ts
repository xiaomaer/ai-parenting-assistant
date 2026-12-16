const timestamp = { type: 'string', format: 'date-time' } as const;
const count = { type: 'integer', minimum: 0 } as const;
const receiptToken = { type: 'string', pattern: '^[0-9a-f]{64}$' } as const;
const previewToken = {
  type: 'string',
  pattern: '^\\d{13}\\.[0-9a-f]{64}\\.[0-9a-f]{64}$',
} as const;

const counts = {
  profiles: count,
  conversations: count,
  actions: count,
  categoryFollows: count,
  memories: count,
  activeRuns: count,
  sessions: count,
} as const;

export type AccountDeletionCounts = Record<keyof typeof counts, number>;
export type AccountDeletionPreview = {
  affected: AccountDeletionCounts;
  expiresAt: string;
  previewToken: string;
  receiptToken: string;
};
export type AccountDeletionConfirm = {
  password: string;
  previewToken: string;
  receiptToken: string;
};
export type AccountDeletionReceiptQuery = { receiptToken: string };
export type AccountDeletionReceipt = { completedAt: string };

export const accountDeletionPreviewSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['affected', 'expiresAt', 'previewToken', 'receiptToken'],
  properties: {
    affected: {
      type: 'object',
      additionalProperties: false,
      required: Object.keys(counts),
      properties: counts,
    },
    expiresAt: timestamp,
    previewToken,
    receiptToken,
  },
} as const;

export const accountDeletionConfirmSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['password', 'previewToken', 'receiptToken'],
  properties: {
    password: { type: 'string', minLength: 1, maxLength: 128 },
    previewToken,
    receiptToken,
  },
} as const;

export const accountDeletionReceiptQuerySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['receiptToken'],
  properties: { receiptToken },
} as const;

export const accountDeletionReceiptSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['completedAt'],
  properties: { completedAt: timestamp },
} as const;
