import type {
  DataDeletionConfirm,
  DataDeletionReceipt,
  Memory,
  MemoryCreate,
  MemoryDeletionPreview,
  MemoryDeletionTarget,
  MemoryUpdate,
} from '@parenting/contracts';
import { contextRequest } from '@/lib/context-api';

export const memoriesChanged = 'parenting:memories-changed';

export function memoryListPath(childId: string) {
  return `/memories?childId=${encodeURIComponent(childId)}`;
}

export const memoriesApi = {
  get: (id: string) => contextRequest<Memory>(`/memories/${id}`),
  create: (body: MemoryCreate) =>
    contextRequest<Memory>('/memories', { method: 'POST', body }),
  update: (id: string, body: MemoryUpdate) =>
    contextRequest<Memory>(`/memories/${id}`, { method: 'PATCH', body }),
  previewDeletion: (body: MemoryDeletionTarget) =>
    contextRequest<MemoryDeletionPreview>('/data-deletions/preview', {
      method: 'POST',
      body,
    }),
  confirmDeletion: (body: DataDeletionConfirm) =>
    contextRequest<DataDeletionReceipt>('/data-deletions/confirm', {
      method: 'POST',
      body,
    }),
};
