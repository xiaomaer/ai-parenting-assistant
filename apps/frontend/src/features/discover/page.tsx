import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  CalendarDays,
  HeartHandshake,
  MessagesSquare,
  Smile,
  Sprout,
} from 'lucide-react';
import {
  describeAge,
  todayInShanghai,
  type Category,
  type CategoryId,
  type Child,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { useActionWorkspace } from '@/features/action-cards/workspace';
import {
  useMutation,
  usePageData,
  usePageList,
} from '@/features/children/use-page-data';
import { MutationError, RequestState } from '@/features/navigation/page';
import { contextRequest } from '@/lib/context-api';
import { cn } from '@/lib/utils';
import { DiscoveryResults } from './results';

const categoryStyles = {
  'daily-care': {
    Icon: HeartHandshake,
    color: 'bg-secondary text-primary-emphasis',
  },
  development: {
    Icon: Sprout,
    color: 'bg-discovery-development/10 text-discovery-development',
  },
  communication: {
    Icon: MessagesSquare,
    color: 'bg-discovery-communication/10 text-discovery-communication',
  },
  emotions: {
    Icon: Smile,
    color: 'bg-discovery-emotions/10 text-discovery-emotions',
  },
  caregiver: {
    Icon: BookOpen,
    color: 'bg-discovery-caregiver/10 text-discovery-caregiver',
  },
};

export function DiscoveryPage() {
  const categories = usePageData<Category[]>('/categories');
  const follows = usePageData<CategoryId[]>('/follows');
  const children = usePageList<Child>(
    '/children',
    'parenting:children-changed',
  );
  const { deletedChildren } = useActionWorkspace();
  const mutation = useMutation();
  const [followingOnly, setFollowingOnly] = useState(false);
  const [category, setCategory] = useState<CategoryId>('daily-care');
  const [selectedChild, setSelectedChild] = useState('');
  const [draft, setDraft] = useState('');
  const [months, setMonths] = useState<number>();
  const monthsInput = useRef<HTMLInputElement>(null);
  const [confirmation, setConfirmation] = useState<{
    childId: string;
    confirmedVersion: number;
    confirmedOn: string;
  }>();
  const childrenOptions = children.items.filter(
    (child) => !deletedChildren.has(child.id),
  );
  const child = childrenOptions.find((entry) => entry.id === selectedChild);
  const childChanged = !!selectedChild && !child;
  const visible = (categories.data ?? []).filter(
    ({ id }) => !followingOnly || follows.data?.includes(id),
  );
  const current = visible.find(({ id }) => id === category) ?? visible[0];
  const followed = !!current && (follows.data?.includes(current.id) ?? false);
  const confirmedChild =
    child &&
    confirmation?.childId === child.id &&
    confirmation.confirmedVersion === child.version
      ? confirmation
      : undefined;

  async function changeFollow(id: CategoryId, next: boolean) {
    const result = await mutation.perform(() =>
      contextRequest<{ followed: boolean }>(`/follows/${id}`, {
        method: next ? 'PUT' : 'DELETE',
        body: {},
      }),
    );
    if (result) follows.reload();
  }

  function focusTemporaryMonths() {
    if (selectedChild) {
      flushSync(() => {
        setSelectedChild('');
        setConfirmation(undefined);
      });
    }
    monthsInput.current?.focus();
  }

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <header>
        <h1
          tabIndex={-1}
          className="font-display text-3xl font-semibold tracking-tight outline-none sm:text-4xl"
        >
          发现
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          按孩子月龄浏览养育资料，关注你感兴趣的分类。
        </p>
      </header>

      <section aria-labelledby="discovery-age-heading">
        <Card className="gap-0 py-4">
          <CardContent className="px-4 sm:px-6">
            <div className="flex flex-col gap-3 sm:gap-4 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex shrink-0 items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-secondary text-primary-emphasis">
                  <CalendarDays aria-hidden="true" className="size-5" />
                </span>
                <div>
                  <h2
                    id="discovery-age-heading"
                    className="text-sm font-semibold"
                  >
                    浏览月龄
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    选择孩子或填写临时月龄
                  </p>
                </div>
              </div>
              <form
                className="min-w-0 xl:w-full xl:max-w-[33rem]"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!child) {
                    setSelectedChild('');
                    setMonths(draft === '' ? undefined : Number(draft));
                  }
                }}
              >
                <FieldGroup className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,0.8fr)_auto]">
                  <Field
                    className={cn(
                      'col-span-full min-w-0 [&_[data-slot=native-select-wrapper]]:w-full',
                      !child && 'sm:col-span-1',
                    )}
                  >
                    <FieldLabel htmlFor="discovery-child" className="sr-only">
                      按谁的年龄筛选
                    </FieldLabel>
                    <NativeSelect
                      id="discovery-child"
                      className="max-sm:text-base pointer-coarse:h-11"
                      value={child?.id ?? ''}
                      onChange={(event) => {
                        setSelectedChild(event.target.value);
                        setConfirmation(undefined);
                      }}
                    >
                      <NativeSelectOption value="">
                        使用临时月龄
                      </NativeSelectOption>
                      {childrenOptions.map((option) => (
                        <NativeSelectOption key={option.id} value={option.id}>
                          {option.displayName}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    {child ? (
                      <p className="text-sm text-muted-foreground">
                        {describeAge(child.age)}
                      </p>
                    ) : null}
                  </Field>
                  {!child ? (
                    <>
                      <Field className="min-w-0">
                        <FieldLabel
                          htmlFor="discovery-months"
                          className="sr-only"
                        >
                          临时月龄
                        </FieldLabel>
                        <InputGroup className="pointer-coarse:h-11">
                          <InputGroupInput
                            ref={monthsInput}
                            id="discovery-months"
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={83}
                            step={1}
                            placeholder="例如 18"
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                          />
                          <InputGroupAddon align="inline-end">
                            <InputGroupText aria-hidden="true">
                              个月
                            </InputGroupText>
                          </InputGroupAddon>
                        </InputGroup>
                      </Field>
                      <Button
                        size="lg"
                        type="submit"
                        className="pointer-coarse:h-11"
                      >
                        查看内容
                      </Button>
                    </>
                  ) : null}
                </FieldGroup>
              </form>
            </div>
            <RequestState {...children} retry={children.reload} />
            <MutationError message={children.moreError} />
            {children.hasMore ? (
              <Button
                variant="ghost"
                className="mt-2"
                disabled={children.pending}
                onClick={() => void children.loadMore()}
              >
                加载更多档案
              </Button>
            ) : null}
          </CardContent>
        </Card>
      </section>

      <section
        aria-labelledby="discovery-categories-heading"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="discovery-categories-heading"
            className="text-lg font-semibold"
          >
            养育分类
          </h2>
          <div
            className="flex items-center gap-1 rounded-lg bg-secondary p-1"
            role="group"
            aria-label="分类范围"
          >
            <Button
              size="sm"
              variant={followingOnly ? 'ghost' : 'outline'}
              aria-pressed={!followingOnly}
              onClick={() => setFollowingOnly(false)}
            >
              全部分类
            </Button>
            <Button
              size="sm"
              variant={followingOnly ? 'outline' : 'ghost'}
              aria-pressed={followingOnly}
              onClick={() => setFollowingOnly(true)}
            >
              已关注
            </Button>
          </div>
        </div>
        <RequestState {...categories} retry={categories.reload} />
        <RequestState {...follows} retry={follows.reload} />
        <MutationError message={mutation.error} />
        {visible.length === 0 &&
        followingOnly &&
        follows.data &&
        !follows.error ? (
          <p role="status" className="text-sm text-muted-foreground">
            还没有关注。可在全部分类中添加关注。
          </p>
        ) : null}
        <div
          role="group"
          aria-label="养育分类"
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
        >
          {visible.map(({ id, label }) => {
            const { Icon, color } = categoryStyles[id];
            const active = current?.id === id;

            return (
              <Button
                key={id}
                variant={active ? 'secondary' : 'outline'}
                aria-pressed={active}
                className="h-auto min-h-12 min-w-0 justify-start rounded-lg border py-2 whitespace-normal aria-pressed:border-primary/50 aria-pressed:text-primary-emphasis sm:min-h-16"
                onClick={() => {
                  setCategory(id);
                  mutation.clearError();
                }}
              >
                <span
                  className={cn(
                    'grid size-8 shrink-0 place-items-center rounded-md',
                    color,
                  )}
                >
                  <Icon aria-hidden="true" className="size-4.5" />
                </span>
                <span className="min-w-0 text-left">{label}</span>
              </Button>
            );
          })}
        </div>
      </section>

      {childChanged ? (
        <Card className="gap-0 py-4">
          <CardContent className="flex flex-col items-start gap-3">
            <p role="status" className="text-sm text-muted-foreground">
              所选档案已不可用，请重新选择。
            </p>
            <Button variant="outline" onClick={focusTemporaryMonths}>
              改用临时月龄
            </Button>
          </CardContent>
        </Card>
      ) : current ? (
        <DiscoveryResults
          key={`${current.id}:${child?.id}:${child ? child.version : months}:${confirmedChild?.confirmedOn}`}
          category={current.id}
          {...(child
            ? { childId: child.id }
            : months !== undefined
              ? { months }
              : {})}
          {...confirmedChild}
          followAction={
            <Button
              variant={followed ? 'secondary' : 'outline'}
              aria-pressed={followed}
              disabled={
                !follows.data ||
                follows.loading ||
                !!follows.error ||
                mutation.pending
              }
              onClick={() => void changeFollow(current.id, !followed)}
            >
              {followed ? (
                <BookmarkCheck aria-hidden="true" data-icon="inline-start" />
              ) : (
                <BookmarkPlus aria-hidden="true" data-icon="inline-start" />
              )}
              {followed ? '已关注' : '关注'}
              {current.label}
            </Button>
          }
          onFocusMonths={focusTemporaryMonths}
          onConfirm={() => {
            if (child)
              setConfirmation({
                childId: child.id,
                confirmedVersion: child.version,
                confirmedOn: todayInShanghai(),
              });
          }}
        />
      ) : null}
    </div>
  );
}
