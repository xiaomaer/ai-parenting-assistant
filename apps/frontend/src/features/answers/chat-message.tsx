import { SaveActionButton } from '@/features/action-cards/save-dialog';
import { MemoryEditor } from '@/features/memories/memory-editor';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, Pencil, Send } from 'lucide-react';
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
import { ChatInputNotices } from './chat-input-notices';
import { KnowledgeReferences } from './knowledge-references';
import { knowledgeExcerpts } from '@/lib/knowledge-excerpts';
import { visibleReferences } from '@/lib/knowledge-references';

import { knowledgeNotice } from '@/lib/knowledge-notice';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';

import { CitedAnswer } from './cited-answer';
import { RunActivityTrace } from './run-activity';
import {
  copyKnowledgeAnswer,
  knowledgeAnswerLabel,
} from '@/lib/answer-citations';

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
  checking = false,
  retry,
  memorySource,
}: {
  message: ChatMessage;
  current?: AnswerState | null;
  busy: boolean;
  mode?: string | undefined;
  edit?: (id: string, text: string) => void;
  editor?: ReactNode;
  send?: () => void;
  checking?: boolean;
  retry?: () => void;
  memorySource?: { conversationId: string; childName: string } | undefined;
}) {
  const user = message.role === 'user';
  const run: RunView | AnswerState | undefined =
    current && message.id === current.runId ? current : message.metadata?.run;
  const status = run?.status;
  const active =
    !user &&
    (!status || ['running', 'streaming', 'validating'].includes(status));
  const failed = !!status && !active && status !== 'completed' && !user;
  const notice = user
    ? null
    : knowledgeNotice(message.metadata?.run?.knowledge);
  const reviewing = !user && !active && checking;
  const extractive =
    !user &&
    (message.metadata?.run?.result?.answerType === 'knowledge-excerpts' ||
      (current?.runId === message.id &&
        current.final?.answerType === 'knowledge-excerpts'));
  const excerpts =
    !user && !active && !failed
      ? knowledgeExcerpts(message.metadata?.run, reviewing)
      : null;
  const excerptPending = !user && !active && extractive && !excerpts;
  const blocked = reviewing || notice?.blocked || excerptPending;
  const live = current?.runId === message.id ? current : null;
  const text =
    failed || blocked || extractive
      ? ''
      : live
        ? live.text || live.blocks.map((block) => block.text).join('\n\n')
        : messageText(message);
  const reasoning =
    failed || blocked || extractive
      ? ''
      : (live?.reasoning ?? messageReasoning(message));
  const result =
    current?.runId === message.id
      ? current.final
      : message.metadata?.run?.result;
  const enhanced =
    !user && result?.answerType === 'knowledge-chat' ? result : null;
  const references = visibleReferences(message.metadata?.run, reviewing);
  const citations =
    current?.runId === message.id ? current.citations : enhanced?.citations;
  const activity = run?.activity ?? [];
  const thinking = active && !text && status !== 'validating';
  const awaitingWeatherAnswer =
    active &&
    !!text &&
    current?.runId === message.id &&
    current.phase === 'answering_after_weather';
  return (
    <Message align={user ? 'end' : 'start'}>
      <MessageContent>
        {message.metadata?.run?.background?.readOnly ? (
          <p className="mb-2 text-xs text-muted-foreground">
            较早背景 · 只供回看，不参与当前生成
          </p>
        ) : null}
        {!user ? (
          <RunActivityTrace items={activity} active={active} hasText={!!text} />
        ) : null}
        {!user && (run?.mode ?? mode) === 'fixture' ? (
          <div>
            <Badge variant="secondary">本地测试</Badge>
          </div>
        ) : null}
        {!user && !active && (reviewing || notice || excerptPending) ? (
          <Alert role="status">
            <AlertTitle>
              {reviewing
                ? '历史回答待核验'
                : (notice?.title ?? '资料暂不可核验')}
            </AlertTitle>
            <AlertDescription>
              <p>
                {reviewing
                  ? '核验完成前暂时隐藏回答；检查失败时可点击下方重新检查历史。'
                  : (notice?.description ??
                    '核验完成前暂不展示资料，请重新检查历史。')}
              </p>
              {!reviewing && (notice?.blocked || excerptPending) && retry ? (
                <Button variant="outline" size="sm" onClick={retry}>
                  重新检查历史
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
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
                  <CitedAnswer
                    text={text}
                    citations={citations}
                    references={enhanced ? references : []}
                    label={enhanced ? knowledgeAnswerLabel(enhanced) : null}
                    ready={!active && !blocked && !failed && !checking}
                    active={active}
                  />
                )}
              </BubbleContent>
            </Bubble>
          ) : null)}
        {awaitingWeatherAnswer ? (
          <ChatActivity label="正在组织后续回答" />
        ) : null}
        {user && text ? <ChatInputNotices text={text} safetyOnly /> : null}
        {!user && !active && !failed && !blocked && !enhanced ? (
          <KnowledgeReferences
            references={
              excerpts
                ? []
                : visibleReferences(message.metadata?.run, reviewing)
            }
            excerpts={excerpts}
          />
        ) : null}
        {active && current?.phase === 'correcting' && !text ? (
          <ChatActivity label="正在根据资料重新组织回答" />
        ) : active &&
          !activity.length &&
          (status === 'validating' || (!reasoning.trim() && !text)) ? (
          <ChatActivity
            label={
              current?.phase === 'retrieving'
                ? '正在查找资料'
                : current?.phase === 'summarizing'
                  ? '正在整理对话背景'
                  : status === 'validating'
                    ? extractive || current?.extractive
                      ? '正在核对资料'
                      : '正在检查回答'
                    : '正在思考'
            }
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
        {!editor && (text || excerpts) && (user || !active) ? (
          <MessageFooter>
            {user && send ? <span className="mr-2">未发送</span> : null}
            <CopyAction
              text={
                excerpts?.text ??
                (enhanced ? copyKnowledgeAnswer(enhanced, references) : text)
              }
              label={user ? '复制消息' : '复制回答'}
            />
            {!user &&
            result?.saveAllowed &&
            !message.metadata?.run?.background?.readOnly ? (
              <SaveActionButton
                runId={message.metadata?.run?.id ?? message.id}
                disabled={
                  busy || reviewing || !!blocked || status !== 'completed'
                }
              />
            ) : null}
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
            {user &&
            memorySource &&
            message.metadata?.run &&
            !message.metadata.run.background?.readOnly ? (
              <MemoryEditor
                source={{
                  conversationId: memorySource.conversationId,
                  runId: message.metadata.run.id,
                }}
                text={text}
                childName={memorySource.childName}
                disabled={busy || checking}
              />
            ) : null}
            {user &&
            edit &&
            message.metadata?.run &&
            !message.metadata.run.background?.readOnly ? (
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
