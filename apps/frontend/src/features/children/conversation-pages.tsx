import { Link, useLocation, useParams } from 'react-router';
import type { Conversation, ConversationDetail } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import {
  PageHeader,
  MutationError,
  RequestState,
} from '@/features/navigation/page';
import { ConversationView } from './conversation-view';
import { useInitialQuestion } from './initial-question';
import { usePageData, usePageList } from './use-page-data';

export function HistoryPage() {
  const page = usePageList<Conversation>('/conversations');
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
          {!page.items.length ? (
            <p className="border-t py-10 text-sm text-muted-foreground">
              还没有会话，从一个新问题开始。
            </p>
          ) : null}
          <ul className="divide-y border-t">
            {page.items.map((row) => (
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
  const location = useLocation();
  const { initialQuestion, setInitialQuestion } = useInitialQuestion();
  const initial =
    location.state?.sendInitial === true &&
    initialQuestion?.conversationId === id
      ? initialQuestion
      : null;
  const page = usePageData<ConversationDetail>(
    `/conversations/${id}`,
    'parenting:children-changed',
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <RequestState
        loading={page.loading}
        error={page.error}
        status={page.status}
        retry={page.reload}
      />
      {page.data ? (
        <ConversationView
          key={page.data.id}
          detail={page.data}
          initial={initial}
          onInitialHandled={() => {
            setInitialQuestion(null);
          }}
        />
      ) : null}
    </div>
  );
}
