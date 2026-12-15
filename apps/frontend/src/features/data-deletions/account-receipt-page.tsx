import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { AccountDeletionReceipt } from '@parenting/contracts';
import { Brand } from '@/components/brand';
import { Button } from '@/components/ui/button';
import { contextRequest } from '@/lib/context-api';
import { DeletionTime } from './deletion-result';
import { readAccountDeletionToken } from './account-receipt-storage';

export function AccountReceiptPage() {
  const [token] = useState(readAccountDeletionToken);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<
    AccountDeletionReceipt | 'unconfirmed' | null
  >(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    document.title = '账号注销结果 · AI 养育助手';
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void contextRequest<AccountDeletionReceipt>('/account-deletion/receipt', {
      method: 'POST',
      body: { receiptToken: token },
      signal: controller.signal,
    }).then(
      (value) => {
        if (!controller.signal.aborted) setResult(value);
      },
      () => {
        if (!controller.signal.aborted) setResult('unconfirmed');
      },
    );
    return () => controller.abort();
  }, [attempt, token]);

  const receipt = result && result !== 'unconfirmed' ? result : null;
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-6 px-6 py-12">
      <Brand />
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold">
        账号注销结果
      </h1>
      <div role="status" className="grid gap-3 text-sm">
        {receipt ? (
          <>
            <p className="font-medium">账号已注销，在线主库清理已完成。</p>
            <p>
              完成时间 · <DeletionTime value={receipt.completedAt} />
            </p>
            <p className="text-muted-foreground">旧备份按保留规则到期。</p>
          </>
        ) : !token ? (
          <p>此标签页没有回执凭证。请在发起注销的标签页核对。</p>
        ) : result === 'unconfirmed' ? (
          <p>暂时无法核实。可以重试查询，或返回新问题。</p>
        ) : (
          <p>正在核对注销结果…</p>
        )}
      </div>
      <div className="flex flex-wrap gap-3">
        {result === 'unconfirmed' ? (
          <Button
            onClick={() => {
              setResult(null);
              setAttempt(attempt + 1);
            }}
          >
            重新核对注销结果
          </Button>
        ) : null}
        <Button asChild variant="outline">
          <Link to={receipt || !token ? '/login' : '/ask'}>
            {receipt || !token ? '返回登录' : '返回新问题'}
          </Link>
        </Button>
      </div>
    </main>
  );
}
