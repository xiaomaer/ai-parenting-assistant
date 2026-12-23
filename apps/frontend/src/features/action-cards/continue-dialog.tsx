import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  actionAttachment,
  getActionAttachmentError,
  describeAge,
  todayInShanghai,
  feedbackFields,
  attemptLabels,
  helpfulnessLabels,
  type ActionCard,
  type ActionContinuation,
  type ActionContext,
  type ConversationDetail,
  type Age,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldSet,
  FieldLegend,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { MutationError, RequestState } from '@/features/navigation/page';
import { usePageData, useMutation } from '@/features/children/use-page-data';
import { contextRequest, createOperation } from '@/lib/context-api';
import { actionsApi } from './api';
import { useActionWorkspace } from './workspace';

export function SelectionPreview({
  card,
  context,
}: {
  card: ActionCard;
  context: ActionContext;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm">
      <p className="text-muted-foreground">
        历史行动 ·{' '}
        {new Date(card.sourceCreatedAt).toLocaleDateString('zh-CN', {
          timeZone: 'Asia/Shanghai',
        })}{' '}
        ·{' '}
        {describeAge(card.age, todayInShanghai(new Date(card.sourceCreatedAt)))}
      </p>
      <p className="whitespace-pre-wrap break-words">{context.excerpt}</p>
      {context.feedbackFields.includes('attempt') ? (
        <p>
          尝试：
          {card.feedback.attempt
            ? attemptLabels[card.feedback.attempt]
            : '未填写'}
        </p>
      ) : null}
      {context.feedbackFields.includes('helpfulness') ? (
        <p>
          帮助：
          {card.feedback.helpfulness
            ? helpfulnessLabels[card.feedback.helpfulness]
            : '未填写（未知）'}
        </p>
      ) : null}
      {context.feedbackFields.includes('reason') ? (
        <p className="whitespace-pre-wrap break-words">
          原因：{card.feedback.reason || '未填写'}
        </p>
      ) : null}
    </div>
  );
}

export function ContinueDialog({
  card,
  checkingSource,
  reload,
}: {
  card: ActionCard;
  checkingSource: boolean;
  reload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [excerpt, setExcerpt] = useState(
    [card.title, card.steps, card.conditions].filter(Boolean).join('\n\n'),
  );
  const [selected, setSelected] = useState<ActionContext['feedbackFields']>([]);
  const [plan, setPlan] = useState<ActionContinuation | null>(null);
  const [age, setAge] = useState<Age | null>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const page = usePageData<ConversationDetail>(
    open ? `/conversations/${card.source.conversationId}` : null,
  );
  const mutation = useMutation();
  const operation = useRef(createOperation());
  const workspace = useActionWorkspace();
  const navigate = useNavigate();
  const context = {
    actionId: card.id,
    expectedVersion: card.version,
    excerpt,
    feedbackFields: selected,
  };
  const error = getActionAttachmentError(actionAttachment(card, context));

  useEffect(() => {
    if (plan) confirmationHeading.current?.focus();
  }, [plan]);

  async function prepare(confirm = false) {
    if (!page.data || error) return;
    const body = {
      expectedVersion: card.version,
      expectedConversationVersion:
        plan?.expectedConversationVersion ?? page.data.version,
      excerpt,
      feedbackFields: selected,
    };
    const confirmed =
      confirm && plan
        ? {
            age,
            ...(plan.childVersion
              ? { expectedChildVersion: plan.childVersion }
              : {}),
          }
        : null;
    const result = await mutation.perform(() =>
      actionsApi.continue(card.id, {
        ...body,
        ...(confirmed
          ? {
              confirmation: {
                ...confirmed,
                operationId: operation.current({ ...body, ...confirmed }),
              },
            }
          : {}),
      }),
    );
    if (!result) {
      // 讨论期间来源也可能撤下。普通版本冲突和网络错误保留用户草稿。
      const current = await contextRequest<ActionCard>(
        `/actions/${card.id}`,
      ).catch(() => null);
      if (current && current.sourceState !== 'available') reload();
      return;
    }
    if (result.state === 'confirmation_required') {
      setPlan(result);
      setAge(result.proposed.age);
      return;
    }
    workspace.stage({ continuation: result, card, childId: page.data.childId });
    window.dispatchEvent(new Event('parenting:conversations-changed'));
    setOpen(false);
    navigate(`/conversations/${result.conversationId}`);
  }

  const footer = (
    <div className="shrink-0 space-y-3 border-t pt-3">
      <MutationError message={error || mutation.error} />
      <DialogFooter className="flex-row flex-wrap justify-end">
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={mutation.pending}>
            取消
          </Button>
        </DialogClose>
        <Button
          type="button"
          disabled={
            mutation.pending ||
            page.loading ||
            !!page.error ||
            !!error ||
            !excerpt.trim()
          }
          onClick={() => {
            void prepare(!!plan);
          }}
        >
          {mutation.pending
            ? '正在检查…'
            : plan
              ? '确认背景并准备讨论'
              : '准备讨论草稿'}
        </Button>
      </DialogFooter>
    </div>
  );

  return (
    <Dialog
      open={open && !checkingSource}
      onOpenChange={(value) => {
        if (!mutation.pending) {
          setOpen(value);
          if (value) reload();
          else setPlan(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={checkingSource || card.sourceState !== 'available'}>
          继续讨论
        </Button>
      </DialogTrigger>
      <DialogContent
        className="flex max-h-[min(42rem,calc(100dvh-2rem))] min-h-0 flex-col overflow-y-auto overscroll-contain p-4 sm:max-w-xl sm:p-6"
        showCloseButton={!mutation.pending}
        onEscapeKeyDown={(event) => {
          if (mutation.pending) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (mutation.pending) event.preventDefault();
        }}
      >
        <DialogHeader className="shrink-0 pr-8 text-left">
          <DialogTitle>选择这次带入的内容</DialogTitle>
          <DialogDescription>
            先检查行动和反馈。进入原会话后，手动发送才会生成回答。
          </DialogDescription>
        </DialogHeader>
        <div className="scrollbar-thin -mx-1 min-h-24 flex-1 space-y-4 overflow-y-auto p-1">
          <RequestState
            loading={page.loading}
            error={page.error}
            status={page.status}
            retry={page.reload}
          />
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${id}-excerpt`}>本次讨论的行动</FieldLabel>
              <Textarea
                id={`${id}-excerpt`}
                rows={5}
                className="scrollbar-thin field-sizing-fixed max-h-[32dvh] resize-none overflow-y-auto"
                value={excerpt}
                disabled={mutation.pending}
                onChange={(event) => {
                  setExcerpt(event.target.value);
                  setPlan(null);
                }}
              />
              <FieldDescription>
                长行动可以只选择相关步骤；这不会修改已保存的卡片。
              </FieldDescription>
            </Field>
            <FieldSet>
              <FieldLegend>同时带入哪些反馈</FieldLegend>
              {feedbackFields.map((key) => (
                <Field key={key} orientation="horizontal">
                  <input
                    id={`${id}-${key}`}
                    type="checkbox"
                    checked={selected.includes(key)}
                    disabled={mutation.pending}
                    onChange={(event) => {
                      setSelected(
                        event.target.checked
                          ? [...selected, key]
                          : selected.filter((item) => item !== key),
                      );
                      setPlan(null);
                    }}
                  />
                  <FieldLabel htmlFor={`${id}-${key}`}>
                    {key === 'attempt'
                      ? '是否尝试'
                      : key === 'helpfulness'
                        ? '是否有帮助'
                        : '原因或限制'}
                  </FieldLabel>
                </Field>
              ))}
            </FieldSet>
          </FieldGroup>
          <details className="rounded-md border px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium">
              检查带入内容
            </summary>
            <div className="mt-2">
              <SelectionPreview card={card} context={context} />
            </div>
          </details>
          {plan ? (
            <section className="flex flex-col gap-4" aria-label="确认本次背景">
              <h3
                ref={confirmationHeading}
                tabIndex={-1}
                className="font-medium"
              >
                确认新的会话背景
              </h3>
              <p className="text-sm">
                原背景：{plan.current.subjectName} ·{' '}
                {describeAge(
                  plan.current.age,
                  todayInShanghai(new Date(plan.current.startedAt)),
                )}
              </p>
              <p className="text-sm">
                最新背景：{plan.proposed.subjectName} ·{' '}
                {describeAge(plan.proposed.age)}
              </p>
              <p className="text-sm text-muted-foreground">
                确认后留在原会话，旧消息只供回看，不再用于后续生成；较早对话摘要将清理。
              </p>
              {!page.data?.childId ? (
                <FieldGroup>
                  <Field orientation="horizontal">
                    <input
                      id={`${id}-unknown`}
                      type="checkbox"
                      checked={age === null}
                      onChange={(event) =>
                        setAge(
                          event.target.checked
                            ? null
                            : {
                                kind: 'manual',
                                months: 0,
                                observedOn: todayInShanghai(),
                              },
                        )
                      }
                    />
                    <FieldLabel htmlFor={`${id}-unknown`}>
                      本次年龄未知
                    </FieldLabel>
                  </Field>
                  {age ? (
                    <Field>
                      <FieldLabel htmlFor={`${id}-months`}>
                        确认今天的月龄
                      </FieldLabel>
                      <Input
                        id={`${id}-months`}
                        type="number"
                        min={0}
                        max={83}
                        value={age.kind === 'manual' ? age.months : ''}
                        disabled={mutation.pending}
                        onChange={(event) =>
                          setAge({
                            kind: 'manual',
                            months: Number(event.target.value),
                            observedOn: todayInShanghai(),
                          })
                        }
                      />
                    </Field>
                  ) : null}
                </FieldGroup>
              ) : null}
              {footer}
            </section>
          ) : null}
        </div>
        {plan ? null : footer}
      </DialogContent>
    </Dialog>
  );
}
