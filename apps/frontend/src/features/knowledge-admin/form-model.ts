type Data = Record<string, unknown>;
export type EditorField = {
  path: string;
  label: string;
  placeholder?: string;
  type?: 'textarea' | 'number' | 'date' | 'status' | 'retention';
};

export const basicFields: EditorField[] = [
  {
    path: 'title',
    label: '资料标题',
    placeholder: '为这张短卡填写一个清晰的标题',
  },
  { path: 'sourceId', label: '来源编号', placeholder: '例如 SRC-001' },
  { path: 'version', label: '新内容版本', placeholder: '例如 v1' },
  { path: 'age.minMonths', label: '最小月龄', type: 'number' },
  { path: 'age.maxMonths', label: '最大月龄', type: 'number' },
  { path: 'region', label: '适用地区', placeholder: '例如 中国大陆' },
];
export const sourceFields: EditorField[] = [
  { path: 'organization', label: '来源机构或自编性质' },
  { path: 'maintainer', label: '维护者' },
  { path: 'url', label: '来源地址', placeholder: 'https://' },
  { path: 'locator', label: '来源页码或内容定位' },
  { path: 'publishedAt', label: '发布日期（未知填 unknown）' },
  { path: 'checkedAt', label: '核查日期', type: 'date' },
];
export const bodyFields: EditorField[] = [
  {
    path: 'originalText',
    label: '已获准原文',
    type: 'textarea',
    placeholder: '填写已获准使用的完整原文',
  },
  {
    path: 'chineseText',
    label: '中文整理（选填）',
    type: 'textarea',
    placeholder: '留空时展示原文',
  },
  {
    path: 'limitations',
    label: '使用限制',
    type: 'textarea',
    placeholder: '说明适用条件和需要注意的限制',
  },
];
export const reviewFields: EditorField[] = [
  { path: 'contentReview.reviewer', label: '内容复核人' },
  { path: 'contentReview.reviewedAt', label: '内容复核日期', type: 'date' },
  { path: 'retrievalPolicy.review.reviewer', label: '片段与用途复核人' },
  {
    path: 'retrievalPolicy.review.reviewedAt',
    label: '片段与用途复核日期',
    type: 'date',
  },
  { path: 'professionalReview.reason', label: '专业复核必要性说明' },
  { path: 'approval.approver', label: '最终批准人' },
  { path: 'approval.approvedAt', label: '最终批准日期', type: 'date' },
  { path: 'approval.scope', label: '批准使用范围', type: 'textarea' },
  {
    path: 'permissions.retention',
    label: '撤下后的正文保留策略',
    type: 'retention',
  },
];
export const discoveryReviewFields = [
  ...basicFields.filter(({ path }) => path === 'version'),
  ...reviewFields.filter(({ path }) => path.startsWith('approval.')),
];
export const discoveryEvidenceFields: EditorField[] = [
  { path: 'discovery.basis', label: '发现展示依据', type: 'textarea' },
  { path: 'discovery.url', label: '展示依据 HTTPS 地址' },
  { path: 'discovery.checkedAt', label: '展示用途核查日期', type: 'date' },
];
const permissions = [
  ['permissions.storage', '本地存储'],
  ['permissions.adaptation', '中文整理与展示'],
  ['permissions.embedding', '向量处理基础许可'],
  ['retrievalPolicy.purposes.localRetrieval', '本地检索'],
  ['retrievalPolicy.purposes.remoteEmbedding', 'Google 向量处理'],
  ['retrievalPolicy.purposes.remoteRerank', '硅基重排（关闭时可保留未知）'],
  ['retrievalPolicy.purposes.remoteGeneration', '现有生成用途记录'],
] as const;
export const permissionGroups = permissions.map(([path, label]) => ({
  path,
  label,
  fields: [
    { path: `${path}.status`, label: '用途状态', type: 'status' },
    { path: `${path}.basis`, label: '具体使用依据', type: 'textarea' },
    { path: `${path}.url`, label: '依据 HTTPS 地址' },
    { path: `${path}.checkedAt`, label: '用途核查日期', type: 'date' },
  ] as EditorField[],
}));

export function getValue(data: Data, path: string): string {
  let value: unknown = data;
  for (const key of path.split('.'))
    value =
      value && typeof value === 'object' ? (value as Data)[key] : undefined;
  return value == null ? '' : String(value);
}

export function setValue(data: Data, path: string, value: unknown): Data {
  const next = structuredClone(data);
  const keys = path.split('.');
  let target = next;
  for (const key of keys.slice(0, -1)) {
    if (!target[key] || typeof target[key] !== 'object') target[key] = {};
    target = target[key] as Data;
  }
  const key = keys.at(-1)!;
  if (value === undefined) delete target[key];
  else target[key] = value;
  return next;
}

export function discoveryStatusLabel(data: Data) {
  switch (getValue(data, 'discovery.status')) {
    case 'allowed':
      return '已获准用于发现';
    case 'unknown':
      return '待核查';
    case 'denied':
      return '不允许展示';
    default:
      return '未设置';
  }
}

export function discoveryCategories(data: Data): unknown[] {
  const value = data.discovery;
  return value &&
    typeof value === 'object' &&
    'categories' in value &&
    Array.isArray(value.categories)
    ? value.categories
    : [];
}

export function createDiscoveryDraft(initial: Data): Data {
  return {
    ...initial,
    version: '',
    approval: { status: 'approved', approver: '', approvedAt: '', scope: '' },
  };
}

export function emptyManifest(): Data {
  const evidence = () => ({
    status: 'unknown',
    basis: '',
    url: '',
    checkedAt: '',
  });

  return {
    kind: 'public-knowledge',
    sourceId: '',
    version: '',
    title: '',
    organization: '',
    url: '',
    locator: '',
    publishedAt: 'unknown',
    checkedAt: '',
    originalText: '',
    chineseText: null,
    age: { minMonths: 0, maxMonths: 72 },
    topics: [],
    region: '',
    limitations: '',
    maintainer: '',
    permissions: {
      storage: evidence(),
      adaptation: evidence(),
      embedding: evidence(),
      retention: 'retain-history',
    },
    contentReview: { reviewer: '', reviewedAt: '' },
    professionalReview: { required: false, reason: '' },
    approval: { status: 'approved', approver: '', approvedAt: '', scope: '' },
    retrievalPolicy: {
      chunkingVersion: 'structure-v1',
      purposes: {
        localRetrieval: evidence(),
        remoteEmbedding: { ...evidence(), provider: 'google' },
        remoteRerank: { ...evidence(), provider: 'siliconflow' },
        remoteGeneration: { ...evidence(), provider: 'google' },
      },
      chunks: [],
      review: { reviewer: '', reviewedAt: '' },
    },
  };
}

export function parseKnowledgeFile(text: string, bytes: number): Data {
  if (bytes > 512000) throw new Error('资料文件不能超过 500 KB');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('JSON 格式无效，请检查括号、逗号和引号');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('请选择单份 JSON 资料清单');
  return value as Data;
}

export function parseDependencies(text: string) {
  if (!text.trim()) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('依赖来源格式无效，请检查 JSON 括号和逗号');
  }
  if (!Array.isArray(value)) throw new Error('依赖来源必须是 JSON 数组');
  return value;
}

export function issueField(path: string) {
  const basic = [...basicFields, ...bodyFields, ...sourceFields].find(
    (field) => field.path === path,
  );
  if (basic) return { step: 0, label: basic.label };
  if (path === 'age' || path.startsWith('topics'))
    return { step: 0, label: path === 'age' ? '适用月龄' : '主题' };
  const purpose = permissionGroups.find(
    (group) => path === group.path || path.startsWith(group.path + '.'),
  );
  if (purpose) {
    const field = purpose.fields.find((field) => field.path === path);
    return {
      step: 1,
      label: field ? purpose.label + ' · ' + field.label : purpose.label,
    };
  }
  if (path.startsWith('discovery'))
    return {
      step: 1,
      label:
        discoveryEvidenceFields.find((field) => field.path === path)?.label ??
        '发现展示',
    };
  const review = reviewFields.find((field) => field.path === path);
  if (review) return { step: 2, label: review.label };
  if (path.startsWith('dependencies')) return { step: 2, label: '依赖来源' };
  if (path.startsWith('professionalReview'))
    return { step: 2, label: '专业复核' };
  return null;
}
