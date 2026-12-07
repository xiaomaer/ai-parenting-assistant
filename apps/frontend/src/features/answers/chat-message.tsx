import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, Pencil, Send } from 'lucide-react';
import { Streamdown } from 'streamdown';
import { cjk } from '@streamdown/cjk';
import { runReasonMessages, type RunView } from '@parenting/contracts';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import {
  Message,
  MessageContent,
  MessageFooter,
} from '@/components/ui/message';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  messageReasoning,
  messageText,
  type ChatMessage,
} from '@/lib/chat-transport';
import type { AnswerState } from '@/lib/answer-stream';
import { ChatActivity, ChatReasoning } from './chat-activity';

const markdownPlugins = { cjk };

function CopyAction({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('已复制');
    } catch {
      setStatus('复制失败，请重试');
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus(''), 2000);
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            onClick={() => {
              void copy();
            }}
          >
            {status === '已复制' ? <Check /> : <Copy />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{status || label}</TooltipContent>
      </Tooltip>
      <span role="status" className="sr-only">
        {status}
      </span>
    </>
  );
}

export function ChatMessageRow({
  message,
  current,
  busy,
  mode,
  edit,
  editor,
  send,
}: {
  message: ChatMessage;
  current?: AnswerState | null;
  busy: boolean;
  mode?: string | undefined;
  edit?: (id: string, text: string) => void;
  editor?: ReactNode;
  send?: () => void;
}) {
  const user = message.role === 'user';
  const run: RunView | AnswerState | undefined =
    current && message.id === current.runId ? current : message.metadata?.run;
  const status = run?.status;
  const active =
    !user &&
    (!status || ['running', 'streaming', 'validating'].includes(status));
  const failed = !!status && !active && status !== 'completed' && !user;
  const text = failed ? '' : messageText(message);
  const reasoning = failed ? '' : messageReasoning(message);
  const thinking = active && !text && status !== 'validating';
  return (
    <Message align={user ? 'end' : 'start'}>
      <MessageContent>
        {!user && (run?.mode ?? mode) === 'fixture' ? (
          <div>
            <Badge variant="secondary">本地测试</Badge>
          </div>
        ) : null}
        {!user && reasoning.trim() ? (
          <ChatReasoning text={reasoning} active={thinking} />
        ) : null}
        {editor ??
          (text ? (
            <Bubble variant={user ? 'tinted' : 'ghost'}>
              <BubbleContent>
                {user ? (
                  <p className="whitespace-pre-wrap">{text}</p>
                ) : (
                  <Streamdown
                    plugins={markdownPlugins}
                    skipHtml
                    disallowedElements={['img', 'a']}
                    unwrapDisallowed
                    mode={active ? 'streaming' : 'static'}
                    isAnimating={active}
                    controls={false}
                  >
                    {text}
                  </Streamdown>
                )}
              </BubbleContent>
            </Bubble>
          ) : null)}
        {active && !reasoning.trim() && !text ? (
          <ChatActivity
            label={status === 'validating' ? '正在检查回答' : '正在思考'}
          />
        ) : null}
        {failed ? (
          <ChatActivity
            failed
            label={
              run?.reason
                ? runReasonMessages[run.reason]
                : '回答未完成，请重新发送。'
            }
          />
        ) : null}
        {!editor && text && (user || !active) ? (
          <MessageFooter>
            {user && send ? <span className="mr-2">未发送</span> : null}
            <CopyAction text={text} label={user ? '复制消息' : '复制回答'} />
            {user && send ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="发送给 AI"
                    disabled={busy}
                    onClick={send}
                  >
                    <Send aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>发送给 AI</TooltipContent>
              </Tooltip>
            ) : null}
            {user && edit && message.metadata?.run ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="编辑消息"
                    disabled={busy}
                    onClick={() => edit(message.metadata!.run!.id, text)}
                  >
                    <Pencil />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>编辑并重新生成</TooltipContent>
              </Tooltip>
            ) : null}
          </MessageFooter>
        ) : null}
      </MessageContent>
    </Message>
  );
}
