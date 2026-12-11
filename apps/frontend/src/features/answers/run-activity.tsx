import { useState } from 'react';
import type { RunActivity } from '@parenting/contracts';
import { ChevronDown, Check, CircleAlert, CircleDashed } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';

const labels = {
  running: '进行中',
  succeeded: '已完成',
  empty: '无匹配结果',
  needs_input: '需要补充信息',
  failed: '未完成',
  cancelled: '已停止',
  interrupted: '已中断',
};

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
  const running = [...items]
    .reverse()
    .find((item) => item.status === 'running');
  return (
    <Collapsible
      open={manual ?? (active && !hasText)}
      onOpenChange={setManual}
      className="mb-3 min-w-0"
    >
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="max-w-full whitespace-normal text-left"
        >
          <ChevronDown aria-hidden="true" />
          {active && running ? running.title : `处理过程 · ${items.length} 项`}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="mt-2 grid gap-3 border-l pl-4" aria-label="真实处理过程">
          {items.map((item) => {
            const status =
              !active && item.status === 'running'
                ? 'interrupted'
                : item.status;
            return (
              <li
                key={item.stepId}
                className="grid grid-cols-[auto_1fr] gap-2 text-sm"
              >
                {status === 'succeeded' ? (
                  <Check className="mt-1 size-4" aria-hidden="true" />
                ) : status === 'running' ? (
                  <CircleDashed
                    className="mt-1 size-4 motion-safe:animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <CircleAlert className="mt-1 size-4" aria-hidden="true" />
                )}
                <div className="min-w-0 break-words">
                  <p>
                    {item.title} · {labels[status]}
                  </p>
                  {item.summary ? (
                    <p className="text-muted-foreground">{item.summary}</p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}
