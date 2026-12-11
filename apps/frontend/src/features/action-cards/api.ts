import type {
  ActionCard,
  ActionCreate,
  ActionDraft,
  ActionUpdate,
  ActionFeedbackUpdate,
  ActionContinue,
  ActionContinuation,
} from '@parenting/contracts';
import { contextRequest } from '@/lib/context-api';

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
};

export function actionsChanged() {
  window.dispatchEvent(new Event('parenting:actions-changed'));
}
