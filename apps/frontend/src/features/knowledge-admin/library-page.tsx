import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { usePageList } from '@/features/children/use-page-data';
import type { KnowledgeSourceSummary } from '@parenting/contracts';
import { Link, useSearchParams } from 'react-router';
import { adminBase, adminChanged } from './api';
import { PageState } from './ui';

export function KnowledgeLibraryPage() {
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const list = usePageList<KnowledgeSourceSummary>(
    `${adminBase}/sources?${params.toString()}`,
    adminChanged,
  );
  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium">资料库</h2>
        <Button asChild>
          <Link to="/admin/knowledge/import">新增 / 导入</Link>
        </Button>
      </div>
      <form
        className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_12rem_9rem_7rem_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const next = new URLSearchParams();
          for (const key of ['search', 'filter', 'topic', 'months']) {
            const value = String(form.get(key) ?? '');
            if (value) next.set(key, value);
          }
          setParams(next);
        }}
      >
        <FieldGroup className="min-w-0">
          <Field>
            <FieldLabel htmlFor="source-search">搜索标题或来源编号</FieldLabel>
            <Input
              key={search}
              id="source-search"
              name="search"
              defaultValue={search}
              maxLength={200}
            />
          </Field>
        </FieldGroup>
        <FieldGroup className="min-w-0">
          <Field>
            <FieldLabel htmlFor="source-filter">可用情况</FieldLabel>
            <NativeSelect
              key={params.get('filter')}
              id="source-filter"
              name="filter"
              defaultValue={params.get('filter') ?? 'all'}
            >
              <NativeSelectOption value="all">全部</NativeSelectOption>
              <NativeSelectOption value="ready">
                具备问答资格
              </NativeSelectOption>
              <NativeSelectOption value="blocked">需要处理</NativeSelectOption>
              <NativeSelectOption value="withdrawn">已撤下</NativeSelectOption>
            </NativeSelect>
          </Field>
        </FieldGroup>
        <FieldGroup className="min-w-0">
          <Field>
            <FieldLabel htmlFor="source-topic">主题</FieldLabel>
            <Input
              key={params.get('topic')}
              id="source-topic"
              name="topic"
              defaultValue={params.get('topic') ?? ''}
              maxLength={200}
            />
          </Field>
        </FieldGroup>
        <FieldGroup className="min-w-0">
          <Field>
            <FieldLabel htmlFor="source-months">适龄（月）</FieldLabel>
            <Input
              key={params.get('months')}
              id="source-months"
              name="months"
              type="number"
              min={0}
              max={83}
              defaultValue={params.get('months') ?? ''}
            />
          </Field>
        </FieldGroup>
        <Button type="submit" variant="outline">
          搜索
        </Button>
      </form>
      <PageState {...list} />
      {!list.loading && !list.error && !list.items.length ? (
        <p className="text-muted-foreground">
          还没有符合条件的资料。可以新增资料或导入已有 JSON 清单。
        </p>
      ) : null}
      <ul className="flex flex-col gap-5">
        {list.items.map((source) => (
          <li
            key={source.sourceId}
            className="flex flex-col gap-3 border-b pb-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <Link
                  to={`/admin/knowledge/sources/${source.sourceId}`}
                  className="break-words font-medium text-primary underline-offset-4 hover:underline"
                >
                  {source.title}
                </Link>
                <p className="break-all text-xs text-muted-foreground">
                  {source.sourceId} · {source.currentVersion ?? '无当前版本'} ·{' '}
                  {source.age
                    ? `${source.age.minMonths}–${source.age.maxMonths} 个月`
                    : '适龄待核查'}
                </p>
              </div>
              <Badge
                variant={source.readiness.eligible ? 'default' : 'secondary'}
              >
                {source.status === 'withdrawn'
                  ? '已撤下'
                  : source.readiness.eligible
                    ? '具备问答资格'
                    : '需要处理'}
              </Badge>
            </div>
            <p className="text-sm">
              {source.readiness.indexed ? '当前索引完整' : '当前索引未完成'} ·{' '}
              {source.readiness.completeCard
                ? '完整短卡合格'
                : '完整短卡不合格'}
            </p>
            {source.readiness.reasons.length ? (
              <p className="text-sm text-muted-foreground">
                {source.readiness.reasons.join('；')}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {list.moreError ? <p role="alert">{list.moreError}</p> : null}
      {list.hasMore ? (
        <div>
          <Button
            variant="outline"
            disabled={list.pending}
            onClick={() => void list.loadMore()}
          >
            加载更多资料
          </Button>
        </div>
      ) : null}
    </section>
  );
}
