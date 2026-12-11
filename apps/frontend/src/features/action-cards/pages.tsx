import { useActionVersion, VersionRecovery } from './version-recovery';
import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
import { actionsApi, actionsChanged } from './api';
import { ActionFields } from './action-fields';
import { FeedbackForm } from './feedback-form';
import { ContinueDialog } from './continue-dialog';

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
      <ul className="grid min-w-0 gap-5 md:grid-cols-2">
        {page.items.map((card) => (
          <li key={card.id} className="min-w-0">
            <Card>
              <CardHeader>
                <CardDescription>
                  {card.subjectName} ·{' '}
                  {new Date(card.createdAt).toLocaleDateString('zh-CN', {
                    timeZone: 'Asia/Shanghai',
                  })}
                </CardDescription>
                <CardTitle>
                  <Link
                    className="break-words hover:text-primary"
                    to={`/actions/${card.id}`}
                  >
                    {card.title}
                  </Link>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">
                    {card.feedback.attempt
                      ? attemptLabels[card.feedback.attempt]
                      : '尚未记录尝试'}
                  </Badge>
                  <Badge variant="outline">
                    {card.feedback.helpfulness
                      ? helpfulnessLabels[card.feedback.helpfulness]
                      : '帮助程度未知'}
                  </Badge>
                  {card.sourceState !== 'available' ? (
                    <Badge variant="outline">来源待复核</Badge>
                  ) : null}
                </div>
              </CardContent>
            </Card>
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
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={mutation.pending}>
          {mutation.pending ? '正在保存…' : '保存修改'}
        </Button>
        <Button
          variant="outline"
          type="button"
          disabled={mutation.pending}
          onClick={onCancel}
        >
          取消修改
        </Button>
      </div>
    </form>
  );
}

function ActionDetail({
  card,
  reload,
}: {
  card: ActionCard;
  reload: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const available = card.sourceState === 'available';
  return (
    <div className="flex min-w-0 flex-col gap-9">
      <PageHeader
        title={card.title}
        description={`${card.subjectName} · ${describeAge(card.age, todayInShanghai(new Date(card.sourceCreatedAt)))}`}
        back={{ to: '/actions', label: '我的行动' }}
        action={
          <ContinueDialog key={`${card.id}:${card.version}`} card={card} />
        }
      />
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
      {available ? (
        <section className="flex flex-col gap-5" aria-label="行动内容">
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
                <Button variant="outline" onClick={() => setEditing(true)}>
                  编辑行动
                </Button>
              </div>
              <p className="whitespace-pre-wrap break-words leading-7">
                {card.steps}
              </p>
              {card.conditions ? (
                <div>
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
      <section
        className="flex flex-col gap-5 border-t pt-7"
        aria-label="行动反馈"
      >
        <h2 className="font-display text-lg font-medium">尝试之后</h2>
        <FeedbackForm
          key={`${card.id}:${card.version}`}
          card={card}
          onSaved={reload}
        />
      </section>
      <section
        className="flex min-w-0 flex-col gap-4 border-t pt-7"
        aria-label="行动来源"
      >
        <h2 className="font-display text-lg font-medium">保存时的来源</h2>
        <p className="text-sm text-muted-foreground">
          回答时间：
          {new Date(card.sourceCreatedAt).toLocaleString('zh-CN', {
            timeZone: 'Asia/Shanghai',
          })}
          。
          {card.knowledgeUsed
            ? '来源回答参考了资料，编辑后的行动需自行确认。'
            : '未确认知识依据，不能将此行动视为已获资料支持。'}
          保存不代表专业审核通过。
        </p>
        <Link
          className="w-fit text-sm text-primary underline underline-offset-4"
          to={`/conversations/${card.source.conversationId}`}
        >
          回看来源会话
        </Link>
        {available && card.references.length ? (
          <KnowledgeReferences references={card.references} excerpts={null} />
        ) : null}
      </section>
    </div>
  );
}

export function ActionPage() {
  const { id } = useParams();
  const page = usePageData<ActionCard>(
    `/actions/${id}`,
    'parenting:actions-changed',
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
        <ActionDetail card={page.data} reload={page.reload} />
      ) : null}
    </>
  );
}
