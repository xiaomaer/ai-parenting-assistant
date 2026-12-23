import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, usePageData } from '@/features/children/use-page-data';
import { contextRequest } from '@/lib/context-api';
import type { SourceDetail } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { adminBase } from './api';
import { PageHeading, PageState } from './ui';
import {
  area,
  line,
  months,
  State,
  usePoll,
  CreateLinks,
  purposeNames,
} from './library-ui';

export function KnowledgeDetailPage() {
  const { id } = useParams();
  const [q, set] = useSearchParams();
  const path = adminBase + '/sources/' + id;
  const state = usePageData<SourceDetail>(path + '?' + q);
  const m = useMutation();
  const s = state.data?.source;
  usePoll(s?.status === 'processing', state.reload);
  if (!s || !state.data) return <PageState {...state} />;
  const { items, offset } = state.data;
  const p = items.find((p) => p.ordinal === offset);

  function act(action: 'retry' | 'disable' | 'restore') {
    if (
      action === 'disable' &&
      !confirm('此操作会下架关联精选，恢复后须重新发布。确认继续？')
    )
      return;
    void m.perform(async () => {
      await contextRequest(path + '/actions', {
        method: 'POST',
        body: {
          action,
          revision: s!.revision,
        },
      });
      state.reload();
    });
  }

  return (
    <section>
      <PageHeading title={s.title} stackOnMobile>
        <div className={line + ' justify-end sm:shrink-0'}>
          {s.status === 'failed' && (
            <Button disabled={m.pending} onClick={() => act('retry')}>
              重试
            </Button>
          )}
          <Button
            variant="outline"
            disabled={m.pending}
            onClick={() => act(s.status === 'disabled' ? 'restore' : 'disable')}
          >
            {s.status === 'disabled' ? '恢复资料' : '停用资料'}
          </Button>

          {['ready', 'internal'].includes(s.status) && (
            <Button asChild>
              <Link to={path + '/edit?' + q}>编辑资料</Link>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link to={adminBase}>返回资料库</Link>
          </Button>
        </div>
      </PageHeading>
      {(m.error || state.error) && <p role="alert">{m.error || state.error}</p>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        <div className={area}>
          <div className={line}>
            <State row={s} />
            {s.count} 个片段
          </div>
          {s.indexMismatch && (
            <p role="alert">
              索引配置已变更，当前问答无法检索此资料。请核对授权并重新导入。
            </p>
          )}
          {s.error && <p role="alert">{s.error}</p>}
          {p && (
            <>
              <div className={line}>
                <Button
                  variant="outline"
                  disabled={!offset}
                  onClick={() => set({ offset: String(offset - 1) })}
                >
                  上一段
                </Button>
                第 {offset + 1} 段
                <Button
                  variant="outline"
                  disabled={offset + 1 >= s.count}
                  onClick={() => set({ offset: String(offset + 1) })}
                >
                  下一段
                </Button>
              </div>
              <h2 className="font-semibold">
                {[...p.path, p.locator.label, months(p.age)].join(' · ')}
              </h2>
              {items.map((row) => (
                <p
                  key={row.id}
                  className={
                    'whitespace-pre-wrap leading-8 ' +
                    (row.id === p.id
                      ? 'rounded-lg bg-secondary p-4'
                      : 'text-muted-foreground')
                  }
                >
                  {row.text}
                </p>
              ))}
              <p>
                {p.reason ||
                  [p.qa && '可问答', p.creative && '可创作']
                    .filter(Boolean)
                    .join(' · ')}
              </p>
              {s.status === 'ready' && (
                <div className={line}>
                  {p.qa && (
                    <Button asChild variant="outline">
                      <Link to={adminBase + '/test?sourceId=' + id}>
                        测试此资料
                      </Link>
                    </Button>
                  )}
                  <CreateLinks p={p} generation={s.generation} />
                </div>
              )}
            </>
          )}
        </div>
        <aside className={area}>
          <h2 className="font-semibold">来源与用途</h2>
          <p>
            {s.author} · {s.origin}
          </p>
          <p>
            {s.topic} · {purposeNames[s.purpose]}
          </p>
          <p>
            {months(s.age)} {s.ageBasis}
          </p>
        </aside>
      </div>
    </section>
  );
}
