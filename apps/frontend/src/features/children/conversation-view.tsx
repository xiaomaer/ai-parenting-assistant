import {
  describeAge,
  todayInShanghai,
  type ConversationDetail,
} from '@parenting/contracts';
import { ChatPanel } from '@/features/answers/chat-panel';
import type { InitialQuestion } from './initial-question';

export function ConversationView({
  detail,
  initial,
  onInitialHandled,
}: {
  detail: ConversationDetail;
  initial: InitialQuestion | null;
  onInitialHandled: () => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="mx-auto w-full max-w-5xl shrink-0 px-4 sm:px-8">
        <div className="border-b py-4 sm:py-5">
          <h1
            tabIndex={-1}
            className="font-display text-lg font-medium outline-none"
          >
            和养育助手聊聊
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {detail.subjectName} ·{' '}
            {describeAge(
              detail.age,
              todayInShanghai(
                new Date(detail.backgroundStartedAt ?? detail.createdAt),
              ),
            )}
          </p>
        </div>
      </header>
      <ChatPanel
        detail={detail}
        initial={initial}
        onInitialHandled={onInitialHandled}
      />
    </div>
  );
}
