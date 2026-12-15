import type {
  ActionCard,
  ActionCreate,
  ActionDraft,
  ActionUpdate,
  ActionFeedbackUpdate,
  ActionContinue,
  ActionContinuation,
  ActionDeletionPreview,
  ActionDeletionTarget,
  DataDeletionConfirm,
  DataDeletionReceipt,
} from '@parenting/contracts';
import { contextRequest } from '@/lib/context-api';

export type ActionDeletionReceipt = Extract<
  DataDeletionReceipt,
  ActionDeletionTarget
>;

export function actionReceiptPath(id: string) {
  return `/data-deletions/receipts?targetType=action&targetId=${encodeURIComponent(id)}`;
}

export const actionsApi = {
  draft: (runId: string) =>
    contextRequest<ActionDraft>(`/runs/${runId}/action-draft`),
  create: (body: ActionCreate) =>
    contextRequest<ActionCard>('/actions', { method: 'POST', body }),
  update: (id: string, body: ActionUpdate) =>
    contextRequest<ActionCard>(`/actions/${id}`, { method: 'PATCH', body }),
  feedback: (id: string, body: ActionFeedbackUpdate) =>
    contextRequest<ActionCard>(`/actions/${id}/feedback`, {
      method: 'PUT',
      body,
    }),
  continue: (id: string, body: ActionContinue) =>
    contextRequest<ActionContinuation>(`/actions/${id}/continue`, {
      method: 'POST',
      body,
    }),
  previewDeletion: (body: ActionDeletionTarget) =>
    contextRequest<ActionDeletionPreview>('/data-deletions/preview', {
      method: 'POST',
      body,
    }),
  confirmDeletion: (body: DataDeletionConfirm & ActionDeletionTarget) =>
    contextRequest<ActionDeletionReceipt>('/data-deletions/confirm', {
      method: 'POST',
      body,
    }),
  deletionReceipt: (id: string) =>
    contextRequest<ActionDeletionReceipt>(actionReceiptPath(id)),
};

export function actionsChanged() {
  window.dispatchEvent(new Event('parenting:actions-changed'));
}
