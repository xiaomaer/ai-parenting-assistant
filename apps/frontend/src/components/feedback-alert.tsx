import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export function FeedbackAlert({
  type,
  title,
  children,
}: {
  type: 'success' | 'error';
  title: string;
  children: ReactNode;
}) {
  const Icon = type === 'success' ? CircleCheck : CircleAlert;
  return (
    <Alert
      variant={type === 'success' ? 'success' : 'destructive'}
      role={type === 'success' ? 'status' : 'alert'}
    >
      <Icon aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
