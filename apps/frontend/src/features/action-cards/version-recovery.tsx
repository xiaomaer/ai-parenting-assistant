import { useState } from 'react';
import type { ActionCard } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import { contextRequest } from '@/lib/context-api';

export function useActionVersion(initial: number) {
  const [version, setVersion] = useState(initial);
  const [latest, setLatest] = useState<ActionCard | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function inspect(id: string) {
    setPending(true);
    setError('');
    try {
      setLatest(await contextRequest<ActionCard>(`/actions/${id}`));
    } catch (error) {
      setError(error instanceof Error ? error.message : '暂时无法读取最新版本');
    } finally {
      setPending(false);
    }
  }

  return {
    version,
    latest,
    error,
    pending,
    inspect,
    accept: () => {
      if (latest) {
        setVersion(latest.version);
        setLatest(null);
      }
    },
  };
}

export function VersionRecovery({
  id,
  state,
}: {
  id: string;
  state: ReturnType<typeof useActionVersion>;
}) {
  return (
    <div className="flex flex-col items-start gap-3 text-sm">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={state.pending}
        onClick={() => {
          void state.inspect(id);
        }}
      >
        查看最新保存内容
      </Button>
      {state.error ? <p role="alert">{state.error}</p> : null}
      {state.latest ? (
        <>
          <p>最新保存：{state.latest.title}。下面保留了你的编辑草稿。</p>
          <details>
            <summary>查看最新步骤和反馈</summary>
            <p className="whitespace-pre-wrap break-words">
              {state.latest.steps}
            </p>
            <p>反馈原因：{state.latest.feedback.reason || '未填写'}</p>
          </details>
          <Button type="button" variant="outline" onClick={state.accept}>
            以最新版本继续，保留我的草稿
          </Button>
        </>
      ) : null}
    </div>
  );
}
