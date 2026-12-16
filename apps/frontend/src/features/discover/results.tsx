import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router';
import type { DiscoverQuery, DiscoveryPage } from '@parenting/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { usePageData } from '@/features/children/use-page-data';
import { RequestState } from '@/features/navigation/page';

const pageSize = 12;

export function DiscoveryResults({
  category,
  childId,
  months,
  confirmedVersion,
  confirmedOn,
  onConfirm,
}: Omit<DiscoverQuery, 'limit' | 'offset'> & { onConfirm: () => void }) {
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
    <section aria-labelledby="discovery-results-heading" className="min-w-0">
      <h2 id="discovery-results-heading" className="mb-4 text-lg font-medium">
        适龄内容
      </h2>
      <RequestState {...result} retry={result.reload} />
      {page?.needsConfirmation ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            此档案的手动月龄需要重新确认。
          </p>
          <Button variant="outline" onClick={onConfirm}>
            确认使用档案月龄
          </Button>
        </div>
      ) : page?.ageMonths === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          选择有年龄的孩子，或填写本次月龄，即可筛选内容。
        </p>
      ) : page && page.items.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {offset
            ? '这一页已无内容，可返回上一页。'
            : '这个分类暂无适合当前月龄的内容，可浏览其他分类。'}
        </p>
      ) : null}
      {page?.items.map((item) => (
        <Card key={item.sourceId} className="mb-4">
          <CardHeader>
            <div>
              <Badge variant="secondary">
                {item.minMonths === item.maxMonths
                  ? `${item.minMonths} 月龄`
                  : `${item.minMonths}–${item.maxMonths} 月龄`}
              </Badge>
            </div>
            <CardTitle className="break-words">{item.title}</CardTitle>
            <p className="text-sm break-words text-muted-foreground">
              {item.organization}
            </p>
          </CardHeader>
          <CardContent>
            <p className="text-sm leading-7 break-words whitespace-pre-wrap">
              {item.text}
            </p>
          </CardContent>
          <CardFooter className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <a href={item.url} target="_blank" rel="noreferrer">
                查看原始依据 <ArrowUpRight aria-hidden="true" />
              </a>
            </Button>
            <Button asChild variant="secondary">
              <Link
                to={askPath}
                state={{
                  discoveryDraft: {
                    question: `读了《${item.title}》，我想结合孩子的情况了解怎么做。`,
                    months,
                  },
                }}
              >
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
