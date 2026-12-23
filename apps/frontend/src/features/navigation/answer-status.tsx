import { useEffect, useState } from 'react';
import { CircleAlert, LoaderCircle } from 'lucide-react';
import { activeRunStatuses, type RunView } from '@parenting/contracts';
import {
  markAnswerRead,
  trackedAnswer,
  watchAnswer,
} from '@/lib/answer-status';
import { contextRequest, ContextRequestError } from '@/lib/context-api';
import { formatSidebarDate } from './sidebar-date';

export function AnswerStatus({
  id,
  createdAt,
}: {
  id: string;
  createdAt: string;
}) {
  const [runId, setRunId] = useState(() => trackedAnswer(id));
  const [label, setLabel] = useState('');
  useEffect(() => {
    const update = () => setRunId(trackedAnswer(id));

    const unsubscribe = watchAnswer(id, update);
    update();
    return unsubscribe;
  }, [id]);

  useEffect(() => {
    setLabel('');
    if (!runId) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;

    const check = async () => {
      try {
        const run = await contextRequest<
          Pick<RunView, 'status' | 'reason' | 'conversationId'>
        >(`/runs/${encodeURIComponent(runId)}/status`, { signal });
        if (signal.aborted || run.conversationId !== id) return;
        if (!(activeRunStatuses as readonly string[]).includes(run.status)) {
          setLabel(
            run.status === 'completed'
              ? '回答完成'
              : run.reason === 'USER_CANCELLED'
                ? '已停止'
                : '回答未完成',
          );
          return;
        }
        setLabel('正在回答…');
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ContextRequestError && error.status === 404) {
          markAnswerRead(id, runId);
          return;
        }
      }
      timer = setTimeout(check, 2000);
    };

    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, runId]);

  if (!runId || !label)
    return (
      <time className="shrink-0" dateTime={createdAt}>
        {formatSidebarDate(createdAt)}
      </time>
    );
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-primary-emphasis">
      {label === '正在回答…' ? (
        <LoaderCircle aria-hidden className="size-3 motion-safe:animate-spin" />
      ) : label === '回答完成' ? (
        <span className="size-1.5 rounded-full bg-primary" />
      ) : label === '回答未完成' ? (
        <CircleAlert aria-hidden className="size-3 text-amber-600" />
      ) : null}
      {label}
    </span>
  );
}
