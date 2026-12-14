import { useState } from 'react';
import type { RunActivity } from '@parenting/contracts';
import {
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleMinus,
  LoaderCircle,
  SearchX,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace';

const labels = {
  running: '进行中',
  succeeded: '已完成',
  empty: '无匹配结果',
  needs_input: '需要补充信息',
  failed: '未完成',
  cancelled: '已停止',
  interrupted: '已中断',
};

const icons = {
  running: LoaderCircle,
  succeeded: CircleCheck,
  empty: SearchX,
  needs_input: CircleHelp,
  failed: CircleAlert,
  cancelled: CircleMinus,
  interrupted: CircleMinus,
};

function ActivityStep({
  item,
  active,
}: {
  item: RunActivity;
  active: boolean;
}) {
  const status =
    !active && item.status === 'running' ? 'interrupted' : item.status;
  const Icon = icons[status];
  return (
    <div role="listitem" className="flex min-w-0 flex-col gap-1">
      <TraceLine
        {...(status === 'running'
          ? { status: 'running' as const }
          : status === 'failed'
            ? { status: 'error' as const }
            : {})}
        className="items-start"
      >
        <TraceIcon
          className={cn(
            'mt-0.5',
            (status === 'running' || status === 'succeeded') && 'text-primary',
          )}
        >
          <Icon
            className={status === 'running' ? 'motion-safe:animate-spin' : ''}
          />
        </TraceIcon>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <TraceTitle className="whitespace-normal wrap-break-word">
            {item.title}
          </TraceTitle>
          <TraceDescription>{labels[status]}</TraceDescription>
        </span>
      </TraceLine>
      {item.summary ? (
        <p className="ml-6 text-sm wrap-break-word text-muted-foreground">
          {item.summary}
        </p>
      ) : null}
    </div>
  );
}

export function RunActivityTrace({
  items,
  active,
  hasText,
}: {
  items: readonly RunActivity[];
  active: boolean;
  hasText: boolean;
}) {
  const [manual, setManual] = useState<boolean | null>(null);
  if (!items.length) return null;
  const open = manual ?? (active && !hasText);
  const running = active
    ? [...items].reverse().find((item) => item.status === 'running')
    : undefined;
  const waiting = active && !hasText;
  const inProgress = !!running || waiting;
  const failed = items.some((item) => item.status === 'failed');
  const complete = items.every((item) => item.status === 'succeeded');
  const Icon = inProgress
    ? LoaderCircle
    : failed
      ? CircleAlert
      : complete
        ? CircleCheck
        : CircleMinus;
  return (
    <Trace className="mb-3" role="group" aria-label="真实处理过程">
      <TraceCollapsible open={open} onOpenChange={setManual}>
        <TraceCollapsibleTrigger>
          <TraceLine
            {...(inProgress
              ? { status: 'running' as const }
              : failed
                ? { status: 'error' as const }
                : {})}
            className={failed && !inProgress ? undefined : 'text-primary'}
          >
            <TraceIcon
              className={inProgress ? 'motion-safe:animate-spin' : undefined}
            >
              <Icon />
            </TraceIcon>
            <TraceTitle
              aria-live="polite"
              className="whitespace-normal wrap-break-word"
            >
              {running?.title ??
                (waiting ? '继续处理' : `处理过程 · ${items.length} 项`)}
            </TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent
          forceMount
          hidden={!open}
          className="border-primary/20"
        >
          <Trace role="list">
            {items.map((item) => (
              <ActivityStep key={item.stepId} item={item} active={active} />
            ))}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
