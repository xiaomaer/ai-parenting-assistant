import { objectIdSchema } from './children.js';
import type { ActionCard } from './actions.js';

const uuid = objectIdSchema.properties.id;
const receiptTargetTypes = ['action', 'conversation', 'child'] as const;
const targetTypes = ['memory', ...receiptTargetTypes] as const;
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

const conversationDataCounts = {
  ...actionCounts,
  required: [
    ...actionCounts.required,
    'messages',
    'backgrounds',
    'privateReferences',
    'memories',
  ],
  properties: {
    ...actionCounts.properties,
    messages: count,
    backgrounds: count,
    privateReferences: count,
    memories: count,
  },
} as const;

const conversationCounts = {
  ...conversationDataCounts,
  required: [...conversationDataCounts.required, 'resetConversations'],
  properties: {
    ...conversationDataCounts.properties,
    resetConversations: count,
  },
} as const;

export type MemoryDeletionTarget = { targetType: 'memory'; targetId: string };
export type ActionDeletionTarget = { targetType: 'action'; targetId: string };
export type ConversationDeletionTarget = {
  targetType: 'conversation';
  targetId: string;
};
export type ChildDeletionTarget = { targetType: 'child'; targetId: string };
export type DataDeletionReceiptTarget =
  ActionDeletionTarget | ConversationDeletionTarget | ChildDeletionTarget;
export type DataDeletionTarget =
  MemoryDeletionTarget | DataDeletionReceiptTarget;
export type DataDeletionConfirm = DataDeletionTarget & {
  operationId: string;
  previewToken: string;
};
export type DataDeletionCounts = Record<keyof typeof counts.properties, number>;
export type ActionDeletionCounts = DataDeletionCounts & { feedbacks: number };
export type ConversationDeletionCounts = Record<
  keyof typeof conversationCounts.properties,
  number
>;
export type ChildDeletionCounts = Record<
  keyof typeof conversationDataCounts.properties,
  number
>;
type PreviewFields = {
  previewToken: string;
  expiresAt: string;
};
export type MemoryDeletionPreview = MemoryDeletionTarget &
  PreviewFields & {
    memoryText: string;
    child: { id: string; displayName: string };
    affected: DataDeletionCounts;
    keepsChatHistory: true;
    resetsChatContext: true;
  };
export type ActionDeletionPreview = ActionDeletionTarget &
  PreviewFields & {
    action: Pick<ActionCard, 'title' | 'subjectName' | 'sourceState'>;
    affected: ActionDeletionCounts;
    keepsChatHistory: true;
    resetsChatContext: boolean;
  };
export type ConversationDeletionPreview = ConversationDeletionTarget &
  PreviewFields & {
    conversation: {
      question: string;
      subjectName: string;
      kind: 'child' | 'temporary';
      createdAt: string;
    };
    affected: ConversationDeletionCounts;
    keepsChatHistory: false;
    resetsChatContext: boolean;
  };
export type ChildDeletionPreview = ChildDeletionTarget &
  PreviewFields & {
    child: { id: string; displayName: string };
    affected: ChildDeletionCounts;
    keepsChatHistory: false;
    resetsChatContext: false;
  };
export type DataDeletionPreview =
  | MemoryDeletionPreview
  | ActionDeletionPreview
  | ConversationDeletionPreview
  | ChildDeletionPreview;
type ReceiptFields = {
  operationId: string;
  status: 'completed';
  completedAt: string;
};
export type DataDeletionReceipt = ReceiptFields &
  (
    | (MemoryDeletionTarget & { affected: DataDeletionCounts })
    | (ActionDeletionTarget & { affected: ActionDeletionCounts })
    | (ConversationDeletionTarget & { affected: ConversationDeletionCounts })
    | (ChildDeletionTarget & { affected: ChildDeletionCounts })
  );
export type RecoverableDataDeletionReceipt = Extract<
  DataDeletionReceipt,
  DataDeletionReceiptTarget
>;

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
export const dataDeletionReceiptTargetSchema = {
  ...actionDeletionTargetSchema,
  properties: {
    ...actionDeletionTargetSchema.properties,
    targetType: { type: 'string', enum: receiptTargetTypes },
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
const conversationPreviewSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...previewRequired, 'conversation'],
  properties: {
    ...previewFields,
    targetType: { type: 'string', const: 'conversation' },
    conversation: {
      type: 'object',
      additionalProperties: false,
      required: ['question', 'subjectName', 'kind', 'createdAt'],
      properties: {
        question: { type: 'string' },
        subjectName: { type: 'string' },
        kind: { type: 'string', enum: ['child', 'temporary'] },
        createdAt: timestamp,
      },
    },
    affected: conversationCounts,
    keepsChatHistory: { type: 'boolean', const: false },
    resetsChatContext: { type: 'boolean' },
  },
} as const;
const childPreviewSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...previewRequired, 'child'],
  properties: {
    ...previewFields,
    targetType: { type: 'string', const: 'child' },
    child: memoryPreviewSchema.properties.child,
    affected: conversationDataCounts,
    keepsChatHistory: { type: 'boolean', const: false },
    resetsChatContext: { type: 'boolean', const: false },
  },
} as const;
export const dataDeletionPreviewSchema = {
  oneOf: [
    memoryPreviewSchema,
    actionPreviewSchema,
    conversationPreviewSchema,
    childPreviewSchema,
  ],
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
const actionReceiptSchema = {
  ...receiptSchema,
  properties: {
    ...receiptSchema.properties,
    targetType: { type: 'string', const: 'action' },
    affected: actionCounts,
  },
} as const;
const conversationReceiptSchema = {
  ...receiptSchema,
  properties: {
    ...receiptSchema.properties,
    targetType: { type: 'string', const: 'conversation' },
    affected: conversationCounts,
  },
} as const;
const childReceiptSchema = {
  ...receiptSchema,
  properties: {
    ...receiptSchema.properties,
    targetType: { type: 'string', const: 'child' },
    affected: conversationDataCounts,
  },
} as const;
export const recoverableDataDeletionReceiptSchema = {
  oneOf: [actionReceiptSchema, conversationReceiptSchema, childReceiptSchema],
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
    ...recoverableDataDeletionReceiptSchema.oneOf,
  ],
} as const;
