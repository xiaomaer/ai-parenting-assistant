import type {
  ActionDeletionCounts,
  ActionDeletionTarget,
} from '@parenting/contracts';
import {
  DeletionImpact,
  DeletionReceipt,
} from '@/features/data-deletions/deletion-result';
import { RecoverableDeletionDialog } from '@/features/data-deletions/recoverable-deletion';
import { actionsApi, type ActionDeletionReceipt } from './api';

function impact(counts: ActionDeletionCounts) {
  return [
    ['目标行动', counts.actions > 0 ? 1 : 0],
    ['派生行动', Math.max(0, counts.actions - 1)],
    ['尝试反馈', counts.feedbacks],
    ['附件关联', counts.attachments],
    ['受影响的会话', counts.conversations],
    ['会话摘要', counts.summaries],
    ['停止的运行', counts.activeRuns],
  ] as const;
}

function historyNotice(resetsChatContext: boolean) {
  return resetsChatContext
    ? '原聊天仍可回看。受影响的旧聊天将退出后续回答的上下文，继续对话时可重新说明背景。'
    : '原聊天仍可回看，后续回答继续沿用当前会话上下文。';
}

export function DeletedActionReceipt({
  receipt,
}: {
  receipt: ActionDeletionReceipt;
}) {
  return (
    <DeletionReceipt
      title="行动已删除"
      back={{ to: '/actions', label: '我的行动' }}
      completedAt={receipt.completedAt}
      notice={historyNotice(receipt.affected.conversations > 0)}
      entries={impact(receipt.affected)}
    />
  );
}

export function DeleteAction({
  id,
  onDeleted,
}: {
  id: string;
  onDeleted: (receipt: ActionDeletionReceipt) => void;
}) {
  const target: ActionDeletionTarget = { targetType: 'action', targetId: id };
  return (
    <RecoverableDeletionDialog
      title="删除行动"
      description="确认前请核对行动和受影响的范围。"
      load={() => actionsApi.previewDeletion(target)}
      submit={(input) => actionsApi.confirmDeletion({ ...target, ...input })}
      lookup={() => actionsApi.deletionReceipt(id)}
      onDeleted={onDeleted}
      renderPreview={(preview) => (
        <>
          <p className="break-words text-sm font-medium">
            {preview.action.title}
          </p>
          <p className="break-words text-sm text-muted-foreground">
            {preview.action.subjectName}
            {preview.action.sourceState === 'needs_review'
              ? ' · 来源待复核'
              : preview.action.sourceState === 'unavailable'
                ? ' · 暂时无法核验来源'
                : ''}
          </p>
          <DeletionImpact entries={impact(preview.affected)} />
          <p className="text-sm text-muted-foreground">
            {historyNotice(preview.resetsChatContext)}
          </p>
        </>
      )}
    />
  );
}
