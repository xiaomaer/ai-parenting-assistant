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

export const panel = 'min-w-0 rounded-2xl border bg-card shadow-xs';
export const heading = 'text-base font-semibold sm:text-lg';

export function PageHeading({
  title,
  stackOnMobile = false,
  children,
}: {
  title: string;
  stackOnMobile?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={
        'mb-4 flex min-h-9 justify-between gap-2 sm:mb-6 ' +
        (stackOnMobile
          ? 'flex-col sm:flex-row sm:items-center'
          : 'items-center')
      }
    >
      <h1
        tabIndex={-1}
        className="font-display text-[22px] font-semibold sm:text-[26px]"
      >
        {title}
      </h1>
      {children}
    </div>
  );
}

const tones = {
  success: 'bg-success-background text-success',
  warning: 'bg-amber-50 text-amber-800',
  neutral: 'bg-muted text-muted-foreground',
  active: 'bg-secondary text-primary-emphasis',
  error: 'bg-destructive-background text-destructive',
};

export function Status({
  tone,
  children,
}: {
  tone: keyof typeof tones;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex w-fit shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap ${tones[tone]}`}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}
