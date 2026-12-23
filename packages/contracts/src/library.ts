import type { CategoryId } from './discover.js';
export const formats = [
  'paste',
  'pdf',
  'docx',
  'html',
  'url',
  'md',
  'txt',
] as const;
export const purposes = ['both', 'qa', 'create', 'internal'] as const;
export const sourceStates = [
  'processing',
  'ready',
  'internal',
  'failed',
  'disabled',
] as const;
export type RangeMonths = { minMonths: number; maxMonths: number };
export type SourceInput = {
  requestKey: string;
  format: (typeof formats)[number];
  title: string;
  author: string;
  origin: string;
  topic: string;
  purpose: (typeof purposes)[number];
  storage: true;
  embedding: boolean;
  generation: boolean;
  rerank: boolean;
  review: 'ordinary' | 'pending' | 'reviewed';
  reviewBasis: string;
  age: RangeMonths | null;
  ageBasis: string;
};
export type SourceSummary = Omit<SourceInput, 'requestKey'> & {
  indexMismatch?: boolean;
  id: string;
  revision: number;
  status: (typeof sourceStates)[number];
  stage: string;
  completed: number;
  total: number;
  count: number;
  error: string | null;
};
export type Passage = {
  id: string;
  sourceId: string;
  ordinal: number;
  path: string[];
  text: string;
  age: RangeMonths | null;
  locator: {
    label: string;
    start: number;
    end: number;
    page?: number;
    boxes?: number[][];
  };
  reason: string;
  qa: boolean;
  creative: boolean;
};
export type FeatureFields = {
  title: string;
  text: string;
  author: string;
  origin: string;
  age: RangeMonths | null;
  categories: CategoryId[];
  qa: boolean;
  discover: boolean;
  displayBasis: string;
  reviewBasis: string;
};
export type FeatureDraft = {
  method: 'original' | 'excerpt' | 'extract';
  chunkId: string | null;
  fields: FeatureFields;
};
export type FeatureInfo = Omit<FeatureDraft, 'fields'> & {
  id: string;
  revision: number;
  draftId: string | null;
  liveId: string | null;
  draft: FeatureFields | null;
  live: FeatureFields | null;
  passage: Passage | null;
  publishing: boolean;
};
export type SearchInput = {
  question: string;
  ageMonths: number;
  sourceId?: string;
};
export type LibrarySearch = {
  hits: (Passage & {
    title: string;
    author: string;
    score: number;
    method: 'rerank' | 'cosine';
    support: 'direct' | 'partial';
    feature: boolean;
  })[];
  excludedByAge: number;
  reason:
    'AGE_OUT_OF_SCOPE' | 'AGE_MISMATCH' | 'EMPTY' | 'BELOW_THRESHOLD' | null;
  scores?: { best: number; minimum: number };
};
export type SourcePage = { items: SourceSummary[]; total: number };
export type SourceDetail = {
  source: SourceSummary;
  items: Passage[];
  context: string;
  offset: number;
};
export type FeaturePage = { items: FeatureInfo[]; total: number };
