import { contextRequest } from '@/lib/context-api';
import type {
  KnowledgeJob,
  KnowledgePreflight,
  KnowledgeTestResult,
} from '@parenting/contracts';

export const adminBase = '/admin/knowledge';
export const adminChanged = 'parenting:knowledge-admin-changed';

export const adminApi = {
  preflight: (
    manifest: unknown,
    chunkAges?: { minMonths: number; maxMonths: number }[],
  ) =>
    contextRequest<KnowledgePreflight>(`${adminBase}/preflight`, {
      method: 'POST',
      body: { manifest, ...(chunkAges ? { chunkAges } : {}) },
    }),
  import: (report: KnowledgePreflight) =>
    contextRequest<{ sourceId: string; duplicate: boolean }>(
      `${adminBase}/imports`,
      {
        method: 'POST',
        body: {
          manifest: report.manifest,
          hash: report.hash,
          expectedRevision: report.expectedRevision,
        },
      },
    ),
  index: (sourceId: string, hash: string) =>
    contextRequest<KnowledgeJob>(`${adminBase}/index-jobs`, {
      method: 'POST',
      body: { sourceId, hash },
    }),
  withdraw: (sourceId: string, expectedRevision: number, reason: string) =>
    contextRequest(
      `${adminBase}/sources/${encodeURIComponent(sourceId)}/withdraw`,
      { method: 'POST', body: { expectedRevision, reason } },
    ),
  cancel: (id: string) =>
    contextRequest(`${adminBase}/jobs/${id}/cancel`, {
      method: 'POST',
      body: {},
    }),
  test: (question: string, age: number | null) =>
    contextRequest<KnowledgeTestResult>(`${adminBase}/retrieval-tests`, {
      method: 'POST',
      body: { question, age },
      timeoutMs: 95000,
    }),
};

export function refreshAdmin() {
  window.dispatchEvent(new Event(adminChanged));
}
