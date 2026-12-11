export type Age =
  | { kind: 'birthDate'; birthDate: string }
  | { kind: 'manual'; months: number; observedOn: string };

export function todayInShanghai(now = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function validDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}

export function ageInMonths(age: Age, today = todayInShanghai()): number {
  if (age.kind === 'manual') return age.months;
  const [year, month, day] = age.birthDate.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const [currentYear, currentMonth, currentDay] = today
    .split('-')
    .map(Number) as [number, number, number];
  const anniversary = Math.min(
    day,
    new Date(Date.UTC(currentYear, currentMonth, 0)).getUTCDate(),
  );
  return (
    (currentYear - year) * 12 +
    currentMonth -
    month -
    (currentDay < anniversary ? 1 : 0)
  );
}

export function getAgeError(
  age: Age | null,
  today = todayInShanghai(),
): string {
  if (!age) return '';
  const date = age.kind === 'birthDate' ? age.birthDate : age.observedOn;
  if (!validDate(date)) return '请输入有效的日期';
  if (date > today) return '日期不能晚于今天';
  const months = ageInMonths(age, today);
  if (!Number.isInteger(months) || months < 0 || months > 83)
    return '当前支持 0–6 岁，请填写 0–83 个月的年龄';
  return '';
}

export function needsAgeConfirmation(
  age: Age | null,
  today = todayInShanghai(),
): boolean {
  return age?.kind === 'manual' && age.observedOn !== today;
}

export function describeAge(
  age: Age | null,
  today = todayInShanghai(),
): string {
  if (!age) return '年龄未提供';
  const error = getAgeError(age, today);
  if (error) return error;
  const months = ageInMonths(age, today);
  const label =
    months < 12
      ? `${months} 个月`
      : `${Math.floor(months / 12)} 岁${months % 12 ? ` ${months % 12} 个月` : ''}`;
  return age.kind === 'birthDate'
    ? `${label} · 按生日计算`
    : `${label} · ${age.observedOn} 确认`;
}

const dateSchema = {
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
} as const;
const uuid = { type: 'string', format: 'uuid' } as const;
const version = { type: 'integer', minimum: 1 } as const;
export const ageSchema = {
  anyOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'birthDate'],
      properties: {
        kind: { const: 'birthDate', type: 'string' },
        birthDate: dateSchema,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'months', 'observedOn'],
      properties: {
        kind: { const: 'manual', type: 'string' },
        months: { type: 'integer', minimum: 0, maximum: 83 },
        observedOn: dateSchema,
      },
    },
  ],
} as const;
export const nullableAgeSchema = {
  anyOf: [...ageSchema.anyOf, { type: 'null' }],
} as const;
const childProperties = {
  displayName: { type: 'string', minLength: 1, maxLength: 80, pattern: '\\S' },
  age: ageSchema,
} as const;
export const childCreateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['operationId', 'displayName', 'age'],
  properties: { operationId: uuid, ...childProperties },
} as const;
export const childUpdateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['expectedVersion', 'displayName', 'age'],
  properties: { expectedVersion: version, ...childProperties },
} as const;
export const childSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'displayName', 'age', 'version', 'createdAt'],
  properties: {
    id: uuid,
    displayName: { type: 'string' },
    age: nullableAgeSchema,
    version,
    createdAt: { type: 'string' },
  },
} as const;
export type Child = {
  id: string;
  displayName: string;
  age: Age | null;
  version: number;
  createdAt: string;
};
export type ChildCreate = {
  operationId: string;
  displayName: string;
  age: Age;
};
export type ChildUpdate = {
  expectedVersion: number;
  displayName: string;
  age: Age;
};

export const paginationSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
    offset: { type: 'integer', minimum: 0, maximum: 100000, default: 0 },
  },
} as const;
export type Pagination = { limit: number; offset: number };
export const objectIdSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: { id: uuid },
} as const;
const question = {
  type: 'string',
  minLength: 1,
  maxLength: 4000,
  pattern: '\\S',
} as const;
export type ConversationCreate = { operationId: string; question: string } & (
  | {
      kind: 'child';
      childId: string;
      childVersion: number;
      confirmedOn?: string;
    }
  | { kind: 'temporary'; age: Age | null }
);
export const conversationCreateSchema = {
  anyOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['operationId', 'question', 'kind', 'childId', 'childVersion'],
      properties: {
        operationId: uuid,
        question,
        kind: { type: 'string', const: 'child' },
        childId: uuid,
        childVersion: version,
        confirmedOn: dateSchema,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['operationId', 'question', 'kind', 'age'],
      properties: {
        operationId: uuid,
        question,
        kind: { type: 'string', const: 'temporary' },
        age: nullableAgeSchema,
      },
    },
  ],
} as const;
export type ConversationUpdate = { expectedVersion: number; age: Age | null };
export const conversationUpdateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['expectedVersion', 'age'],
  properties: { expectedVersion: version, age: nullableAgeSchema },
} as const;
export type Conversation = {
  id: string;
  childId: string | null;
  subjectName: string;
  age: Age | null;
  question: string;
  version: number;
  createdAt: string;
};
export type ConversationDetail = Conversation & {
  currentChild: Child | null;
  backgroundStartedAt?: string;
};
export const conversationSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'childId',
    'subjectName',
    'age',
    'question',
    'version',
    'createdAt',
  ],
  properties: {
    id: uuid,
    childId: { anyOf: [uuid, { type: 'null' }] },
    subjectName: { type: 'string' },
    age: nullableAgeSchema,
    question,
    version,
    createdAt: { type: 'string' },
  },
} as const;
export const conversationDetailSchema = {
  ...conversationSchema,
  required: [...conversationSchema.required, 'currentChild'],
  properties: {
    ...conversationSchema.properties,
    currentChild: { anyOf: [childSchema, { type: 'null' }] },
    backgroundStartedAt: { type: 'string' },
  },
} as const;

export const pageSchema = (item: object) => ({
  type: 'object',
  additionalProperties: false,
  required: ['items', 'hasMore'],
  properties: {
    items: { type: 'array', items: item },
    hasMore: { type: 'boolean' },
  },
});

export type Page<T> = { items: T[]; hasMore: boolean };
