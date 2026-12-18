import { Link, useSearchParams } from 'react-router';
import { BookOpen, Plus, Trash2 } from 'lucide-react';
import {
  formats,
  sourceStates,
  type SourcePage,
  type SourceSummary,
} from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { contextRequest } from '@/lib/context-api';
import { useMutation, usePageData } from '@/features/children/use-page-data';
import { adminBase } from './api';
import { PageHeading, PageState, panel } from './ui';
import {
  formatNames,
  states,
  months,
  State,
  Pages,
  usePoll,
} from './library-ui';

const columns = 'lg:grid-cols-[1.5rem_minmax(0,2fr)_1fr_1fr_1fr_1fr_3rem]';

export function KnowledgeLibraryPage() {
  const [params, set] = useSearchParams();
  const list = usePageData<SourcePage>(adminBase + '/sources?' + params);
  const offset = Number(params.get('offset') ?? 0);
  const deletion = useMutation();

  async function remove(row: SourceSummary) {
    if (
      !confirm(
        `确认删除《${row.title}》？资料将从资料库移除，停止检索并下架关联精选。底层记录会保留，无法通过启用操作恢复。`,
      )
    )
      return;
    const result = await deletion.perform(() =>
      contextRequest<SourceSummary>(
        adminBase + '/sources/' + row.id + '/actions',
        {
          method: 'POST',
          body: { action: 'delete', revision: row.revision },
        },
      ),
    );
    if (result && offset > 0 && list.data?.items.length === 1) {
      const next = new URLSearchParams(params);
      next.set('offset', String(Math.max(0, offset - 12)));
      set(next, { replace: true });
    } else list.reload();
  }

  usePoll(
    !!list.data?.items.some((s) => s.status === 'processing'),
    list.reload,
  );
  return (
    <section>
      <PageHeading title="资料库">
        <Button asChild>
          <Link to={adminBase + '/import'}>
            <Plus />
            导入资料
          </Link>
        </Button>
      </PageHeading>
      <div className={panel}>
        <form
          className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:p-6 [&_[data-slot=native-select-wrapper]]:w-full"
          onSubmit={(e) => {
            e.preventDefault();
            const next = new URLSearchParams();
            for (const [key, value] of new FormData(e.currentTarget))
              if (value) next.set(key, String(value));
            set(next);
          }}
        >
          <Input
            aria-label="搜索资料"
            className="col-span-2 lg:col-span-1"
            name="search"
            defaultValue={params.get('search') ?? ''}
            placeholder="搜索标题、署名或出处"
          />
          <NativeSelect
            name="format"
            aria-label="格式"
            defaultValue={params.get('format') ?? ''}
          >
            <option value="">全部格式</option>
            {formats.map((k) => (
              <option key={k} value={k}>
                {formatNames[k]}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            name="status"
            aria-label="状态"
            defaultValue={params.get('status') ?? ''}
          >
            <option value="">全部状态</option>
            {sourceStates.map((k) => (
              <option key={k} value={k}>
                {states[k]}
              </option>
            ))}
          </NativeSelect>
          <Input
            name="topic"
            aria-label="主题"
            defaultValue={params.get('topic') ?? ''}
            placeholder="主题"
          />
          <Button type="submit" variant="outline">
            筛选
          </Button>
        </form>
        {deletion.error && (
          <p role="alert" className="px-6 pb-3 text-destructive">
            {deletion.error}
          </p>
        )}
        {(!list.data || list.error) && <PageState {...list} />}
        <div
          className={`hidden items-center gap-3 border-t bg-muted/50 px-6 py-3 text-sm font-medium text-muted-foreground lg:grid ${columns}`}
        >
          <span className="col-start-2">资料名称与来源</span>
          <span>主题</span>
          <span>适用月龄</span>
          <span>片段数</span>
          <span>状态</span>
          <span>操作</span>
        </div>
        {list.data?.items.map((row) => (
          <div
            key={row.id}
            className={`relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-t p-4 hover:bg-muted/50 sm:px-6 ${columns}`}
          >
            <BookOpen aria-hidden className="text-primary" />
            <div className="wrap-anywhere">
              <h2 className="font-semibold">
                <Link
                  className="after:absolute after:inset-0 hover:underline"
                  to={adminBase + '/sources/' + row.id}
                >
                  {row.title}
                </Link>
              </h2>
              <p className="text-sm text-muted-foreground">
                {formatNames[row.format]} · {row.author} · {row.origin}
              </p>
              {row.error && (
                <p className="text-sm text-destructive">{row.error}</p>
              )}
            </div>
            <span className="hidden wrap-anywhere lg:block">
              {row.topic || '未分类'}
            </span>
            <span className="hidden lg:block">{months(row.age)}</span>
            <span className="hidden lg:block">{row.count} 个片段</span>
            <State row={row} />
            <Button
              variant="ghost"
              size="icon"
              className="relative col-start-3 row-start-2 text-destructive lg:col-start-7 lg:row-start-1"
              aria-label={'删除' + row.title}
              title="删除资料"
              disabled={deletion.pending}
              onClick={() => void remove(row)}
            >
              <Trash2 />
            </Button>
            <span className="col-span-2 row-start-2 wrap-anywhere text-sm text-muted-foreground lg:hidden">
              主题 {row.topic || '未分类'} · 适用月龄 {months(row.age)} · 片段数{' '}
              {row.count}
            </span>
          </div>
        ))}
        {list.data && !list.data.total && (
          <p className="border-t px-6 py-14 text-center text-muted-foreground">
            <img
              src={new URL('./reading-birds.svg', import.meta.url).href}
              alt=""
              className="mx-auto mb-5 w-40"
            />
            暂无符合条件的资料。可导入文件、公开链接或粘贴正文。
          </p>
        )}
      </div>
      <Pages
        total={list.data?.total ?? 0}
        offset={offset}
        onPage={(n) => {
          params.set('offset', String(n));
          set(params);
        }}
      />
    </section>
  );
}
