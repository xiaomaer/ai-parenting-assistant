import { useEffect } from 'react';
import { Link } from 'react-router';
import type { RangeMonths, Passage, SourceSummary } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { adminBase } from './api';
import { Status } from './ui';

export const formatNames = {
  paste: '粘贴正文',
  pdf: 'PDF',
  docx: 'DOCX',
  html: 'HTML',
  url: '公开链接',
  md: 'Markdown',
  txt: 'TXT',
};
export const purposeNames = {
  both: '问答与精选创作',
  qa: '仅问答与检索',
  create: '仅精选创作',
  internal: '仅内部查阅',
};
export const states = {
  ready: '可用',
  internal: '仅内部',
  disabled: '已停用',
  failed: '处理失败',
  processing: '处理中',
};
const stages: Record<string, string> = {
  queued: '排队',
  fetch: '获取网页',
  parse: '解析',
  split: '切分',
  index: '建立索引',
};

export const months = (a: RangeMonths | null) =>
  a ? a.minMonths + '–' + a.maxMonths + ' 月' : '月龄待核对';

export const area =
  'grid content-start gap-4 rounded-2xl border bg-card p-4 sm:p-6 min-w-0';
export const line = 'flex flex-wrap items-center gap-2';

export function usePoll(active: boolean, reload: () => void) {
  useEffect(() => {
    if (active) {
      const timer = setInterval(reload, 2500);
      return () => clearInterval(timer);
    }
  }, [active, reload]);
}

export function State({
  row,
}: {
  row: Pick<
    SourceSummary,
    'status' | 'stage' | 'total' | 'completed' | 'indexMismatch'
  >;
}) {
  if (row.indexMismatch) return <Status tone="error">索引失效</Status>;
  return (
    <Status
      tone={
        row.status === 'ready'
          ? 'success'
          : row.status === 'failed'
            ? 'error'
            : row.status === 'processing'
              ? 'active'
              : 'neutral'
      }
    >
      {stages[row.stage] ?? states[row.status]}
      {row.status === 'processing' && row.total > 0
        ? ' ' + row.completed + '/' + row.total
        : ''}
    </Status>
  );
}

export function RangeInputs({ age }: { age?: RangeMonths | null }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <label>
        最小月龄
        <Input
          name="min"
          defaultValue={age?.minMonths}
          placeholder="0"
          type="number"
          min={0}
          max={72}
        />
      </label>
      <label>
        最大月龄
        <Input
          name="max"
          defaultValue={age?.maxMonths}
          placeholder="72"
          type="number"
          min={0}
          max={72}
        />
      </label>
    </div>
  );
}

export function readAge(data: FormData) {
  if (!data.get('min') && !data.get('max')) return null;
  if (
    !data.get('min') ||
    !data.get('max') ||
    Number(data.get('min')) > Number(data.get('max'))
  )
    throw Error('请完整填写有效月龄范围');
  return {
    minMonths: Number(data.get('min')),
    maxMonths: Number(data.get('max')),
  };
}

export function Pages({
  offset,
  total,
  onPage,
}: {
  offset: number;
  total: number;
  onPage: (n: number) => void;
}) {
  return total > 12 ? (
    <div className={line}>
      <Button
        variant="outline"
        disabled={!offset}
        onClick={() => onPage(offset - 12)}
      >
        上一页
      </Button>
      {offset + 1}–{Math.min(offset + 12, total)} / {total}
      <Button
        variant="outline"
        disabled={offset + 12 >= total}
        onClick={() => onPage(offset + 12)}
      >
        下一页
      </Button>
    </div>
  ) : null;
}

export function CreateLinks({
  p,
  generation = true,
}: {
  p: Passage;
  generation?: boolean;
}) {
  const to =
    adminBase + '/features/new?source=' + p.sourceId + '&chunk=' + p.id;
  return p.creative ? (
    <>
      <Button asChild variant="outline">
        <Link to={to}>摘录为精选</Link>
      </Button>
      {generation && (
        <Button asChild>
          <Link to={to + '&extract=1'}>AI 提炼</Link>
        </Button>
      )}
    </>
  ) : null;
}
