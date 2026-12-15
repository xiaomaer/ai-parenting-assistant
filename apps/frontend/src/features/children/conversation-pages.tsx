import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import type { Conversation, ConversationDetail } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { actionsChanged } from '@/features/action-cards/api';
import { useActionWorkspace } from '@/features/action-cards/workspace';
import { memoriesChanged } from '@/features/memories/api';
import {
  PageHeader,
  MutationError,
  RequestState,
} from '@/features/navigation/page';
import { ConversationView } from './conversation-view';
import {
  DeleteConversation,
  DeletedConversationReceipt,
  conversationReceiptPath,
  type ConversationDeletionReceipt,
} from './delete-conversation';
import { useInitialQuestion } from './initial-question';
import { usePageData, usePageList } from './use-page-data';

export function HistoryPage() {
  const { deletedChildren, deletedConversations } = useActionWorkspace();
  const page = usePageList<Conversation>(
    '/conversations',
    'parenting:conversations-changed',
  );
  const items = page.items.filter(
    (row) =>
      !deletedConversations.has(row.id) &&
      (!row.childId || !deletedChildren.has(row.childId)),
  );
  return (
    <>
      <PageHeader
        title="历史会话"
        description="按时间回看记录过的问题。"
        action={
          <Button asChild>
            <Link to="/ask">新问题</Link>
          </Button>
        }
      />
      <RequestState
        loading={page.loading}
        error={page.error}
        status={page.status}
        retry={page.reload}
      />
      {!page.loading && !page.error ? (
        <>
          {!items.length ? (
            <p className="border-t py-10 text-sm text-muted-foreground">
              还没有会话，从一个新问题开始。
            </p>
          ) : null}
          <ul className="divide-y border-t">
            {items.map((row) => (
              <li key={row.id} className="min-w-0">
                <Link
                  to={`/conversations/${row.id}`}
                  className="group flex min-w-0 flex-col gap-3 py-6"
                >
                  <h2 className="line-clamp-2 break-words font-medium group-hover:text-primary">
                    {row.question}
                  </h2>
                  <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="break-words">{row.subjectName}</span>
                    <time dateTime={row.createdAt}>
                      {new Date(row.createdAt).toLocaleString('zh-CN', {
                        timeZone: 'Asia/Shanghai',
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </time>
                  </p>
                </Link>
              </li>
            ))}
          </ul>
          <MutationError message={page.moreError} />
          {page.hasMore ? (
            <div className="mt-6">
              <Button
                variant="outline"
                disabled={page.pending}
                onClick={() => {
                  void page.loadMore();
                }}
              >
                加载更多会话
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}

export function ConversationPage() {
  const { id } = useParams();
  return id ? <ConversationPageContent key={id} id={id} /> : null;
}

function ConversationPageContent({ id }: { id: string }) {
  const location = useLocation();
  const { initialQuestion, setInitialQuestion } = useInitialQuestion();
  const { deletedConversations, discardDeletedConversation } =
    useActionWorkspace();
  const [confirmed, setConfirmed] = useState<ConversationDeletionReceipt>();
  const initial =
    location.state?.sendInitial === true &&
    initialQuestion?.conversationId === id
      ? initialQuestion
      : null;
  const knownDeleted = deletedConversations.has(id);
  const detail = usePageData<ConversationDetail>(
    confirmed || knownDeleted ? null : `/conversations/${id}`,
    'parenting:children-changed',
  );
  const lookup = !confirmed && (knownDeleted || detail.status === 404);
  const lookupPage = usePageData<ConversationDeletionReceipt>(
    lookup ? conversationReceiptPath(id) : null,
  );
  const receipt = confirmed ?? (!lookupPage.error ? lookupPage.data : null);

  useEffect(() => {
    if (!receipt || knownDeleted) return;
    discardDeletedConversation(id);
    setInitialQuestion((question) =>
      question?.conversationId === id ? null : question,
    );
    window.dispatchEvent(new Event('parenting:conversations-changed'));
    if (receipt.affected.actions) actionsChanged();
    if (receipt.affected.memories)
      window.dispatchEvent(new Event(memoriesChanged));
  }, [
    receipt,
    knownDeleted,
    id,
    discardDeletedConversation,
    setInitialQuestion,
  ]);

  if (receipt) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8">
          <DeletedConversationReceipt receipt={receipt} />
        </div>
      </div>
    );
  }

  if (!lookup && !detail.loading && !detail.error && detail.data) {
    return (
      <ConversationView
        detail={detail.data}
        initial={initial}
        onInitialHandled={() => setInitialQuestion(null)}
        action={
          <DeleteConversation
            id={id}
            onDeleted={setConfirmed}
            onUncertainClose={detail.reload}
          />
        }
      />
    );
  }

  const state = lookup ? lookupPage : detail;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8">
        <RequestState
          loading={state.loading}
          error={state.error}
          status={state.status}
          retry={state.reload}
        />
        {lookup && !state.loading && state.status === 404 ? (
          <Button
            variant="outline"
            onClick={knownDeleted ? lookupPage.reload : detail.reload}
          >
            重新核对删除结果
          </Button>
        ) : null}
      </div>
    </div>
  );
}
