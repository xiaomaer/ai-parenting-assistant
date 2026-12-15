import {
  objectIdSchema,
  paginationSchema,
  type Pagination,
} from './children.js';

const uuid = objectIdSchema.properties.id;
const version = { type: 'integer', minimum: 1, maximum: 2147483647 } as const;
const source = {
  type: 'object',
  additionalProperties: false,
  required: ['conversationId', 'runId'],
  properties: { conversationId: uuid, runId: uuid },
} as const;
const text = { type: 'string', minLength: 1, maxLength: 1000 } as const;
const writeFields = {
  operationId: uuid,
  text: { ...text, maxLength: 4000 },
} as const;
const sourceState = {
  type: 'string',
  enum: ['current', 'historical'],
} as const;

export type MemorySource = { conversationId: string; runId: string };
export type Memory = {
  id: string;
  childId: string;
  text: string;
  source: MemorySource;
  sourceState: (typeof sourceState.enum)[number];
  confirmedAt: string;
  version: number;
};
export type MemoryListQuery = Pagination & { childId: string };
export type MemoryPage = { items: Memory[]; hasMore: boolean };
export type MemoryContext = { memoryId: string; expectedVersion: number };
export type MemoryCreate = {
  operationId: string;
  source: MemorySource;
  text: string;
};
export type MemoryUpdate = {
  operationId: string;
  expectedVersion: number;
  text: string;
};

export const memorySchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'childId',
    'text',
    'source',
    'sourceState',
    'confirmedAt',
    'version',
  ],
  properties: {
    id: uuid,
    childId: uuid,
    text,
    source,
    sourceState,
    confirmedAt: { type: 'string', format: 'date-time' },
    version,
  },
} as const;

export const memoryListQuerySchema = {
  ...paginationSchema,
  required: ['childId'],
  properties: { ...paginationSchema.properties, childId: uuid },
} as const;

export const memoryPageSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'hasMore'],
  properties: {
    items: { type: 'array', items: memorySchema },
    hasMore: { type: 'boolean' },
  },
} as const;

export const memoryCreateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['operationId', 'source', 'text'],
  properties: { ...writeFields, source },
} as const;

export const memoryUpdateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['operationId', 'expectedVersion', 'text'],
  properties: { ...writeFields, expectedVersion: version },
} as const;

export const memoryContextSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['memoryId', 'expectedVersion'],
  properties: { memoryId: uuid, expectedVersion: version },
} as const;
