import { CircleAlert, Sparkles } from 'lucide-react';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace';
import './chat-activity.css';

function ThinkingDot() {
  return <span className="chat-thinking-dot" aria-hidden="true" />;
}

export function ChatActivity({
  label,
  failed = false,
}: {
  label: string;
  failed?: boolean;
}) {
  return (
    <Trace role="status">
      <TraceLine status={failed ? 'error' : 'running'}>
        <TraceIcon className={failed ? undefined : 'size-9'}>
          {failed ? <CircleAlert /> : <ThinkingDot />}
        </TraceIcon>
        <TraceTitle className="shimmer-none whitespace-normal">
          {label}
        </TraceTitle>
      </TraceLine>
    </Trace>
  );
}

export function ChatReasoning({
  text,
  active,
}: {
  text: string;
  active: boolean;
}) {
  return (
    <Trace role="group" aria-label="思考摘要">
      <TraceCollapsible
        key={active ? 'thinking' : 'finished'}
        defaultOpen={active}
      >
        <TraceCollapsibleTrigger>
          <TraceLine {...(active ? { status: 'running' as const } : {})}>
            <TraceIcon className={active ? 'size-9' : undefined}>
              {active ? <ThinkingDot /> : <Sparkles />}
            </TraceIcon>
            <TraceTitle className="shimmer-none">
              {active ? '正在思考' : '思考摘要'}
            </TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="max-h-64 overflow-y-auto">
          <p className="whitespace-pre-wrap">{text}</p>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
