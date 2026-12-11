import {
  ageSchema,
  ageInMonths,
  todayInShanghai,
  type Age,
} from './children.js';
import type { KnowledgeReference } from './streaming.js';

const uuid = { type: 'string', format: 'uuid' } as const;
const version = { type: 'integer', minimum: 1 } as const;

const text = (maxLength: number, required = false) => ({
  type: 'string',
  maxLength,
  ...(required ? { minLength: 1, pattern: '\\S' } : {}),
});

export const attemptLabels = {
  not_tried: '未尝试',
  tried: '已尝试',
  unsuitable: '不适合',
} as const;
export const helpfulnessLabels = {
  helpful: '有帮助',
  unhelpful: '没帮助',
  uncertain: '暂不确定',
} as const;
export type ActionFeedback = {
  attempt: keyof typeof attemptLabels | null;
  helpfulness: keyof typeof helpfulnessLabels | null;
  reason: string;
};
export type ActionFields = { title: string; steps: string; conditions: string };
export type ActionSource = {
  runId: string;
  messageId: string;
  conversationId: string;
  conversationVersion: number;
  resultHash: string;
};
export type ActionCard = ActionFields & {
  id: string;
  version: number;
  source: ActionSource;
  subjectName: string;
  age: Age | null;
  sourceCreatedAt: string;
  createdAt: string;
  updatedAt: string;
  feedback: ActionFeedback;
  sourceState: 'available' | 'needs_review' | 'unavailable';
  knowledgeUsed: boolean;
  references: KnowledgeReference[];
};
export type ActionDraft = ActionFields & {
  source: ActionSource;
  subjectName: string;
  age: Age | null;
  sourceCreatedAt: string;
  knowledgeUsed: boolean;
  references: KnowledgeReference[];
};
export type ActionCreate = ActionFields & {
  operationId: string;
  source: ActionSource;
};
export type ActionUpdate = ActionFields & {
  operationId: string;
  expectedVersion: number;
};
export type ActionFeedbackUpdate = ActionFeedback & {
  operationId: string;
  expectedVersion: number;
};
export const feedbackFields = ['attempt', 'helpfulness', 'reason'] as const;
export type ActionContext = {
  actionId: string;
  expectedVersion: number;
  excerpt: string;
  feedbackFields: (typeof feedbackFields)[number][];
};
export type ActionContinue = {
  expectedVersion: number;
  expectedConversationVersion: number;
  excerpt: string;
  feedbackFields: ActionContext['feedbackFields'];
  confirmation?: {
    operationId: string;
    expectedChildVersion?: number;
    age: Age | null;
  };
};
export type ActionContinuation = {
  state: 'ready' | 'confirmation_required';
  conversationId: string;
  expectedConversationVersion: number;
  childVersion: number | null;
  current: { subjectName: string; age: Age | null; startedAt: string };
  proposed: { subjectName: string; age: Age | null; startedAt: string };
  actionContext: ActionContext;
};
const fields = {
  title: text(120, true),
  steps: text(10000, true),
  conditions: text(2000),
};
export const actionSourceSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'runId',
    'messageId',
    'conversationId',
    'conversationVersion',
    'resultHash',
  ],
  properties: {
    runId: uuid,
    messageId: uuid,
    conversationId: uuid,
    conversationVersion: version,
    resultHash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  },
} as const;
const selection = {
  excerpt: text(4000, true),
  feedbackFields: {
    type: 'array',
    maxItems: 3,
    uniqueItems: true,
    items: { type: 'string', enum: feedbackFields },
  },
} as const;
export const actionContextSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['actionId', 'expectedVersion', 'excerpt', 'feedbackFields'],
  properties: { actionId: uuid, expectedVersion: version, ...selection },
} as const;
export const actionCreateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['operationId', 'source', 'title', 'steps', 'conditions'],
  properties: { operationId: uuid, source: actionSourceSchema, ...fields },
} as const;
export const actionUpdateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['operationId', 'expectedVersion', 'title', 'steps', 'conditions'],
  properties: { operationId: uuid, expectedVersion: version, ...fields },
} as const;
export const actionFeedbackSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'operationId',
    'expectedVersion',
    'attempt',
    'helpfulness',
    'reason',
  ],
  properties: {
    operationId: uuid,
    expectedVersion: version,
    attempt: {
      anyOf: [
        { type: 'string', enum: Object.keys(attemptLabels) },
        { type: 'null' },
      ],
    },
    helpfulness: {
      anyOf: [
        { type: 'string', enum: Object.keys(helpfulnessLabels) },
        { type: 'null' },
      ],
    },
    reason: text(1000),
  },
} as const;
export const actionContinueSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'expectedVersion',
    'expectedConversationVersion',
    'excerpt',
    'feedbackFields',
  ],
  properties: {
    expectedVersion: version,
    expectedConversationVersion: version,
    ...selection,
    confirmation: {
      type: 'object',
      additionalProperties: false,
      required: ['operationId', 'age'],
      properties: {
        operationId: uuid,
        expectedChildVersion: version,
        age: { anyOf: [...ageSchema.anyOf, { type: 'null' }] },
      },
    },
  },
} as const;

export function getActionFieldsError(value: ActionFields) {
  if (!value.title.trim() || value.title.length > 120)
    return '标题请填写 1–120 字';
  if (!value.steps.trim() || value.steps.length > 10000)
    return '行动步骤请填写 1–10000 字';
  if (value.conditions.length > 2000) return '适用条件请控制在 2000 字以内';
  return getActionTextError(Object.values(value).join('\n'));
}

export function getActionTextError(value: string) {
  return /\u0000|<\/?[a-z][^>]*>/i.test(value)
    ? '请使用普通文字，不要填写 HTML'
    : '';
}

// 同时用于界面外发预览和后端构建，反馈取服务器保存的当前版本。
export function actionAttachment(card: ActionCard, context: ActionContext) {
  return JSON.stringify({
    kind: 'user-selected-historical-action',
    historicalDate: card.sourceCreatedAt,
    historicalAgeMonths: card.age
      ? ageInMonths(card.age, todayInShanghai(new Date(card.sourceCreatedAt)))
      : null,
    excerpt: context.excerpt,
    feedback: Object.fromEntries(
      context.feedbackFields.map((key) => [key, card.feedback[key]]),
    ),
  });
}

export function getActionAttachmentError(value: string) {
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  if (bytes > 4000)
    return '本次带入内容超过 4000 字节，请缩短选定步骤或减少反馈';
  return getActionTextError(value);
}
