import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  ArrowUpRight,
  ChevronDown,
  NotebookPen,
  SlidersHorizontal,
} from 'lucide-react';
import {
  describeAge,
  getChatInputError,
  getAgeError,
  needsAgeConfirmation,
  todayInShanghai,
  type Child,
  type Conversation,
  type Memory,
  type MemoryContext,
  type DiscoveryRef,
  type ModelInfo,
} from '@parenting/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FieldGroup, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { contextApi, createOperation } from '@/lib/context-api';
import { childDialogNavigation } from '@/lib/child-dialog-routes';
import { AgeFields, emptyAge, readAge } from './age-fields';
import { QuestionTopics } from './question-topics';
import { QuestionSubjectMenu } from './question-subject-menu';
import { ChatInputNotices } from '@/features/answers/chat-input-notices';
import { MemoryPicker, memoryContext } from '@/features/memories/memory-picker';
import { usePageData } from './use-page-data';

function readDiscoveryDraft(state: unknown) {
  if (!state || typeof state !== 'object' || !('discoveryDraft' in state))
    return null;
  const draft = state.discoveryDraft;
  if (
    !draft ||
    typeof draft !== 'object' ||
    !('question' in draft) ||
    typeof draft.question !== 'string' ||
    draft.question.length > 1000
  )
    return null;
  const months = 'months' in draft ? draft.months : undefined;
  return {
    question: draft.question,
    title:
      'title' in draft && typeof draft.title === 'string'
        ? draft.title
        : undefined,
    ref:
      'sourceId' in draft &&
      typeof draft.sourceId === 'string' &&
      'version' in draft &&
      typeof draft.version === 'string'
        ? { sourceId: draft.sourceId, version: draft.version }
        : undefined,
    age:
      typeof months === 'number' &&
      Number.isInteger(months) &&
      months >= 0 &&
      months <= 83
        ? { ...emptyAge, mode: 'manual' as const, months: String(months) }
        : emptyAge,
  };
}

export function NewQuestion({
  children,
  selected,
  onSelect,
  pending,
  perform,
  onCreated,
}: {
  children: Child[];
  selected: string;
  onSelect: (id: string) => void;
  pending: boolean;
  perform: <T>(action: () => Promise<T>) => Promise<T | null>;
  onCreated: (
    row: Conversation,
    memory?: MemoryContext,
    discoveryRef?: DiscoveryRef,
  ) => void;
}) {
  const location = useLocation();
  const discoveryDraft = readDiscoveryDraft(location.state);
  const [draft, setDraft] = useState(discoveryDraft?.age ?? emptyAge);
  const [question, setQuestion] = useState(discoveryDraft?.question ?? '');
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState('');
  const [memory, setMemory] = useState<Memory | null>(null);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const operation = useRef(createOperation());
  const navigate = useNavigate();
  const child = children.find((row) => row.id === selected);
  const model = usePageData<ModelInfo>(child ? '/model-config' : null);
  const chosen = child && memory?.childId === child.id ? memory : null;
  useEffect(() => setMemory(null), [selected]);
  const confirmationKey = `${child?.id}:${child?.version}:${todayInShanghai()}`;
  const needsConfirmation = !!child && needsAgeConfirmation(child.age);
  const awaitingConfirmation =
    needsConfirmation && confirmed !== confirmationKey;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const age = child ? child.age : readAge(draft);
    const message =
      selected && !child
        ? '当前档案未加载，请重新选择对象'
        : getChatInputError(question) ||
          (chosen && (!model.data || model.data.mode === 'disabled')
            ? '当前模式无法带入记忆，请先移除记忆再发送'
            : '') ||
          getAgeError(age) ||
          (needsConfirmation && confirmed !== confirmationKey
            ? '请先确认本次使用的年龄，或编辑档案更新月龄'
            : '');
    setError(message);
    if (message) return;
    const body = child
      ? {
          kind: 'child' as const,
          childId: child.id,
          childVersion: child.version,
          question: question.trim(),
          ...(confirmed === confirmationKey
            ? { confirmedOn: todayInShanghai() }
            : {}),
        }
      : { kind: 'temporary' as const, age, question: question.trim() };
    const created = await perform(() =>
      contextApi.createConversation({
        ...body,
        operationId: operation.current(body),
      }),
    );
    if (created) {
      setQuestion('');
      operation.current = createOperation();
      const ref =
        discoveryDraft?.title &&
        question.includes('《' + discoveryDraft.title + '》')
          ? discoveryDraft.ref
          : undefined;
      onCreated(created, memoryContext(chosen), ref);
    }
  }

  return (
    <>
      <form
        onSubmit={(event) => {
          void submit(event);
        }}
        aria-busy={pending}
        onInvalidCapture={(event) => {
          const details = (event.target as HTMLElement).closest('details');
          if (details) details.open = true;
        }}
      >
        <div className="rounded-[20px] border border-composer-border bg-card px-4 pt-5 pb-4 shadow-[var(--composer-shadow)] transition-[border-color,box-shadow] focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10 sm:rounded-[23px] sm:px-6 sm:pt-6 sm:pb-5">
          <FieldLabel
            htmlFor="new-question"
            className="mb-2 block text-xs font-normal text-muted-foreground"
          >
            写下此刻想聊的事
          </FieldLabel>
          <Textarea
            ref={questionInput}
            id="new-question"
            required
            maxLength={1000}
            rows={3}
            disabled={pending}
            aria-invalid={!!error}
            aria-describedby={
              error
                ? 'new-question-error new-question-capability'
                : 'new-question-capability'
            }
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            className="field-sizing-fixed min-h-[129px] resize-y rounded-none border-0 px-0 py-0 leading-[1.85] shadow-none focus-visible:ring-0 sm:min-h-28 md:text-[15px] dark:bg-transparent"
            placeholder="比如：每次提醒孩子收玩具，他都会发脾气，我可以怎么说？"
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-2 has-[details[open]]:w-full">
              <QuestionSubjectMenu
                children={children}
                selected={selected}
                disabled={pending}
                onSelect={(id) => {
                  if (id !== selected) setMemory(null);
                  onSelect(id);
                  setError('');
                }}
                onCreate={() => {
                  void navigate(
                    '/children/new',
                    childDialogNavigation(location),
                  );
                }}
              />
              {child ? (
                <p className="text-xs leading-5 break-words text-muted-foreground">
                  {describeAge(child.age)}
                </p>
              ) : null}
              {!child ? (
                <details className="group max-w-full text-xs open:order-last open:w-full">
                  <summary className="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1 rounded-md text-muted-foreground outline-ring/50 focus-visible:outline-3 [&::-webkit-details-marker]:hidden">
                    <SlidersHorizontal
                      aria-hidden="true"
                      className="hidden size-3.5 sm:block"
                    />
                    {discoveryDraft &&
                    draft.mode === 'manual' &&
                    draft.months &&
                    !getAgeError(readAge(draft))
                      ? `${draft.months} 月龄`
                      : '补充本次年龄'}
                    <ChevronDown
                      aria-hidden="true"
                      className="size-3 transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <div className="mt-4 border-t pt-5">
                    <FieldGroup>
                      <AgeFields
                        value={draft}
                        onChange={setDraft}
                        allowUnknown
                        disabled={pending}
                      />
                    </FieldGroup>
                  </div>
                </details>
              ) : null}
            </div>
            <Button type="submit" disabled={pending} className="ml-auto">
              {pending ? '正在发送…' : '发送'}
              <ArrowUpRight aria-hidden="true" />
            </Button>
          </div>
          {child &&
          (chosen || (model.data && model.data.mode !== 'disabled')) ? (
            <div className="mt-3">
              <MemoryPicker
                key={child.id}
                childId={child.id}
                childName={child.displayName}
                value={chosen}
                onChange={setMemory}
                disabled={pending}
              />
            </div>
          ) : null}
          {child && (!child.age || awaitingConfirmation) ? (
            <div className="mt-3 flex flex-col items-start gap-2">
              <p className="text-xs leading-5 text-muted-foreground">
                {awaitingConfirmation
                  ? '这份手动年龄不是今天确认的，请核实；如有变化，请编辑档案。'
                  : '这份档案尚无年龄，可先记录问题，也可编辑档案补充。'}
              </p>
              <div className="flex max-w-full flex-wrap gap-2">
                {awaitingConfirmation ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      setConfirmed(confirmationKey);
                      setError('');
                      document.getElementById('question-subject')?.focus();
                    }}
                  >
                    确认本次仍使用以上月龄
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  data-child-dialog-trigger
                  onClick={() => {
                    void navigate(
                      `/children/${child.id}/edit`,
                      childDialogNavigation(location),
                    );
                  }}
                >
                  编辑档案
                </Button>
              </div>
            </div>
          ) : null}
          {error ? (
            <Alert
              id="new-question-error"
              className="mt-4"
              variant="destructive"
            >
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      </form>
      <ChatInputNotices text={question} />
      <p
        id="new-question-capability"
        className="mt-4 flex items-start justify-center gap-1.5 text-center text-[11px] leading-5 text-muted-foreground"
      >
        <NotebookPen aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        可以描述真实养育情况；无需提供姓名、联系方式或精确住址。
      </p>
      <QuestionTopics
        disabled={pending}
        onChoose={(prompt) => {
          setQuestion(prompt);
          setError('');
          questionInput.current?.focus({ preventScroll: true });
        }}
      />
    </>
  );
}
