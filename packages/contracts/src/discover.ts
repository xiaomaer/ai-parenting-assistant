import { paginationSchema, type Pagination } from './children.js';

export const categories = [
  { id: 'daily-care', label: '日常照护' },
  { id: 'development', label: '发展与陪伴' },
  { id: 'communication', label: '亲子沟通' },
  { id: 'emotions', label: '情绪与社交' },
  { id: 'caregiver', label: '父母成长' },
] as const;
export type Category = (typeof categories)[number];
export type CategoryId = Category['id'];

export const categoryIds = categories.map(({ id }) => id);
const category = { type: 'string', enum: categoryIds } as const;
const string = { type: 'string' } as const;
const months = { type: 'integer', minimum: 0, maximum: 83 } as const;

export const categoryParamsSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['category'],
  properties: { category },
} as const;

export const categoriesSchema = {
  type: 'array',
  items: {
    type: 'object',
    required: ['id', 'label'],
    properties: { id: category, label: string },
  },
} as const;

export const followsSchema = { type: 'array', items: category } as const;
export const followStateSchema = {
  type: 'object',
  required: ['followed'],
  properties: { followed: { type: 'boolean' } },
} as const;

export type DiscoverQuery = Pagination & {
  category: CategoryId;
  childId?: string;
  months?: number;
  confirmedVersion?: number;
  confirmedOn?: string;
};
export const discoverQuerySchema = {
  ...paginationSchema,
  required: ['category'],
  properties: {
    ...paginationSchema.properties,
    category,
    childId: { type: 'string', format: 'uuid' },
    months,
    confirmedVersion: { type: 'integer', minimum: 1 },
    confirmedOn: { type: 'string', format: 'date' },
  },
  allOf: [
    { not: { required: ['childId', 'months'] } },
    { if: { required: ['confirmedVersion'] }, then: { required: ['childId'] } },
    {
      if: { required: ['confirmedOn'] },
      then: { required: ['confirmedVersion', 'childId'] },
    },
  ],
} as const;

export type DiscoveryItem = {
  sourceId: string;
  version: string;
  title: string;
  organization: string;
  url: string;
  text: string;
  minMonths: number;
  maxMonths: number;
};

export type DiscoveryPage = {
  items: DiscoveryItem[];
  hasMore: boolean;
  ageMonths: number | null;
  needsConfirmation: boolean;
};

export const discoveryPageSchema = {
  type: 'object',
  required: ['items', 'hasMore', 'ageMonths', 'needsConfirmation'],
  properties: {
    ageMonths: { anyOf: [months, { type: 'null' }] },
    needsConfirmation: { type: 'boolean' },
    hasMore: { type: 'boolean' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'sourceId',
          'version',
          'title',
          'organization',
          'url',
          'text',
          'minMonths',
          'maxMonths',
        ],
        properties: {
          sourceId: string,
          version: string,
          title: string,
          organization: string,
          url: string,
          text: string,
          minMonths: months,
          maxMonths: months,
        },
      },
    },
  },
} as const;
