import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { usePageList } from '@/features/children/use-page-data';
import type { KnowledgeSourceSummary } from '@parenting/contracts';
import { ChevronDown, Plus, Search } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { adminBase, adminChanged } from './api';
import {
  Check,
  DetailLink,
  SourceIcon,
  SourceStatus,
  sourcePath,
} from './source-ui';
import { PageHeading, PageState, panel } from './ui';

const columns =
  'lg:grid-cols-[2.3fr_1fr_1fr_.9fr_.9fr_7rem_5rem] lg:items-center lg:gap-4 lg:px-6';

export function KnowledgeLibraryPage() {
  const [params, setParams] = useSearchParams();
  return (
    <section>
      <PageHeading title="资料库">
        <Button asChild>
          <Link to={adminBase + '/import'}>
            <Plus aria-hidden />
            新增 / 导入
          </Link>
        </Button>
      </PageHeading>
      <LibraryResults
        key={params.toString()}
        params={params}
        search={setParams}
      />
    </section>
  );
}

function LibraryResults({
  params,
  search,
}: {
  params: URLSearchParams;
  search: (next: URLSearchParams) => void;
}) {
  const list = usePageList<KnowledgeSourceSummary>(
    `${adminBase}/sources?${params}`,
    adminChanged,
  );
  const topics = new Set(list.items.flatMap((source) => source.topics));
  return (
    <section aria-label="资料列表" className={panel}>
      <form
        className="grid grid-cols-2 min-[380px]:grid-cols-3 items-center gap-2 p-4 lg:grid-cols-[2.6fr_1.2fr_1fr_.9fr_auto] lg:gap-4 lg:px-6 lg:py-[22px] [&_[data-slot=native-select-wrapper]]:w-full [&_[data-slot=native-select-wrapper]]:min-w-0"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const next = new URLSearchParams();
          for (const key of ['search', 'filter', 'topic', 'months']) {
            const value = String(form.get(key) ?? '').trim();
            if (value) next.set(key, value);
          }
          search(next);
        }}
      >
        <div className="col-span-full min-w-0 lg:col-span-1">
          <InputGroup>
            <InputGroupInput
              aria-label="搜索标题或来源编号"
              name="search"
              placeholder="搜索标题或来源编号"
              defaultValue={params.get('search') ?? ''}
              maxLength={200}
            />
            <InputGroupAddon>
              <Search aria-hidden />
            </InputGroupAddon>
          </InputGroup>
        </div>
        <NativeSelect
          aria-label="可用情况"
          name="filter"
          defaultValue={params.get('filter') ?? ''}
        >
          <NativeSelectOption value="">全部状态</NativeSelectOption>
          <NativeSelectOption value="ready">具备问答资格</NativeSelectOption>
          <NativeSelectOption value="blocked">需要处理</NativeSelectOption>
          <NativeSelectOption value="withdrawn">已撤下</NativeSelectOption>
        </NativeSelect>
        <Input
          aria-label="主题"
          placeholder="全部主题"
          name="topic"
          list="source-topics"
          defaultValue={params.get('topic') ?? ''}
          maxLength={200}
        />
        <datalist id="source-topics">
          {Array.from(topics, (t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <Input
          aria-label="适龄（月）"
          placeholder="月龄"
          name="months"
          className="max-[380px]:col-span-2"
          type="number"
          min={0}
          max={83}
          defaultValue={params.get('months') ?? ''}
        />
        <div className="flex justify-end gap-1 col-span-full lg:col-span-1 lg:gap-3">
          <Button
            type="reset"
            variant="ghost"
            onClick={() => search(new URLSearchParams())}
          >
            重置
          </Button>
          <Button type="submit" variant="outline">
            搜索
          </Button>
        </div>
      </form>
      <div
        className={`hidden border-y bg-app-background py-3 text-[13px] font-medium text-muted-foreground lg:grid ${columns}`}
        aria-hidden
      >
        <span>资料名称 / 来源编号</span>
        <span>主题</span>
        <span>适用月龄</span>
        <span>当前索引</span>
        <span>完整短卡</span>
        <span>问答资格</span>
        <span className="text-right">操作</span>
      </div>
      {list.loading || list.error ? (
        <div className="p-5">
          <PageState {...list} />
        </div>
      ) : !list.items.length ? (
        <p className="p-6 text-muted-foreground">
          没有符合条件的资料。可重置筛选，或新增 / 导入资料。
        </p>
      ) : null}
      <ul className="divide-y border-t lg:border-t-0">
        {list.items.map((source) => (
          <SourceRow key={source.sourceId} source={source} />
        ))}
      </ul>
      {list.moreError && (
        <p role="alert" className="px-5 text-destructive">
          {list.moreError}
        </p>
      )}
      {list.items.length > 0 && (
        <div className="flex min-h-14 items-center justify-between border-t px-4 text-[13px] text-muted-foreground sm:px-6">
          已显示 {list.items.length} 条资料
          {list.hasMore && (
            <Button
              variant="ghost"
              disabled={list.pending}
              onClick={() => void list.loadMore()}
            >
              加载更多
              <ChevronDown aria-hidden />
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function SourceRow({ source }: { source: KnowledgeSourceSummary }) {
  const { readiness, age, sourceId } = source;
  const withdrawn = source.status === 'withdrawn';
  return (
    <li
      className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 p-4 text-xs max-[360px]:gap-x-1 max-[360px]:px-2 hover:bg-app-background/60 lg:min-h-[78px] lg:py-3 lg:text-sm ${columns}`}
    >
      <Link
        to={sourcePath(sourceId)}
        className="col-span-2 flex min-w-0 items-center gap-2.5 hover:text-primary-emphasis lg:col-span-1 lg:gap-3"
      >
        <SourceIcon source={source} />
        <div className="min-w-0">
          <strong className="text-sm font-semibold lg:text-[15px]">
            {source.title}
          </strong>
          <div className="mt-1 text-xs text-muted-foreground">
            {sourceId} · {source.currentVersion ?? '无当前版本'}
          </div>
        </div>
      </Link>
      <span className="col-span-1 max-lg:max-w-24 max-lg:text-muted-foreground">
        {source.topics.join('、') || '—'}
      </span>
      <span className="col-span-2 max-lg:text-muted-foreground lg:col-span-1">
        {age ? `${age.minMonths}–${age.maxMonths} 个月` : '适龄待核查'}
      </span>
      {withdrawn ? (
        <>
          <span>—</span>
          <span className="hidden lg:block">—</span>
        </>
      ) : (
        <>
          <Check label="索引" ok={readiness.indexed} yes="完整" no="未完成" />
          <Check
            label="短卡"
            ok={readiness.completeCard}
            yes="合格"
            no="不合格"
          />
        </>
      )}
      <div className="col-start-3 row-start-1 justify-self-end lg:col-auto lg:row-auto lg:justify-self-start">
        <SourceStatus source={source} />
      </div>
      <div className="col-start-3 justify-self-end lg:col-auto">
        <DetailLink id={sourceId} label="查看详情" />
      </div>
    </li>
  );
}
