import { objectIdSchema } from './children.js';
import type { ActionCard } from './actions.js';

const uuid = objectIdSchema.properties.id;
const targetTypes = ['memory', 'action'] as const;
const targetFields = {
  targetType: { type: 'string', enum: targetTypes },
  targetId: uuid,
} as const;
const token = {
  type: 'string',
  pattern: '^\\d{13}\\.[0-9a-f]{64}\\.[0-9a-f]{64}$',
} as const;
const timestamp = { type: 'string', format: 'date-time' } as const;
const count = { type: 'integer', minimum: 0 } as const;
const counts = {
  type: 'object',
  additionalProperties: false,
  required: [
    'conversations',
    'activeRuns',
    'summaries',
    'actions',
    'attachments',
  ],
  properties: {
    conversations: count,
    activeRuns: count,
    summaries: count,
    actions: count,
    attachments: count,
  },
} as const;

const actionCounts = {
  ...counts,
  required: [...counts.required, 'feedbacks'],
  properties: { ...counts.properties, feedbacks: count },
} as const;

export type MemoryDeletionTarget = { targetType: 'memory'; targetId: string };
export type ActionDeletionTarget = { targetType: 'action'; targetId: string };
export type DataDeletionTarget = MemoryDeletionTarget | ActionDeletionTarget;
export type DataDeletionConfirm = DataDeletionTarget & {
  operationId: string;
  previewToken: string;
};
export type DataDeletionCounts = Record<keyof typeof counts.properties, number>;
export type ActionDeletionCounts = DataDeletionCounts & { feedbacks: number };
type PreviewFields = {
  keepsChatHistory: true;
  previewToken: string;
  expiresAt: string;
};
export type MemoryDeletionPreview = MemoryDeletionTarget &
  PreviewFields & {
    memoryText: string;
    child: { id: string; displayName: string };
    affected: DataDeletionCounts;
    resetsChatContext: true;
  };
export type ActionDeletionPreview = ActionDeletionTarget &
  PreviewFields & {
    action: Pick<ActionCard, 'title' | 'subjectName' | 'sourceState'>;
    affected: ActionDeletionCounts;
    resetsChatContext: boolean;
  };
export type DataDeletionPreview = MemoryDeletionPreview | ActionDeletionPreview;
type ReceiptFields = {
  operationId: string;
  status: 'completed';
  completedAt: string;
};
export type DataDeletionReceipt = ReceiptFields &
  (
    | (MemoryDeletionTarget & { affected: DataDeletionCounts })
    | (ActionDeletionTarget & { affected: ActionDeletionCounts })
  );

export const dataDeletionTargetSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['targetType', 'targetId'],
  properties: targetFields,
} as const;
export const dataDeletionConfirmSchema = {
  ...dataDeletionTargetSchema,
  required: ['targetType', 'targetId', 'operationId', 'previewToken'],
  properties: { ...targetFields, operationId: uuid, previewToken: token },
} as const;
export const actionDeletionTargetSchema = {
  ...dataDeletionTargetSchema,
  properties: {
    ...targetFields,
    targetType: { type: 'string', const: 'action' },
  },
} as const;
const previewFields = {
  ...targetFields,
  keepsChatHistory: { type: 'boolean', const: true },
  previewToken: token,
  expiresAt: timestamp,
} as const;
const previewRequired = [
  ...dataDeletionTargetSchema.required,
  'affected',
  'keepsChatHistory',
  'resetsChatContext',
  'previewToken',
  'expiresAt',
] as const;
const memoryPreviewSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...previewRequired, 'memoryText', 'child'],
  properties: {
    ...previewFields,
    targetType: { type: 'string', const: 'memory' },
    memoryText: { type: 'string' },
    child: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'displayName'],
      properties: { id: uuid, displayName: { type: 'string' } },
    },
    affected: counts,
    resetsChatContext: { type: 'boolean', const: true },
  },
} as const;
const actionPreviewSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...previewRequired, 'action'],
  properties: {
    ...previewFields,
    targetType: { type: 'string', const: 'action' },
    action: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'subjectName', 'sourceState'],
      properties: {
        title: { type: 'string' },
        subjectName: { type: 'string' },
        sourceState: {
          type: 'string',
          enum: ['available', 'needs_review', 'unavailable'],
        },
      },
    },
    affected: actionCounts,
    resetsChatContext: { type: 'boolean' },
  },
} as const;
export const dataDeletionPreviewSchema = {
  oneOf: [memoryPreviewSchema, actionPreviewSchema],
} as const;

const receiptSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'targetType',
    'targetId',
    'operationId',
    'status',
    'affected',
    'completedAt',
  ],
  properties: {
    ...targetFields,
    operationId: uuid,
    status: { type: 'string', const: 'completed' },
    completedAt: timestamp,
  },
} as const;
export const dataDeletionReceiptSchema = {
  oneOf: [
    {
      ...receiptSchema,
      properties: {
        ...receiptSchema.properties,
        targetType: { type: 'string', const: 'memory' },
        affected: counts,
      },
    },
    {
      ...receiptSchema,
      properties: {
        ...receiptSchema.properties,
        targetType: { type: 'string', const: 'action' },
        affected: actionCounts,
      },
    },
  ],
} as const;
