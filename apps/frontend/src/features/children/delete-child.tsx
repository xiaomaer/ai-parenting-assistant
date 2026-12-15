import type {
  ChildDeletionCounts,
  ChildDeletionPreview,
  ChildDeletionTarget,
  DataDeletionReceipt,
} from '@parenting/contracts';
import {
  DeletionImpact,
  DeletionReceiptDetails,
} from '@/features/data-deletions/deletion-result';
import { RecoverableDeletionDialog } from '@/features/data-deletions/recoverable-deletion';
import { contextRequest } from '@/lib/context-api';

export type ChildDeletionReceipt = Extract<
  DataDeletionReceipt,
  ChildDeletionTarget
>;

export function childReceiptPath(id: string) {
  return `/data-deletions/receipts?targetType=child&targetId=${encodeURIComponent(id)}`;
}

function impact(counts: ChildDeletionCounts) {
  return [
    ['绑定会话', counts.conversations],
    ['消息及其版本', counts.messages],
    ['背景快照', counts.backgrounds],
    ['会话摘要', counts.summaries],
    ['私有运行引用', counts.privateReferences],
    ['行动', counts.actions],
    ['尝试反馈', counts.feedbacks],
    ['长期记忆', counts.memories],
    ['附件关联', counts.attachments],
    ['停止的运行', counts.activeRuns],
  ] as const;
}

const historyNotice = '其他孩子的资料和独立的临时会话仍可使用。';

export function DeletedChildReceipt({
  receipt,
}: {
  receipt: ChildDeletionReceipt;
}) {
  return (
    <DeletionReceiptDetails
      completedAt={receipt.completedAt}
      notice={historyNotice}
      entries={impact(receipt.affected)}
    />
  );
}

export function DeleteChild({
  id,
  onResult,
  onDismiss,
}: {
  id: string;
  onResult: () => void;
  onDismiss: () => void;
}) {
  const target: ChildDeletionTarget = { targetType: 'child', targetId: id };
  return (
    <RecoverableDeletionDialog
      title="删除孩子档案"
      description="删除档案及其关联资料后，绑定会话将无法回看。请先核对影响范围。"
      load={() =>
        contextRequest<ChildDeletionPreview>('/data-deletions/preview', {
          method: 'POST',
          body: target,
        })
      }
      submit={(input) =>
        contextRequest<ChildDeletionReceipt>('/data-deletions/confirm', {
          method: 'POST',
          body: { ...target, ...input },
        })
      }
      lookup={() => contextRequest<ChildDeletionReceipt>(childReceiptPath(id))}
      onDeleted={onResult}
      onUncertainClose={onResult}
      onDismiss={onDismiss}
      renderPreview={(preview) => (
        <>
          <p className="text-sm font-medium wrap-anywhere">
            {preview.child.displayName}
          </p>
          <DeletionImpact entries={impact(preview.affected)} />
          <p className="text-sm text-muted-foreground">{historyNotice}</p>
        </>
      )}
    />
  );
}
