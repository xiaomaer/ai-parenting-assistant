import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { KnowledgeSourceDetail } from '@parenting/contracts';
import { ExternalLink, Quote } from 'lucide-react';
import birds from './reading-birds.svg';
import { panel } from './ui';

export function DetailContent({ value }: { value: KnowledgeSourceDetail }) {
  const { source, manifest, versions, dependents } = value;
  const url = String(manifest?.url ?? '');
  const age = source.age;
  const body = String(manifest?.chineseText ?? manifest?.originalText ?? '');
  return (
    <Tabs key={source.sourceId} defaultValue="content" className={panel}>
      <div className="border-b px-1 pt-2 sm:px-6 sm:pt-6">
        <TabsList
          variant="line"
          aria-label="资料详情"
          className="w-full justify-between gap-0 sm:w-fit sm:gap-5"
        >
          <TabsTrigger value="content">
            <span>
              <span className="hidden min-[380px]:inline">资料</span>内容
            </span>
          </TabsTrigger>
          <TabsTrigger value="versions">
            <span>
              版本<span className="hidden min-[380px]:inline">记录</span>
            </span>
          </TabsTrigger>
          <TabsTrigger value="impact">
            <span>
              依赖
              <span className="hidden min-[380px]:inline">
                与<span className="hidden sm:inline">撤下</span>影响
              </span>
            </span>
          </TabsTrigger>
          <TabsTrigger value="manifest">完整清单</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="content" className="p-4 pt-3 sm:p-8 sm:pt-5">
        {manifest ? (
          <>
            <h2 className="font-semibold">获准正文</h2>
            <div className="relative mt-3 mb-6 flex min-h-[146px] flex-col justify-center overflow-hidden rounded-xl bg-secondary/60 p-4 has-[img]:pr-[27%] sm:p-6">
              {body.length <= 120 && (
                <img
                  src={birds}
                  alt=""
                  className="absolute right-0 bottom-0 w-[26%] max-w-52"
                />
              )}
              <Quote
                aria-hidden
                className="mb-2 rotate-180 fill-current text-primary/45"
              />
              <p className="text-[15px] leading-[1.9] font-medium whitespace-pre-wrap sm:text-[17px]">
                {body}
              </p>
            </div>
            <h2 className="font-semibold">使用限制</h2>
            <p className="mt-2 text-sm leading-7 whitespace-pre-wrap text-foreground/80 sm:text-[15px]">
              {String(manifest.limitations ?? '—')}
            </p>
            <h2 className="mt-6 border-t pt-6 font-semibold">来源信息</h2>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-3 text-[13px] sm:gap-x-12 sm:text-sm [&_dt]:text-muted-foreground">
              <dt>来源机构</dt>
              <dd>{source.organization || '—'}</dd>
              <dt>参考资料</dt>
              <dd>
                {url.startsWith('https://') ? (
                  <a
                    className="font-medium text-primary-emphasis hover:underline"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {String(manifest.locator || url)}{' '}
                    <ExternalLink aria-hidden className="inline size-3.5" />
                  </a>
                ) : (
                  url || '—'
                )}
              </dd>
              <dt>适用月龄</dt>
              <dd>
                {age ? `${age.minMonths}–${age.maxMonths} 个月` : '待核查'}
              </dd>
              <dt>主题</dt>
              <dd>{source.topics.join('、') || '—'}</dd>
            </dl>
          </>
        ) : (
          <p>正文已清除或无法核验，不能预览或导出。</p>
        )}
      </TabsContent>
      <TabsContent value="versions" className="px-5 pb-5 sm:px-8">
        <h2 className="sr-only">版本记录</h2>
        <ul className="divide-y">
          {versions.map((version) => (
            <li className="space-y-2 py-4 text-sm" key={version.version}>
              <div className="flex flex-wrap justify-between gap-2">
                <strong>
                  {version.version}
                  {source.currentVersion === version.version
                    ? '（当前版本）'
                    : ''}
                </strong>
                {version.purged
                  ? '正文已清除'
                  : new Date(version.importedAt).toLocaleString('zh-CN', {
                      timeZone: 'Asia/Shanghai',
                    })}
              </div>
              <p className="font-mono text-xs text-muted-foreground">
                {version.hash}
              </p>
            </li>
          ))}
        </ul>
      </TabsContent>
      <TabsContent value="impact" className="p-5 sm:p-8">
        <h2 className="font-semibold">依赖与撤下影响</h2>
        <p className="mt-3 text-sm">
          依赖本资料的来源（含传递依赖）为 {dependents.join('、') || '无'}。
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          撤下会使本来源及不再满足依赖的资料不可用，相关历史引用会失效。
        </p>
      </TabsContent>
      <TabsContent value="manifest" className="p-5 sm:p-8">
        <h2 className="font-semibold">用途、复核与完整清单</h2>
        <pre className="mt-3 text-xs whitespace-pre-wrap">
          {manifest ? JSON.stringify(manifest, null, 2) : '清单不可用。'}
        </pre>
      </TabsContent>
    </Tabs>
  );
}
