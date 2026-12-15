import type {
  ConversationDeletionCounts,
  ConversationDeletionPreview,
  ConversationDeletionTarget,
  DataDeletionReceipt,
} from '@parenting/contracts';
import {
  DeletionImpact,
  DeletionReceipt,
} from '@/features/data-deletions/deletion-result';
import { RecoverableDeletionDialog } from '@/features/data-deletions/recoverable-deletion';
import { contextRequest } from '@/lib/context-api';

export type ConversationDeletionReceipt = Extract<
  DataDeletionReceipt,
  ConversationDeletionTarget
>;

export function conversationReceiptPath(id: string) {
  return `/data-deletions/receipts?targetType=conversation&targetId=${encodeURIComponent(id)}`;
}

function impact(counts: ConversationDeletionCounts) {
  return [
    ['删除的会话', counts.conversations],
    ['重置上下文的其他会话', counts.resetConversations],
    ['消息及其版本', counts.messages],
    ['背景快照', counts.backgrounds],
    ['私有运行引用', counts.privateReferences],
    ['会话摘要', counts.summaries],
    ['行动（含派生）', counts.actions],
    ['尝试反馈', counts.feedbacks],
    ['长期记忆', counts.memories],
    ['附件关联（含其他会话）', counts.attachments],
    ['停止的运行', counts.activeRuns],
  ] as const;
}

function historyNotice(resetsChatContext: boolean) {
  return resetsChatContext
    ? '其他受影响会话的原聊天仍可回看。后续回答从新的上下文开始，可以重新说明背景。'
    : '其他会话仍可回看并继续对话。';
}

export function DeletedConversationReceipt({
  receipt,
}: {
  receipt: ConversationDeletionReceipt;
}) {
  return (
    <DeletionReceipt
      title="会话已删除"
      back={{ to: '/conversations', label: '历史会话' }}
      completedAt={receipt.completedAt}
      notice={historyNotice(receipt.affected.resetConversations > 0)}
      entries={impact(receipt.affected)}
    />
  );
}

export function DeleteConversation({
  id,
  onDeleted,
  onUncertainClose,
}: {
  id: string;
  onDeleted: (receipt: ConversationDeletionReceipt) => void;
  onUncertainClose: () => void;
}) {
  const target: ConversationDeletionTarget = {
    targetType: 'conversation',
    targetId: id,
  };
  return (
    <RecoverableDeletionDialog
      title="删除会话"
      description="删除后，这个会话的聊天记录将无法回看。请先核对影响范围。"
      load={() =>
        contextRequest<ConversationDeletionPreview>('/data-deletions/preview', {
          method: 'POST',
          body: target,
        })
      }
      submit={(input) =>
        contextRequest<ConversationDeletionReceipt>('/data-deletions/confirm', {
          method: 'POST',
          body: { ...target, ...input },
        })
      }
      lookup={() =>
        contextRequest<ConversationDeletionReceipt>(conversationReceiptPath(id))
      }
      onDeleted={onDeleted}
      onUncertainClose={onUncertainClose}
      renderPreview={(preview) => (
        <>
          <p className="line-clamp-2 text-sm font-medium wrap-anywhere">
            {preview.conversation.question}
          </p>
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {preview.conversation.subjectName}
          </p>
          <p className="text-sm text-muted-foreground">
            {historyNotice(preview.resetsChatContext)}
          </p>
          <DeletionImpact entries={impact(preview.affected)} />
        </>
      )}
    />
  );
}
