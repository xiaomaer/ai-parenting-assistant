import { FeedbackAlert } from '@/components/feedback-alert';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { ReactNode } from 'react';

export function AdminNotice({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Alert>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

export function PageState({
  loading,
  error,
  reload,
}: {
  loading: boolean;
  error: string;
  reload: () => void;
}) {
  return (
    <>
      {loading ? <p role="status">正在加载…</p> : null}
      {error ? (
        <FeedbackAlert type="error" title="暂时无法加载">
          {error}
          <div className="mt-3">
            <Button variant="outline" onClick={reload}>
              重新加载
            </Button>
          </div>
        </FeedbackAlert>
      ) : null}
    </>
  );
}
