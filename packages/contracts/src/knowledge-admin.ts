export type KnowledgeIssue = { path: string; code: string; message: string };

export type KnowledgeReadiness = {
  eligible: boolean;
  indexed: boolean;
  completeCard: boolean;
  purposes: boolean;
  reasons: string[];
};

export type KnowledgeSourceSummary = {
  sourceId: string;
  title: string;
  organization: string;
  status: string;
  currentVersion: string | null;
  revision: number;
  hash: string | null;
  age: { minMonths: number; maxMonths: number } | null;
  topics: string[];
  readiness: KnowledgeReadiness;
};

export type KnowledgeSourceDetail = {
  source: KnowledgeSourceSummary;
  manifest: Record<string, unknown> | null;
  versions: {
    version: string;
    hash: string;
    importedAt: string;
    purged: boolean;
  }[];
  dependents: string[];
};

export type KnowledgePreflight = {
  valid: boolean;
  manifest: Record<string, unknown> | null;
  hash: string | null;
  expectedRevision: number;
  issues: KnowledgeIssue[];
  warnings: string[];
  changes: string[];
  chunks: {
    ordinal: number;
    text: string;
    textHash: string;
    age: { minMonths: number; maxMonths: number } | null;
  }[];
  readiness: KnowledgeReadiness | null;
};

export type KnowledgeJob = {
  id: string;
  sourceId: string;
  sourceHash: string;
  status: string;
  stage: string;
  completed: number;
  total: number;
  errorCode: string | null;
  createdAt: string;
};

export type KnowledgeOperation = {
  id: string;
  accountId: string;
  sourceId: string;
  action: string;
  reason: string | null;
  createdAt: string;
};

export type KnowledgeTestResult = {
  threshold: number;
  scoreKind: 'similarity' | 'rerank';
  cards: {
    score: number;
    id: string;
    title: string;
    text: string;
    sourceId: string;
    version: string;
    url: string;
    limitations: string;
    age: { minMonths: number; maxMonths: number } | null;
  }[];
  message: string;
};
