import { Link, useSearchParams } from 'react-router';
import { BookOpen, ChevronRight, Plus } from 'lucide-react';
import { formats, sourceStates, type SourcePage } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { usePageData } from '@/features/children/use-page-data';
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

export function KnowledgeLibraryPage() {
  const [params, set] = useSearchParams();
  const list = usePageData<SourcePage>(adminBase + '/sources?' + params);
  const offset = Number(params.get('offset') ?? 0);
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
        {(!list.data || list.error) && <PageState {...list} />}
        {list.data?.items.map((row) => (
          <Link
            key={row.id}
            to={adminBase + '/sources/' + row.id}
            className="grid grid-cols-[auto_1fr_auto] items-center gap-3 border-t p-4 hover:bg-muted/50 sm:px-6 lg:grid-cols-[auto_2fr_1fr_1fr_1fr_1fr_auto]"
          >
            <BookOpen aria-hidden className="text-primary" />
            <div>
              <h2 className="font-semibold">{row.title}</h2>
              <p className="text-sm text-muted-foreground">
                {formatNames[row.format]} · {row.author} · {row.origin}
              </p>
              {row.error && (
                <p className="text-sm text-destructive">{row.error}</p>
              )}
            </div>
            <span className="hidden lg:block">{row.topic || '未分类'}</span>
            <span className="hidden lg:block">{months(row.age)}</span>
            <span className="hidden lg:block">{row.count} 个片段</span>
            <State row={row} />
            <ChevronRight className="hidden lg:block" aria-hidden />
            <span className="col-span-full text-sm text-muted-foreground lg:hidden">
              {row.topic} · {months(row.age)} · {row.count} 个片段
            </span>
          </Link>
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
