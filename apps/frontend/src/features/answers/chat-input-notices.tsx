import { getChatInputNotices } from '@parenting/contracts';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export function ChatInputNotices({
  text,
  safetyOnly = false,
  notice,
}: {
  text: string;
  safetyOnly?: boolean;
  notice?: string | null;
}) {
  return getChatInputNotices(text, notice)
    .filter((notice) => !safetyOnly || notice.kind === 'safety')
    .map((notice) => (
      <Alert key={notice.kind} role="status" className="mb-3">
        <AlertTitle>{notice.title}</AlertTitle>
        <AlertDescription>{notice.text}</AlertDescription>
      </Alert>
    ));
}
