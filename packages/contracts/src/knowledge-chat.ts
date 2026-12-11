export type RetrievalStatus = 'matched' | 'empty' | 'unavailable' | 'skipped';
export type AnswerCitation = {
  start: number;
  end: number;
  number: number;
  referenceId: string;
};
export type KnowledgeChatAnswer = {
  answerType: 'knowledge-chat';
  policyVersion: 'knowledge-enhanced-v1';
  messageId: string;
  text: string;
  reasoning?: string;
  retrievalStatus: RetrievalStatus;
  knowledgeProvided: boolean;
  citations: AnswerCitation[];
  prototype: true;
  saveAllowed: false;
};

export const citationSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['start', 'end', 'number', 'referenceId'],
  properties: {
    start: { type: 'integer', minimum: 0 },
    end: { type: 'integer', minimum: 1 },
    number: { type: 'integer', minimum: 1, maximum: 5 },
    referenceId: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  },
} as const;
export const knowledgeChatSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'answerType',
    'policyVersion',
    'messageId',
    'text',
    'retrievalStatus',
    'knowledgeProvided',
    'citations',
    'prototype',
    'saveAllowed',
  ],
  properties: {
    answerType: { type: 'string', const: 'knowledge-chat' },
    policyVersion: { type: 'string', const: 'knowledge-enhanced-v1' },
    messageId: { type: 'string', format: 'uuid' },
    text: { type: 'string', minLength: 1, maxLength: 10000 },
    reasoning: { type: 'string', minLength: 1, maxLength: 10000 },
    retrievalStatus: {
      type: 'string',
      enum: ['matched', 'empty', 'unavailable', 'skipped'],
    },
    knowledgeProvided: { type: 'boolean' },
    citations: { type: 'array', maxItems: 128, items: citationSchema },
    prototype: { type: 'boolean', const: true },
    saveAllowed: { type: 'boolean', const: false },
  },
} as const;

export function isAnswerCitation(value: unknown): value is AnswerCitation {
  if (!value || typeof value !== 'object') return false;
  const item = value as AnswerCitation;
  return (
    Object.keys(item).sort().join(',') === 'end,number,referenceId,start' &&
    Number.isSafeInteger(item.start) &&
    item.start >= 0 &&
    Number.isSafeInteger(item.end) &&
    item.end > item.start &&
    Number.isSafeInteger(item.number) &&
    item.number >= 1 &&
    item.number <= 5 &&
    typeof item.referenceId === 'string' &&
    /^[a-f0-9]{64}$/.test(item.referenceId)
  );
}

export function validCitationPositions(
  text: string,
  citations: AnswerCitation[],
) {
  const numbers = new Map<string, number>();
  let end = 0;
  return (
    citations.length <= 128 &&
    citations.every((item) => {
      if (!isAnswerCitation(item) || item.start < end || item.end > text.length)
        return false;
      if (!numbers.has(item.referenceId))
        numbers.set(item.referenceId, numbers.size + 1);
      end = item.end;
      return (
        item.number === numbers.get(item.referenceId) &&
        text.slice(item.start, item.end) === `[${item.number}]`
      );
    })
  );
}

export function isKnowledgeChatAnswer(
  value: unknown,
): value is KnowledgeChatAnswer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as KnowledgeChatAnswer;
  return (
    Object.keys(item).every((key) =>
      Object.hasOwn(knowledgeChatSchema.properties, key),
    ) &&
    item.answerType === 'knowledge-chat' &&
    item.policyVersion === 'knowledge-enhanced-v1' &&
    typeof item.messageId === 'string' &&
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
      item.messageId,
    ) &&
    typeof item.text === 'string' &&
    !!item.text.trim() &&
    item.text.length <= 10000 &&
    !item.text.includes('[cite:') &&
    (item.reasoning === undefined ||
      (typeof item.reasoning === 'string' &&
        !!item.reasoning.trim() &&
        item.reasoning.length <= 10000)) &&
    ['matched', 'empty', 'unavailable', 'skipped'].includes(
      item.retrievalStatus,
    ) &&
    item.knowledgeProvided === (item.retrievalStatus === 'matched') &&
    Array.isArray(item.citations) &&
    validCitationPositions(item.text, item.citations) &&
    (item.knowledgeProvided || item.citations.length === 0) &&
    item.prototype === true &&
    item.saveAllowed === false
  );
}

export function citedReferenceIds(answer: KnowledgeChatAnswer) {
  return [...new Set(answer.citations.map((item) => item.referenceId))];
}
