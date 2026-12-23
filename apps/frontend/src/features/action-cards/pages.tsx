import { useActionVersion, VersionRecovery } from './version-recovery';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  ArrowUpRight,
  ChevronRight,
  MessageSquare,
  Pencil,
} from 'lucide-react';
import {
  attemptLabels,
  helpfulnessLabels,
  describeAge,
  todayInShanghai,
  getActionFieldsError,
  type ActionCard,
  type ActionFields as Fields,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  PageHeader,
  RequestState,
  MutationError,
} from '@/features/navigation/page';
import {
  usePageData,
  usePageList,
  useMutation,
} from '@/features/children/use-page-data';
import { KnowledgeReferences } from '@/features/answers/knowledge-references';
import { createOperation } from '@/lib/context-api';
import {
  actionReceiptPath,
  actionsApi,
  actionsChanged,
  type ActionDeletionReceipt,
} from './api';
import { ActionFields } from './action-fields';
import { FeedbackForm } from './feedback-form';
import { ContinueDialog } from './continue-dialog';
import { DeleteAction, DeletedActionReceipt } from './delete-action';
import { useActionWorkspace } from './workspace';

export function ActionListItem({ card }: { card: ActionCard }) {
  return (
    <li className="min-w-0">
      <Link
        className="flex min-w-0 items-center gap-4 px-4 py-5 outline-ring/50 hover:bg-secondary/40 focus-visible:outline-3 focus-visible:-outline-offset-3 sm:px-6 sm:py-6"
        to={`/actions/${card.id}`}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 className="break-words font-medium">{card.title}</h2>
          {card.sourceState === 'available' ? (
            <p className="line-clamp-2 break-words text-sm leading-6 text-muted-foreground">
              {card.steps}
            </p>
          ) : null}
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
            <span className="break-words">{card.subjectName}</span>
            <span>
              {new Date(card.createdAt).toLocaleDateString('zh-CN', {
                timeZone: 'Asia/Shanghai',
              })}{' '}
              保存
            </span>
            <Badge variant={card.feedback.attempt ? 'secondary' : 'outline'}>
              {card.feedback.attempt
                ? attemptLabels[card.feedback.attempt]
                : '尚未记录'}
            </Badge>
            {card.feedback.helpfulness ? (
              <span>{helpfulnessLabels[card.feedback.helpfulness]}</span>
            ) : null}
            {card.sourceState !== 'available' ? (
              <Badge variant="outline">
                {card.sourceState === 'unavailable'
                  ? '暂时无法核验来源'
                  : '来源待复核'}
              </Badge>
            ) : null}
          </div>
        </div>
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
      </Link>
    </li>
  );
}

export function ActionsPage() {
  const page = usePageList<ActionCard>('/actions', 'parenting:actions-changed');
  return (
    <>
      <PageHeader
        title="我的行动"
        description="把想尝试的留下来，按自己的节奏记录和调整。"
      />
      <RequestState
        loading={page.loading}
        error={page.error}
        status={page.status}
        retry={page.reload}
      />
      {!page.loading && !page.error && !page.items.length ? (
        <div className="flex flex-col items-start gap-4 border-t py-10">
          <h2 className="font-medium">从一个想尝试的建议开始</h2>
          <p className="text-sm text-muted-foreground">
            新版回答完整生成后，可以整理成行动，确认后再保存。
          </p>
          <Button asChild>
            <Link to="/ask">聊一个新问题</Link>
          </Button>
        </div>
      ) : null}
      <ul className="min-w-0 divide-y overflow-hidden rounded-lg border bg-card empty:hidden">
        {page.items.map((card) => (
          <ActionListItem key={card.id} card={card} />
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
            加载更多行动
          </Button>
        </div>
      ) : null}
    </>
  );
}

function EditAction({
  card,
  onSaved,
  onCancel,
}: {
  card: ActionCard;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState<Fields>({
    title: card.title,
    steps: card.steps,
    conditions: card.conditions,
  });
  const [error, setError] = useState('');
  const mutation = useMutation();
  const recovery = useActionVersion(card.version);
  const operation = useRef(createOperation());
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        const error = getActionFieldsError(value);
        setError(error);
        if (error) return;
        const input = { ...value, expectedVersion: recovery.version };
        void mutation
          .perform(() =>
            actionsApi.update(card.id, {
              ...input,
              operationId: operation.current(input),
            }),
          )
          .then((saved) => {
            if (saved) {
              actionsChanged();
              onSaved();
            }
          });
      }}
    >
      <ActionFields
        value={value}
        onChange={setValue}
        disabled={mutation.pending}
      />
      <MutationError message={error || mutation.error} />
      {mutation.error ? (
        <VersionRecovery id={card.id} state={recovery} />
      ) : null}
      <div className="flex justify-end gap-2 border-t pt-4">
        <Button
          variant="outline"
          type="button"
          disabled={mutation.pending}
          onClick={onCancel}
        >
          取消
        </Button>
        <Button type="submit" disabled={mutation.pending}>
          {mutation.pending ? '正在保存…' : '保存修改'}
        </Button>
      </div>
    </form>
  );
}

export function ActionDetail({
  card,
  reload,
  checkingSource,
  onDeleted,
}: {
  card: ActionCard;
  reload: () => void;
  checkingSource: boolean;
  onDeleted: (receipt: ActionDeletionReceipt) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [savedFeedbackVersion, setSavedFeedbackVersion] = useState<
    number | null
  >(null);
  const available = card.sourceState === 'available';
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="flex min-w-0 flex-col gap-5">
        <Link
          className="w-fit text-sm text-muted-foreground hover:text-foreground"
          to="/actions"
        >
          ← 我的行动
        </Link>
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:justify-between">
          <div className="min-w-0">
            <h1
              tabIndex={-1}
              className="break-words font-display text-2xl font-semibold tracking-tight"
            >
              {card.title}
            </h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {card.subjectName} · 回答时
              {describeAge(
                card.age,
                todayInShanghai(new Date(card.sourceCreatedAt)),
              )}{' '}
              ·{' '}
              {new Date(card.createdAt).toLocaleDateString('zh-CN', {
                timeZone: 'Asia/Shanghai',
              })}{' '}
              保存
            </p>
            <Link
              className="mt-3 inline-flex w-fit items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
              to={`/conversations/${card.source.conversationId}`}
            >
              <MessageSquare aria-hidden="true" className="size-4" />
              查看原会话
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ContinueDialog
              key={`${card.id}:${card.version}:${card.sourceState}`}
              card={card}
              checkingSource={checkingSource}
              reload={reload}
            />
            <DeleteAction id={card.id} onDeleted={onDeleted} />
          </div>
        </div>
      </header>
      {!available ? (
        <Alert>
          <AlertTitle>
            {card.sourceState === 'unavailable'
              ? '暂时无法核验来源'
              : '行动来源需要复核'}
          </AlertTitle>
          <AlertDescription>
            <p>
              历史时间和反馈仍保留，相关步骤、条件及来源正文已暂时隐藏，不能带入讨论。
            </p>
            <Button variant="outline" size="sm" onClick={reload}>
              重新检查来源
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <Tabs defaultValue="content" className="min-w-0 gap-6">
        <div className="border-b">
          <TabsList variant="line" aria-label="行动信息">
            <TabsTrigger value="content">行动内容</TabsTrigger>
            <TabsTrigger value="feedback">尝试反馈</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent
          value="content"
          forceMount
          className="min-w-0 data-[state=inactive]:hidden"
        >
          {available ? (
            <section
              className="flex min-w-0 flex-col gap-5"
              aria-label="行动内容"
            >
              {editing ? (
                <EditAction
                  card={card}
                  onCancel={() => setEditing(false)}
                  onSaved={() => {
                    setEditing(false);
                    reload();
                  }}
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-lg font-medium">
                      这次想尝试的事
                    </h2>
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="编辑行动"
                            onClick={() => setEditing(true)}
                          >
                            <Pencil aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>编辑行动</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </div>
                  <p className="whitespace-pre-wrap break-words leading-7">
                    {card.steps}
                  </p>
                  {card.conditions ? (
                    <div className="border-t pt-5">
                      <h3 className="mb-2 font-medium">适用条件</h3>
                      <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
                        {card.conditions}
                      </p>
                    </div>
                  ) : null}
                </>
              )}
            </section>
          ) : null}
          <p className="mt-6 text-xs leading-6 text-muted-foreground">
            {!available
              ? '来源当前无法核验，不能将此行动视为已获资料支持。'
              : card.knowledgeUsed
                ? '来源回答参考了资料，编辑后的行动需自行确认。'
                : '来源回答未使用知识依据，不能将此行动视为已获资料支持。'}
          </p>
          <details className="mt-4 min-w-0 border-t pt-4 text-sm text-muted-foreground">
            <summary className="w-fit cursor-pointer rounded-sm outline-ring/50 focus-visible:outline-3">
              来源说明
            </summary>
            <p className="my-4 leading-6">
              回答时间：
              {new Date(card.sourceCreatedAt).toLocaleString('zh-CN', {
                timeZone: 'Asia/Shanghai',
              })}
              。 这份行动由你从回答中整理并保存；保存不代表专业审核通过。
            </p>
            {available && card.references.length ? (
              <KnowledgeReferences
                references={card.references}
                excerpts={null}
              />
            ) : null}
          </details>
        </TabsContent>
        <TabsContent
          value="feedback"
          forceMount
          className="min-w-0 data-[state=inactive]:hidden"
        >
          <section
            className="flex min-w-0 flex-col gap-5"
            aria-label="行动反馈"
          >
            <div>
              <h2 className="font-display text-lg font-medium">
                这次尝试怎么样？
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                按实际情况记录，两项可以分别填写，也可以留空。
              </p>
            </div>
            <FeedbackForm
              key={`${card.id}:${card.version}`}
              card={card}
              saved={savedFeedbackVersion === card.version}
              onSavedVersionChange={setSavedFeedbackVersion}
            />
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export function ActionPage() {
  const { id } = useParams();
  return id ? <ActionPageContent key={id} id={id} /> : null;
}

function ActionPageContent({ id }: { id: string }) {
  const [confirmed, setConfirmed] = useState<ActionDeletionReceipt | null>(
    null,
  );
  const { discardDeletedAction } = useActionWorkspace();
  const page = usePageData<ActionCard>(
    confirmed ? null : `/actions/${id}`,
    'parenting:actions-changed',
  );
  const lookup = !confirmed && !page.loading && page.status === 404;
  const recovery = usePageData<ActionDeletionReceipt>(
    lookup ? actionReceiptPath(id) : null,
  );
  const conversationId = page.data?.source.conversationId;

  useEffect(() => {
    if (recovery.data)
      discardDeletedAction(
        id,
        recovery.data.affected.conversations > 0 ? conversationId : undefined,
      );
  }, [recovery.data, discardDeletedAction, id, conversationId]);

  const receipt = confirmed ?? recovery.data;
  if (receipt) return <DeletedActionReceipt receipt={receipt} />;
  if (lookup)
    return (
      <>
        <PageHeader
          title="行动详情"
          back={{ to: '/actions', label: '我的行动' }}
        />
        <RequestState
          loading={recovery.loading}
          error={recovery.error}
          status={recovery.status}
          retry={recovery.reload}
        />
        {!recovery.loading && recovery.status === 404 ? (
          <Button variant="outline" onClick={page.reload}>
            重新核对删除结果
          </Button>
        ) : null}
      </>
    );

  return (
    <>
      <RequestState
        loading={page.loading}
        error={page.error}
        status={page.status}
        retry={page.reload}
      />
      {!page.error && page.data ? (
        <ActionDetail
          card={page.data}
          reload={page.reload}
          checkingSource={page.loading}
          onDeleted={(result) => {
            discardDeletedAction(
              id,
              result.affected.conversations > 0 ? conversationId : undefined,
            );
            setConfirmed(result);
            actionsChanged();
          }}
        />
      ) : null}
    </>
  );
}
