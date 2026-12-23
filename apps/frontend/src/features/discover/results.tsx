import { useState, type ReactNode } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  CalendarDays,
  MessageCircle,
} from 'lucide-react';
import { Link } from 'react-router';
import type { DiscoverQuery, DiscoveryPage } from '@parenting/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { usePageData } from '@/features/children/use-page-data';
import { RequestState } from '@/features/navigation/page';
import guideIllustration from './guide-illustration.webp';

const pageSize = 12;

export function DiscoveryResults({
  category,
  childId,
  months,
  confirmedVersion,
  confirmedOn,
  followAction,
  onFocusMonths,
  onConfirm,
}: Omit<DiscoverQuery, 'limit' | 'offset'> & {
  followAction: ReactNode;
  onFocusMonths: () => void;
  onConfirm: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const params = new URLSearchParams({
    category,
    offset: String(offset),
    limit: String(pageSize),
  });
  if (childId) params.set('childId', childId);
  if (months !== undefined) params.set('months', String(months));
  if (confirmedVersion !== undefined)
    params.set('confirmedVersion', String(confirmedVersion));
  if (confirmedOn) params.set('confirmedOn', confirmedOn);
  const result = usePageData<DiscoveryPage>(`/discover?${params}`);
  const page = result.error ? null : result.data;
  const askPath = childId
    ? `/ask?child=${encodeURIComponent(childId)}`
    : '/ask';

  return (
    <section
      aria-labelledby="discovery-results-heading"
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id="discovery-results-heading" className="text-lg font-semibold">
            适龄内容
          </h2>
          {page?.ageMonths != null && !page.needsConfirmation ? (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-primary"
              />
              按 {page.ageMonths} 月龄筛选
            </span>
          ) : null}
        </div>
        {followAction}
      </div>
      <RequestState {...result} retry={result.reload} />
      {page?.needsConfirmation ? (
        <Card className="gap-0">
          <CardContent className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">
              此档案的手动月龄需要重新确认。
            </p>
            <Button variant="outline" onClick={onConfirm}>
              确认使用档案月龄
            </Button>
          </CardContent>
        </Card>
      ) : page?.ageMonths === null ? (
        <Card className="gap-0 bg-linear-to-br from-card via-card to-secondary/80 py-4 sm:py-6">
          <CardContent className="flex flex-col items-start justify-between gap-3 px-5 sm:min-h-64 sm:flex-row sm:items-center sm:px-12 lg:min-h-72 xl:px-16">
            <div>
              <h3 className="font-display text-xl font-semibold sm:text-2xl">
                先选一个月龄
              </h3>
              <p
                role="status"
                className="mt-3 max-w-64 text-sm leading-6 text-muted-foreground"
              >
                选择孩子档案，或填写临时月龄，就能看到适合这个阶段的资料。
              </p>
              <Button
                variant="link"
                className="mt-2 px-0! text-primary-emphasis sm:mt-3 pointer-coarse:min-h-11"
                onClick={onFocusMonths}
              >
                填写临时月龄
                <ArrowUp aria-hidden="true" data-icon="inline-end" />
              </Button>
            </div>
            <img
              alt=""
              width="680"
              height="516"
              src={guideIllustration}
              className="h-auto w-full max-w-52 self-center sm:max-w-64 lg:mr-6 lg:max-w-[21.25rem]"
            />
          </CardContent>
        </Card>
      ) : page && page.items.length === 0 ? (
        <Card className="gap-0">
          <CardContent>
            <p role="status" className="text-sm text-muted-foreground">
              {offset
                ? '这一页已无内容，可返回上一页。'
                : '这个分类暂无适合当前月龄的内容，可浏览其他分类。'}
            </p>
          </CardContent>
        </Card>
      ) : null}
      {page?.items.map((item) => (
        <Card
          key={item.sourceId}
          className="relative gap-4 before:absolute before:top-6 before:left-0 before:h-12 before:w-0.75 before:rounded-r-full before:bg-primary/60"
        >
          <CardHeader className="gap-1.5 px-5 sm:px-7">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <CardTitle>
                <h3 className="font-display text-xl leading-snug font-semibold break-words sm:text-2xl">
                  {item.title}
                </h3>
              </CardTitle>
              <Badge
                variant="secondary"
                className="shrink-0 text-primary-emphasis"
              >
                <CalendarDays aria-hidden="true" />
                {item.minMonths === item.maxMonths
                  ? `${item.minMonths} 月龄`
                  : `${item.minMonths}–${item.maxMonths} 月龄`}
              </Badge>
            </div>
            <CardDescription className="text-xs break-words">
              {item.organization}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-5 sm:px-7">
            <p className="max-w-[52rem] text-sm leading-relaxed break-words whitespace-pre-wrap">
              {item.text}
            </p>
          </CardContent>
          <div className="px-5 sm:px-7">
            <Separator />
          </div>
          <CardFooter className="flex flex-wrap gap-2 px-5 sm:px-7">
            {item.url && (
              <Button asChild variant="outline">
                <a href={item.url} target="_blank" rel="noreferrer">
                  查看原始依据{' '}
                  <ArrowUpRight aria-hidden="true" data-icon="inline-end" />
                </a>
              </Button>
            )}
            <Button asChild variant="secondary">
              <Link
                to={askPath}
                state={{
                  discoveryDraft: {
                    sourceId: item.sourceId,
                    title: item.title,
                    version: item.version,
                    question: `读了《${item.title}》，我想结合孩子的情况了解怎么做。`,
                    months,
                  },
                }}
              >
                <MessageCircle aria-hidden="true" data-icon="inline-start" />
                从这篇内容提问
              </Link>
            </Button>
          </CardFooter>
        </Card>
      ))}
      {offset || page?.hasMore ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!offset || result.loading}
            onClick={() => setOffset(offset - pageSize)}
          >
            上一页
          </Button>
          <Button
            variant="outline"
            disabled={!page?.hasMore || result.loading}
            onClick={() => setOffset(offset + pageSize)}
          >
            下一页
          </Button>
        </div>
      ) : null}
    </section>
  );
}
