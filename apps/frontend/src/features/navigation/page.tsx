import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';

export function PageHeader({
  title,
  description,
  action,
  back,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  back?: { to: string; label: string };
}) {
  return (
    <header className="mb-9 flex flex-col gap-5">
      {back ? (
        <Link
          to={back.to}
          className="w-fit text-sm text-muted-foreground hover:text-foreground"
        >
          ← {back.label}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1
            tabIndex={-1}
            className="font-display text-2xl font-semibold tracking-tight"
          >
            {title}
          </h1>
          {description ? (
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {action}
      </div>
    </header>
  );
}

export function RequestState({
  loading,
  error,
  status,
  retry,
}: {
  loading: boolean;
  error: string;
  status?: number | undefined;
  retry: () => void;
}) {
  if (loading)
    return (
      <p role="status" className="py-10 text-sm text-muted-foreground">
        正在加载…
      </p>
    );
  if (!error) return null;
  return (
    <div className="flex flex-col items-start gap-4 py-6" role="alert">
      <h2 className="font-medium">
        {status === 404 ? '未找到这份资料' : '暂时无法加载'}
      </h2>
      <p className="text-sm text-muted-foreground">
        {status === 404 ? '资料不存在或当前账号无法访问，请返回列表。' : error}
      </p>
      {status !== 404 ? (
        <Button variant="outline" onClick={retry}>
          重新加载
        </Button>
      ) : null}
    </div>
  );
}

export function MutationError({ message }: { message: string }) {
  return message ? (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  ) : null;
}

export function NotFoundPage() {
  return (
    <main className="mx-auto flex min-h-svh max-w-lg flex-col justify-center gap-5 px-6">
      <p className="text-sm text-muted-foreground">404</p>
      <h1 className="text-2xl font-semibold">页面不存在</h1>
      <p className="text-muted-foreground">
        请检查地址，或从新问题页面重新开始。
      </p>
      <div>
        <Button asChild>
          <Link to="/ask">返回新问题</Link>
        </Button>
      </div>
    </main>
  );
}
