import { useState } from 'react';
import {
  describeAge,
  todayInShanghai,
  type Category,
  type CategoryId,
  type Child,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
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
import {
  MutationError,
  PageHeader,
  RequestState,
} from '@/features/navigation/page';
import { contextRequest } from '@/lib/context-api';
import { DiscoveryResults } from './results';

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

  return (
    <div>
      <PageHeader
        title="发现"
        description="关注感兴趣的分类，按孩子月龄浏览养育资料。"
      />
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <section
          aria-labelledby="discovery-filters-heading"
          className="min-w-0 space-y-5"
        >
          <h2 id="discovery-filters-heading" className="text-lg font-medium">
            浏览设置
          </h2>
          <Field className="[&_[data-slot=native-select-wrapper]]:max-w-52">
            <FieldLabel htmlFor="discovery-child">按谁的年龄筛选</FieldLabel>
            <NativeSelect
              id="discovery-child"
              value={child?.id ?? ''}
              onChange={(event) => {
                setSelectedChild(event.target.value);
                setConfirmation(undefined);
              }}
            >
              <NativeSelectOption value="">使用临时月龄</NativeSelectOption>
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
          <RequestState {...children} retry={children.reload} />
          <MutationError message={children.moreError} />
          {children.hasMore ? (
            <Button
              variant="ghost"
              disabled={children.pending}
              onClick={() => void children.loadMore()}
            >
              加载更多档案
            </Button>
          ) : null}
          {!child ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                setSelectedChild('');
                setMonths(draft === '' ? undefined : Number(draft));
              }}
            >
              <Field className="w-36">
                <FieldLabel htmlFor="discovery-months">临时月龄</FieldLabel>
                <Input
                  id="discovery-months"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={83}
                  step={1}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                />
              </Field>
              <Button variant="outline" type="submit">
                筛选
              </Button>
            </form>
          ) : null}
          <div className="space-y-3 border-t pt-4">
            <div
              className="flex flex-wrap gap-1"
              role="group"
              aria-label="分类范围"
            >
              <Button
                size="sm"
                variant={followingOnly ? 'ghost' : 'secondary'}
                aria-pressed={!followingOnly}
                onClick={() => setFollowingOnly(false)}
              >
                全部分类
              </Button>
              <Button
                size="sm"
                variant={followingOnly ? 'secondary' : 'ghost'}
                aria-pressed={followingOnly}
                onClick={() => setFollowingOnly(true)}
              >
                已关注
              </Button>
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
              className="flex flex-wrap gap-1 lg:flex-col lg:items-start"
            >
              {visible.map(({ id, label }) => (
                <Button
                  key={id}
                  variant={current?.id === id ? 'secondary' : 'ghost'}
                  aria-pressed={current?.id === id}
                  onClick={() => {
                    setCategory(id);
                    mutation.clearError();
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
            {current ? (
              <Button
                variant="outline"
                aria-pressed={followed}
                disabled={
                  !follows.data ||
                  follows.loading ||
                  !!follows.error ||
                  mutation.pending
                }
                onClick={() => void changeFollow(current.id, !followed)}
              >
                {followed ? '取消关注' : '关注'}
                {current.label}
              </Button>
            ) : null}
          </div>
        </section>
        {childChanged ? (
          <div className="space-y-3">
            <p role="status" className="text-sm text-muted-foreground">
              所选档案已不可用，请重新选择。
            </p>
            <Button variant="outline" onClick={() => setSelectedChild('')}>
              改用临时月龄
            </Button>
          </div>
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
    </div>
  );
}
