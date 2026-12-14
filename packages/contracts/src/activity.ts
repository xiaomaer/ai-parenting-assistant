export const activityTitles = {
  retrieving: '查找知识资料',
  reranking: '筛选相关资料',
  validating: '核对资料来源',
  summarizing: '整理对话背景',
  generating: '组织回答',
  planning_weather_city: '判断查询地点',
  planning_weather_period: '确定预报时段',
  search_cities: '查询城市',
  get_weather: '查询天气预报',
} as const;
export type ActivityKind = keyof typeof activityTitles;
export const activityStatuses = [
  'running',
  'succeeded',
  'empty',
  'needs_input',
  'failed',
  'cancelled',
  'interrupted',
] as const;
export type ActivityStatus = (typeof activityStatuses)[number];
export type RunActivity = {
  stepId: string;
  order: number;
  kind: ActivityKind;
  title: string;
  status: ActivityStatus;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  summary: string;
};
export const activitySchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'stepId',
    'order',
    'kind',
    'title',
    'status',
    'startedAt',
    'endedAt',
    'durationMs',
    'summary',
  ],
  properties: {
    stepId: { type: 'string', format: 'uuid' },
    order: { type: 'integer', minimum: 1, maximum: 32 },
    kind: { type: 'string', enum: Object.keys(activityTitles) },
    title: { type: 'string', maxLength: 48 },
    status: { type: 'string', enum: activityStatuses },
    startedAt: { type: 'string', format: 'date-time' },
    endedAt: {
      anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }],
    },
    durationMs: { anyOf: [{ type: 'integer', minimum: 0 }, { type: 'null' }] },
    summary: { type: 'string', maxLength: 160 },
  },
} as const;

export function isRunActivity(value: unknown): value is RunActivity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as RunActivity;
  return (
    Object.keys(item).length === activitySchema.required.length &&
    Object.keys(item).every((key) =>
      Object.hasOwn(activitySchema.properties, key),
    ) &&
    typeof item.stepId === 'string' &&
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
      item.stepId,
    ) &&
    Number.isSafeInteger(item.order) &&
    item.order >= 1 &&
    item.order <= 32 &&
    Object.hasOwn(activityTitles, item.kind) &&
    item.title === activityTitles[item.kind] &&
    activityStatuses.includes(item.status) &&
    typeof item.startedAt === 'string' &&
    Number.isFinite(Date.parse(item.startedAt)) &&
    (item.endedAt === null ||
      (typeof item.endedAt === 'string' &&
        Number.isFinite(Date.parse(item.endedAt)) &&
        Date.parse(item.endedAt) >= Date.parse(item.startedAt))) &&
    (item.durationMs === null ||
      (Number.isSafeInteger(item.durationMs) && item.durationMs >= 0)) &&
    (item.status === 'running'
      ? item.endedAt === null && item.durationMs === null
      : item.endedAt !== null) &&
    typeof item.summary === 'string' &&
    item.summary.length <= 160 &&
    !/[<>]/.test(item.summary)
  );
}

export function isActivityList(value: unknown): value is RunActivity[] {
  return (
    Array.isArray(value) &&
    value.length <= 32 &&
    value.every(
      (item, index) => isRunActivity(item) && item.order === index + 1,
    ) &&
    new Set(value.map((item) => item.stepId)).size === value.length
  );
}

export function finishActivities(
  items: RunActivity[],
  status: ActivityStatus,
  endedAt = new Date().toISOString(),
) {
  return items.map((item) =>
    item.status === 'running'
      ? {
          ...item,
          status,
          endedAt,
          durationMs: Math.max(
            0,
            Date.parse(endedAt) - Date.parse(item.startedAt),
          ),
        }
      : item,
  );
}
