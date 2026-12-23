import { actionContextSchema, type ActionContext } from './actions.js';
import { memoryContextSchema, type MemoryContext } from './memories.js';
import {
  knowledgeChatSchema,
  knowledgeChatV2Schema,
  citationSchema,
  isKnowledgeChatAnswer,
  isAnswerCitation,
  type KnowledgeChatAnswer,
  type AnswerCitation,
} from './knowledge-chat.js';
import { activitySchema, isRunActivity, type RunActivity } from './activity.js';
export const demoScenarios = {
  play: {
    label: '亲子游戏',
    prompt:
      '虚构演示：为一个三岁孩子设计一个不需购买材料、由家长陪同的室内轮流游戏。只提供一般游戏步骤、注意事项和观察点，不作个案诊断。',
  },
  reading: {
    label: '亲子共读',
    prompt:
      '虚构演示：为一个五岁孩子介绍亲子共读时轮流讲故事的一般方法。不包含任何真实个人资料，不作能力评估或诊断。',
  },
  routine: {
    label: '日常整理',
    prompt:
      '虚构演示：介绍家长陪同一个两岁孩子收拾玩具的一般游戏方法，强调温和邀请与安全陪同。不作个案诊断。',
  },
} as const;
export type DemoScenario = keyof typeof demoScenarios;
export const demoSystemPrompt =
  '你在进行养育助手的通用虚构场景演示。只用中文输出 2–4 个可独立理解的简短语义块，按行动、原因、观察点组织。不作诊断、不提供药物剂量、不编造引文或链接，不输出 HTML。citationIds 必须为空数组，appliesTo 必须为 general。';
export type ModelMode = 'disabled' | 'fixture' | 'google' | 'remote';
export type ModelInfo = {
  mode: ModelMode;
  model: string;
  scenarios: typeof demoScenarios;
};

const demoRunCreateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['operationId', 'expectedVersion', 'scenario'],
  properties: {
    operationId: { type: 'string', format: 'uuid' },
    expectedVersion: { type: 'integer', minimum: 1 },
    scenario: { type: 'string', enum: Object.keys(demoScenarios) },
  },
} as const;
export type DiscoveryRef = Pick<
  import('./discover.js').DiscoveryItem,
  'sourceId' | 'version'
>;
export const runCreateSchema = {
  oneOf: [
    demoRunCreateSchema,
    {
      type: 'object',
      additionalProperties: false,
      required: ['operationId', 'expectedVersion', 'message'],
      properties: {
        operationId: { type: 'string', format: 'uuid' },
        expectedVersion: { type: 'integer', minimum: 1 },
        message: {
          type: 'string',
          minLength: 1,
          maxLength: 1000,
          pattern: '\\S',
        },
        actionContext: actionContextSchema,
        memoryContext: memoryContextSchema,
        discoveryRef: {
          type: 'object',
          additionalProperties: false,
          required: ['sourceId', 'version'],
          properties: {
            sourceId: { type: 'string', minLength: 1, maxLength: 128 },
            version: { type: 'string', pattern: '^[1-9][0-9]{0,9}$' },
          },
        },
        replacesRunId: { type: 'string', format: 'uuid' },
        expectedHeadId: { type: 'string', format: 'uuid' },
      },
    },
  ],
} as const;
export type RunCreate = { operationId: string; expectedVersion: number } & (
  | { scenario: DemoScenario; message?: never }
  | {
      message: string;
      scenario?: never;
      actionContext?: ActionContext;
      memoryContext?: MemoryContext;
      discoveryRef?: DiscoveryRef;
      replacesRunId?: string;
      expectedHeadId?: string;
    }
);
export const activeRunStatuses = [
  'running',
  'streaming',
  'validating',
] as const;
export const terminalRunStatuses = [
  'completed',
  'limited',
  'cancelled',
  'failed',
  'rejected',
] as const;
export type TerminalRunStatus = (typeof terminalRunStatuses)[number];
export type RunStatus = (typeof activeRunStatuses)[number] | TerminalRunStatus;
export const runReasons = [
  'OK',
  'USER_CANCELLED',
  'DISCONNECTED',
  'SESSION_ENDED',
  'CONTEXT_CHANGED',
  'TIMEOUT',
  'SERVER_SHUTDOWN',
  'UPSTREAM_ERROR',
  'UPSTREAM_BUSY',
  'UPSTREAM_NETWORK',
  'UPSTREAM_CONFIGURATION',
  'UPSTREAM_RESPONSE_ERROR',
  'KNOWLEDGE_SERVICE_ERROR',
  'UPSTREAM_LIMITED',
  'CHECK_FAILED',
  'KNOWLEDGE_UNAVAILABLE',
  'KNOWLEDGE_NEEDS_CONTEXT',
  'CONTEXT_SUMMARY_UNAVAILABLE',
  'CONTEXT_NEEDS_INPUT',
  'MEMORY_CONTEXT_TOO_LONG',
  'ANSWER_UNSUPPORTED',
  'ANSWER_REVIEW_UNAVAILABLE',
  'INTERRUPTED',
] as const;
export type RunReason = (typeof runReasons)[number];
export const runReasonMessages: Record<RunReason, string> = {
  CONTEXT_SUMMARY_UNAVAILABLE:
    '较早对话整理未完成，本次未生成回答。请稍后重新发送，或新建对话并补充关键信息。',
  CONTEXT_NEEDS_INPUT: '较早对话超出本次整理范围，请新建对话并补充关键信息。',
  MEMORY_CONTEXT_TOO_LONG:
    '加入记忆后超过本轮输入上限，请缩短问题或移除记忆后重试。',
  KNOWLEDGE_NEEDS_CONTEXT: '请补充你想继续讨论的问题主题，再试一次。',
  ANSWER_UNSUPPORTED:
    '回答存在依据不足或冲突处理问题，已撤回；请补充必要信息后重新提问。',
  ANSWER_REVIEW_UNAVAILABLE: '回答复核未完成，本次结果已撤回，请稍后重试。',
  OK: '演示完成；尚无知识依据闭环，不能保存为正式建议。',
  USER_CANCELLED: '已停止，本次结果未完成。',
  DISCONNECTED: '连接已断开，本次生成已停止。',
  SESSION_ENDED: '登录已失效，生成已停止。',
  CONTEXT_CHANGED: '背景资料已变化，原结果已失效，请重新加载。',
  TIMEOUT: '生成超时，已停止。',
  SERVER_SHUTDOWN: '服务已停止，本次结果未完成。',
  UPSTREAM_ERROR: '模型暂时不可用，本次结果未完成。',
  UPSTREAM_BUSY: '回答生成服务繁忙，本次未完成，请稍后再试。',
  UPSTREAM_NETWORK: '连接回答生成服务失败，本次未完成，请稍后再试。',
  UPSTREAM_CONFIGURATION: '回答生成服务配置或访问权限异常，请检查后端配置。',
  UPSTREAM_RESPONSE_ERROR: '回答生成服务返回异常或未完整结束，本次结果未完成。',
  KNOWLEDGE_SERVICE_ERROR:
    '知识检索服务调用失败，本次未完成，请稍后重试或检查后端错误记录。',
  UPSTREAM_LIMITED: '服务额度受限，已停止，请等待额度恢复后再试。',
  CHECK_FAILED: '内容检查未通过，已撤回本次结果。',
  KNOWLEDGE_UNAVAILABLE:
    '当前没有足够、有效且适龄的知识依据，请补充一般性问题或稍后重试。',
  INTERRUPTED: '上次运行已中断，不会自动重新生成。',
};
export type BlockContent = {
  type: 'action' | 'context' | 'observe';
  text: string;
  citationIds: string[];
  appliesTo: 'general';
};
export type AnswerBlock = BlockContent & { blockId: string; order: number };
export type PrototypeAnswer = {
  text?: string;
  reasoning?: string;
  messageId: string;
  blocks: AnswerBlock[];
  answerType: 'prototype';
  prototype: true;
  saveAllowed: false;
};
export type ChatAnswer = Omit<
  PrototypeAnswer,
  'answerType' | 'prototype' | 'saveAllowed' | 'text'
> & {
  answerType: 'chat';
  formatVersion: 'chat-v1';
  text: string;
  prototype: false;
  saveAllowed: true;
  savePolicyVersion: 'user-confirmed-action-v1';
};
export type KnowledgeExcerptsAnswer = {
  messageId: string;
  answerType: 'knowledge-excerpts';
  templateVersion: 'knowledge-excerpts-v1';
  referenceIds: string[];
  prototype: true;
  saveAllowed: false;
};
export type RunResult =
  PrototypeAnswer | ChatAnswer | KnowledgeExcerptsAnswer | KnowledgeChatAnswer;
export type KnowledgeValidity = {
  state: 'verified' | 'invalidated' | 'untracked' | 'unavailable' | 'not_used';
  reason: 'SOURCE_UNAVAILABLE' | 'CONTEXT_RESET' | null;
  checkedAt: string;
};
export type RunView = {
  background?: {
    subjectName: string;
    age: import('./children.js').Age | null;
    startedAt: string;
    readOnly: boolean;
  };
  activity?: RunActivity[];
  knowledge?: KnowledgeValidity;
  references?: KnowledgeReference[];

  id: string;
  conversationId: string;
  operationId: string;
  conversationVersion: number;
  contextVersion: string;
  mode: 'fixture' | 'google' | 'remote';
  status: RunStatus;
  reason: RunReason | null;
  deadline: string;
  result: RunResult | null;
};
export type KnowledgeReference = {
  url?: string;
  version?: string;
  publishedAt?: string;
  id: string;
  sourceId: string;
  title: string;
  organization: string;
  excerpt: string;
  age: { minMonths: number; maxMonths: number };
  limitations: string;
  testMaterial: boolean;
};
type Envelope = {
  protocolVersion: 1 | 2 | 3;
  runId: string;
  seq: number;
  conversationVersion: number;
  contextVersion: string;
};
const progressPhases = [
  'correcting',
  'generating',
  'retrieving',
  'validating',
  'summarizing',
  'answering_after_weather',
] as const;
export type RunProgressPhase = (typeof progressPhases)[number];

export type StreamEvent = Envelope &
  (
    | {
        type: 'run.started';
        operationId: string;
        mode: 'fixture' | 'google' | 'remote';
      }
    | {
        type: 'run.progress';
        phase: RunProgressPhase;
      }
    | { type: 'reasoning.delta'; answerVersion: 1; delta: string }
    | { type: 'run.activity'; activity: RunActivity }
    | { type: 'answer.citation'; answerVersion: 1; citation: AnswerCitation }
    | { type: 'answer.delta'; answerVersion: 1; delta: string }
    | { type: 'answer.block'; answerVersion: 1; block: AnswerBlock }
    | {
        type: 'answer.retract';
        answerVersion: 1;
        blockIds: string[];
        reason: RunReason;
      }
    | { type: 'answer.final'; answerVersion: 1; result: RunResult }
    | {
        type: 'run.ended';
        status: TerminalRunStatus;
        reason: RunReason;
        recovery: 'none' | 'query' | 'new_operation';
      }
  );
export const streamEventTypes = [
  'run.activity',
  'answer.citation',
  'run.started',
  'run.progress',
  'reasoning.delta',
  'answer.delta',
  'answer.block',
  'answer.retract',
  'answer.final',
  'run.ended',
] as const;
const uuidSchema = { type: 'string', format: 'uuid' } as const;
const positiveSchema = { type: 'integer', minimum: 1 } as const;
const blockSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['blockId', 'order', 'type', 'text', 'citationIds', 'appliesTo'],
  properties: {
    blockId: uuidSchema,
    order: positiveSchema,
    type: { type: 'string', enum: ['action', 'context', 'observe'] },
    text: { type: 'string', minLength: 1, maxLength: 2000, pattern: '\\S' },
    citationIds: { type: 'array', items: { type: 'string' }, maxItems: 0 },
    appliesTo: { const: 'general', type: 'string' },
  },
} as const;
const prototypeResultSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['messageId', 'blocks', 'answerType', 'prototype', 'saveAllowed'],
  properties: {
    text: { type: 'string', minLength: 1, maxLength: 10000 },
    reasoning: {
      type: 'string',
      minLength: 1,
      maxLength: 10000,
      pattern: '\\S',
    },
    messageId: uuidSchema,
    blocks: { type: 'array', minItems: 1, maxItems: 8, items: blockSchema },
    answerType: { type: 'string', const: 'prototype' },
    prototype: { type: 'boolean', const: true },
    saveAllowed: { type: 'boolean', const: false },
  },
} as const;
const chatResultSchema = {
  ...prototypeResultSchema,
  required: [
    ...prototypeResultSchema.required,
    'text',
    'formatVersion',
    'savePolicyVersion',
  ],
  properties: {
    ...prototypeResultSchema.properties,
    answerType: { type: 'string', const: 'chat' },
    formatVersion: { type: 'string', const: 'chat-v1' },
    prototype: { type: 'boolean', const: false },
    saveAllowed: { type: 'boolean', const: true },
    savePolicyVersion: { type: 'string', const: 'user-confirmed-action-v1' },
  },
} as const;
const resultSchema = {
  oneOf: [
    prototypeResultSchema,
    knowledgeChatSchema,
    {
      type: 'object',
      additionalProperties: false,
      required: [
        'messageId',
        'answerType',
        'templateVersion',
        'referenceIds',
        'prototype',
        'saveAllowed',
      ],
      properties: {
        messageId: uuidSchema,
        answerType: { const: 'knowledge-excerpts', type: 'string' },
        templateVersion: { const: 'knowledge-excerpts-v1', type: 'string' },
        referenceIds: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          uniqueItems: true,
          items: { type: 'string', pattern: '^[a-f0-9]{64}$' },
        },
        prototype: { const: true, type: 'boolean' },
        saveAllowed: { const: false, type: 'boolean' },
      },
    },
    chatResultSchema,
    knowledgeChatV2Schema,
  ],
} as const;
const envelopeSchema = {
  protocolVersion: { type: 'integer', enum: [1, 2, 3] },
  runId: uuidSchema,
  seq: positiveSchema,
  conversationVersion: positiveSchema,
  contextVersion: { type: 'string', pattern: '^\\d+:\\d+$' },
} as const;

function eventSchema(
  type: (typeof streamEventTypes)[number],
  properties: Record<string, unknown>,
) {
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      ...Object.keys(envelopeSchema),
      'type',
      ...Object.keys(properties),
    ],
    ...(type === 'answer.final'
      ? {
          allOf: [
            {
              if: { properties: { protocolVersion: { const: 2 } } },
              then: {
                properties: {
                  result: {
                    oneOf: [
                      prototypeResultSchema,
                      knowledgeChatSchema,
                      resultSchema.oneOf[2],
                    ],
                  },
                },
              },
            },
            {
              if: { properties: { protocolVersion: { const: 1 } } },
              then: {
                properties: {
                  result: {
                    oneOf: [prototypeResultSchema, resultSchema.oneOf[2]],
                  },
                },
              },
            },
          ],
        }
      : {}),
    properties: {
      ...envelopeSchema,
      ...(['run.activity', 'answer.citation'].includes(type)
        ? { protocolVersion: { type: 'integer', enum: [2, 3] } }
        : {}),
      type: { type: 'string', const: type },
      ...properties,
    },
  };
}

export const streamEventSchema = {
  oneOf: [
    eventSchema('run.activity', { activity: activitySchema }),
    eventSchema('answer.citation', {
      answerVersion: { type: 'integer', const: 1 },
      citation: citationSchema,
    }),
    eventSchema('run.started', {
      operationId: uuidSchema,
      mode: { type: 'string', enum: ['fixture', 'google', 'remote'] },
    }),
    eventSchema('run.progress', {
      phase: {
        type: 'string',
        enum: progressPhases,
      },
    }),
    eventSchema('reasoning.delta', {
      answerVersion: { type: 'integer', const: 1 },
      delta: { type: 'string', minLength: 1, maxLength: 2000 },
    }),
    eventSchema('answer.delta', {
      answerVersion: { type: 'integer', const: 1 },
      delta: { type: 'string', minLength: 1, maxLength: 2000 },
    }),
    eventSchema('answer.block', {
      answerVersion: { type: 'integer', const: 1 },
      block: blockSchema,
    }),
    eventSchema('answer.retract', {
      answerVersion: { type: 'integer', const: 1 },
      blockIds: { type: 'array', maxItems: 8, items: uuidSchema },
      reason: { type: 'string', enum: runReasons },
    }),
    eventSchema('answer.final', {
      answerVersion: { type: 'integer', const: 1 },
      result: resultSchema,
    }),
    eventSchema('run.ended', {
      status: { type: 'string', enum: terminalRunStatuses },
      reason: { type: 'string', enum: runReasons },
      recovery: { type: 'string', enum: ['none', 'query', 'new_operation'] },
    }),
  ],
};

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const integer = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) > 0;

const identifier = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);

const keys = (value: object, names: string[]) =>
  Object.keys(value).every((key) => names.includes(key));

export function isBlockContent(value: unknown): value is BlockContent {
  return (
    object(value) &&
    ['action', 'context', 'observe'].includes(String(value.type)) &&
    typeof value.text === 'string' &&
    value.text.trim().length > 0 &&
    value.text.length <= 2000 &&
    Array.isArray(value.citationIds) &&
    value.citationIds.length === 0 &&
    value.appliesTo === 'general'
  );
}

export function isAnswerBlock(value: unknown): value is AnswerBlock {
  return (
    object(value) &&
    identifier(value.blockId) &&
    integer(value.order) &&
    isBlockContent(value) &&
    keys(value, [
      'type',
      'text',
      'citationIds',
      'appliesTo',
      'blockId',
      'order',
    ])
  );
}

export function isPrototypeAnswer(value: unknown): value is PrototypeAnswer {
  return (
    object(value) &&
    identifier(value.messageId) &&
    value.answerType === 'prototype' &&
    value.prototype === true &&
    value.saveAllowed === false &&
    keys(value, [
      'text',
      'reasoning',
      'messageId',
      'blocks',
      'answerType',
      'prototype',
      'saveAllowed',
    ]) &&
    (value.reasoning === undefined ||
      (typeof value.reasoning === 'string' &&
        value.reasoning.trim().length > 0 &&
        value.reasoning.length <= 10000)) &&
    (value.text === undefined ||
      (typeof value.text === 'string' &&
        value.text.trim().length > 0 &&
        value.text.length <= 10000 &&
        Array.isArray(value.blocks) &&
        value.blocks
          .map((block) => (object(block) ? block.text : ''))
          .join('') === value.text)) &&
    Array.isArray(value.blocks) &&
    value.blocks.length > 0 &&
    value.blocks.length <= 8 &&
    value.blocks.every(
      (block, index) => isAnswerBlock(block) && block.order === index + 1,
    ) &&
    new Set(value.blocks.map((block) => block.blockId)).size ===
      value.blocks.length
  );
}

export function isChatAnswer(value: unknown): value is ChatAnswer {
  if (
    !object(value) ||
    value.answerType !== 'chat' ||
    value.formatVersion !== 'chat-v1' ||
    value.prototype !== false ||
    value.saveAllowed !== true ||
    value.savePolicyVersion !== 'user-confirmed-action-v1' ||
    typeof value.text !== 'string'
  )
    return false;
  const {
    formatVersion: _format,
    savePolicyVersion: _policy,
    ...legacy
  } = value;
  return isPrototypeAnswer({
    ...legacy,
    answerType: 'prototype',
    prototype: true,
    saveAllowed: false,
  });
}

export const isTextChatAnswer = (
  value: unknown,
): value is PrototypeAnswer | ChatAnswer =>
  isPrototypeAnswer(value) || isChatAnswer(value);

export function isKnowledgeExcerptsAnswer(
  value: unknown,
): value is KnowledgeExcerptsAnswer {
  return (
    object(value) &&
    identifier(value.messageId) &&
    value.answerType === 'knowledge-excerpts' &&
    value.templateVersion === 'knowledge-excerpts-v1' &&
    value.prototype === true &&
    value.saveAllowed === false &&
    keys(value, [
      'messageId',
      'answerType',
      'templateVersion',
      'referenceIds',
      'prototype',
      'saveAllowed',
    ]) &&
    Array.isArray(value.referenceIds) &&
    value.referenceIds.length > 0 &&
    value.referenceIds.length <= 5 &&
    value.referenceIds.every(
      (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id),
    ) &&
    new Set(value.referenceIds).size === value.referenceIds.length
  );
}

export const isRunResult = (value: unknown): value is RunResult =>
  isTextChatAnswer(value) ||
  isKnowledgeExcerptsAnswer(value) ||
  isKnowledgeChatAnswer(value);

export function isStreamEvent(value: unknown): value is StreamEvent {
  if (
    !object(value) ||
    !([1, 2, 3] as readonly unknown[]).includes(value.protocolVersion) ||
    !identifier(value.runId) ||
    !integer(value.seq) ||
    !integer(value.conversationVersion) ||
    typeof value.contextVersion !== 'string' ||
    !/^\d+:\d+$/.test(value.contextVersion)
  )
    return false;
  const common = [
    'protocolVersion',
    'runId',
    'seq',
    'conversationVersion',
    'contextVersion',
    'type',
  ];

  const exact = (...names: string[]) => keys(value, [...common, ...names]);

  switch (value.type) {
    case 'run.activity':
      return (
        Number(value.protocolVersion) >= 2 &&
        exact('activity') &&
        isRunActivity(value.activity)
      );
    case 'answer.citation':
      return (
        Number(value.protocolVersion) >= 2 &&
        exact('answerVersion', 'citation') &&
        value.answerVersion === 1 &&
        isAnswerCitation(value.citation)
      );
    case 'run.started':
      return (
        exact('operationId', 'mode') &&
        identifier(value.operationId) &&
        ['fixture', 'google', 'remote'].includes(String(value.mode))
      );
    case 'run.progress':
      return (
        exact('phase') && progressPhases.some((phase) => phase === value.phase)
      );
    case 'reasoning.delta':
    case 'answer.delta':
      return (
        exact('answerVersion', 'delta') &&
        value.answerVersion === 1 &&
        typeof value.delta === 'string' &&
        value.delta.length > 0 &&
        value.delta.length <= 2000
      );
    case 'answer.block':
      return (
        exact('answerVersion', 'block') &&
        value.answerVersion === 1 &&
        isAnswerBlock(value.block)
      );
    case 'answer.retract':
      return (
        exact('answerVersion', 'blockIds', 'reason') &&
        value.answerVersion === 1 &&
        Array.isArray(value.blockIds) &&
        value.blockIds.length <= 8 &&
        value.blockIds.every(identifier) &&
        runReasons.includes(value.reason as RunReason)
      );
    case 'answer.final':
      return (
        exact('answerVersion', 'result') &&
        value.answerVersion === 1 &&
        isRunResult(value.result) &&
        (value.protocolVersion === 3 ||
          (value.result.saveAllowed === false &&
            (value.protocolVersion === 2 ||
              !isKnowledgeChatAnswer(value.result))))
      );
    case 'run.ended':
      return (
        exact('status', 'reason', 'recovery') &&
        terminalRunStatuses.includes(value.status as TerminalRunStatus) &&
        runReasons.includes(value.reason as RunReason) &&
        ['none', 'query', 'new_operation'].includes(String(value.recovery)) &&
        (value.status === 'completed'
          ? value.reason === 'OK'
          : value.reason !== 'OK')
      );
    default:
      return false;
  }
}

export function encodeStreamEvent(event: StreamEvent) {
  if (!isStreamEvent(event)) throw new Error('业务事件格式不正确');
  return `id: ${event.runId}:${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export const answerText = (result: RunResult | null) =>
  result?.answerType === 'knowledge-chat'
    ? result.text
    : result?.answerType === 'prototype' || result?.answerType === 'chat'
      ? (result.text ?? result.blocks.map((block) => block.text).join('\n\n'))
      : '';
