import {
  useActionWorkspace,
  selectedActionContext,
} from '@/features/action-cards/workspace';
import { SelectionPreview } from '@/features/action-cards/continue-dialog';
import type { InitialQuestion } from '@/features/children/initial-question';
import { MemoryPicker, memoryContext } from '@/features/memories/memory-picker';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { ArrowDown, ArrowUp, Square } from 'lucide-react';
import {
  getChatInputError,
  normalizeChatInput,
  type ConversationDetail,
  type Memory,
} from '@parenting/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from '@/components/ui/input-group';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller';
import { Spinner } from '@/components/ui/spinner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ChatMessageRow } from './chat-message';
import { ChatActivity } from './chat-activity';
import { ChatInputNotices } from './chat-input-notices';
import { useChat } from './use-chat';
import 'streamdown/styles.css';

function MessageList({ children }: { children: ReactNode }) {
  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller className="flex-1">
        <MessageScrollerViewport
          aria-label="聊天消息"
          role="log"
          tabIndex={0}
          className="px-4 sm:px-8"
        >
          <MessageScrollerContent className="mx-auto max-w-3xl gap-6 px-1 py-6 sm:px-3">
            {children}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton aria-label="返回最新消息">
          <ArrowDown />
          <span className="sr-only">返回最新消息</span>
        </MessageScrollerButton>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

export function ChatPanel({
  detail,
  initial,
  onInitialHandled,
}: {
  detail: ConversationDetail;
  initial: InitialQuestion | null;
  onInitialHandled: () => void;
}) {
  const chat = useChat(detail.id, detail.version);
  const workspace = useActionWorkspace();
  const draft = workspace.drafts[detail.id]?.text ?? '';

  const setDraft = (value: import('react').SetStateAction<string>) =>
    workspace.setDraft(detail.id, detail.childId, value);

  const savedSelection = workspace.selections[detail.id];
  const selection =
    savedSelection?.continuation.expectedConversationVersion ===
    chat.currentVersion
      ? savedSelection
      : undefined;
  const pendingAction =
    workspace.pending?.continuation.conversationId === detail.id &&
    workspace.pending.continuation.expectedConversationVersion ===
      chat.currentVersion
      ? workspace.pending
      : null;
  const [validation, setValidation] = useState('');
  const [memory, setMemory] = useState<Memory | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    text: string;
    memory: Memory | null;
  } | null>(null);
  const initialHandled = useRef(false);
  const child = detail.currentChild;
  const canChooseMemory = !!chat.info && chat.info.mode !== 'disabled';
  useEffect(() => {
    if (
      !initial ||
      initialHandled.current ||
      chat.history.loading ||
      chat.reviewing ||
      !chat.info
    )
      return;
    const timer = setTimeout(() => {
      initialHandled.current = true;
      onInitialHandled();
      if (!chat.history.items.some((turn) => turn.operationId === detail.id)) {
        void chat
          .send(
            detail.question,
            detail.id,
            undefined,
            undefined,
            initial.memory,
            initial.discoveryRef,
          )
          .then((accepted) => {
            if (!accepted && initial.memory)
              setDraft((previous) => previous || detail.question);
          });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [initial, chat.history.loading, chat.reviewing, chat.info]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = normalizeChatInput(draft);
    const error = getChatInputError(text);
    setValidation(error);
    if (error || chat.generating) return;
    setDraft('');
    if (
      !(await chat.send(
        text,
        undefined,
        undefined,
        selectedActionContext(selection),
        memoryContext(memory),
      ))
    )
      setDraft((previous) => previous || text);
    else {
      workspace.select(detail.id, undefined);
      setMemory(null);
    }
  }

  async function submitEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing || chat.generating) return;
    const error = getChatInputError(normalizeChatInput(editing.text));
    setValidation(error);
    if (error) return;
    const previous = editing;
    setEditing(null);
    if (
      !(await chat.send(
        previous.text,
        undefined,
        previous.id,
        undefined,
        memoryContext(previous.memory),
      ))
    )
      setEditing(previous);
  }

  const missingEditTarget =
    !!editing &&
    !chat.messages.some(
      (message) =>
        message.role === 'user' && message.metadata?.run?.id === editing.id,
    );

  const editor = editing ? (
    <form
      onSubmit={(event) => {
        void submitEdit(event);
      }}
      className="w-full"
      aria-label="编辑消息表单"
    >
      <Label htmlFor="edit-message" className="sr-only">
        编辑消息内容
      </Label>
      <ChatInputNotices text={editing.text} />
      <InputGroup>
        <InputGroupTextarea
          id="edit-message"
          autoFocus
          value={editing!.text}
          maxLength={1000}
          onChange={(event) =>
            setEditing({ ...editing, text: event.target.value })
          }
        />
        <InputGroupAddon align="block-end">
          {missingEditTarget ? (
            <InputGroupButton
              type="button"
              size="sm"
              onClick={() => {
                setDraft((previous) =>
                  [previous, editing.text].filter(Boolean).join('\n\n'),
                );
                setEditing(null);
              }}
            >
              作为新消息编辑
            </InputGroupButton>
          ) : null}
          <InputGroupButton
            type="button"
            size="sm"
            onClick={() => {
              setEditing(null);
              setValidation('');
            }}
          >
            取消
          </InputGroupButton>
          <InputGroupButton
            type="submit"
            size="sm"
            variant="default"
            className="ml-auto"
            disabled={!editing!.text.trim() || chat.generating}
          >
            保存并重新生成
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {child && canChooseMemory && !missingEditTarget ? (
        <div className="mt-2">
          <MemoryPicker
            childId={child.id}
            childName={child.displayName}
            value={editing.memory}
            onChange={(value) => setEditing({ ...editing, memory: value })}
            disabled={chat.generating || chat.reviewing}
          />
        </div>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">
        这条消息及后续内容会保留为旧版本。
      </p>
    </form>
  ) : null;

  const localOnly =
    !initial &&
    !chat.history.loading &&
    !chat.history.hasMore &&
    !draft &&
    !chat.messages.length;
  return (
    <TooltipProvider>
      <div className="flex min-h-0 flex-1 flex-col">
        <MessageList>
          {chat.history.hasMore ? (
            <Button
              variant="ghost"
              disabled={chat.history.pending || chat.generating}
              onClick={() => {
                void chat.history.loadMore();
              }}
            >
              加载更早的消息
            </Button>
          ) : null}
          {chat.history.loading && !chat.messages.length ? (
            <Spinner aria-label="正在读取消息" />
          ) : null}
          {localOnly ? (
            <ChatMessageRow
              message={{
                id: 'local-question',
                role: 'user',
                parts: [{ type: 'text', text: detail.question }],
              }}
              busy={chat.generating || chat.reviewing}
              send={() => {
                void chat
                  .send(
                    detail.question,
                    undefined,
                    undefined,
                    undefined,
                    memoryContext(memory),
                  )
                  .then((accepted) => {
                    if (accepted) setMemory(null);
                    else if (memory)
                      setDraft((previous) => previous || detail.question);
                  });
              }}
            />
          ) : null}
          {chat.messages.map((message) => (
            <MessageScrollerItem
              key={message.id}
              messageId={message.id}
              scrollAnchor={message.role === 'user'}
            >
              <ChatMessageRow
                message={message}
                current={chat.current}
                busy={chat.generating || chat.history.loading}
                mode={chat.info?.mode}
                checking={chat.reviewing}
                memorySource={
                  child
                    ? {
                        conversationId: detail.id,
                        childName: child.displayName,
                      }
                    : undefined
                }
                retry={chat.reload}
                edit={(id, text) => {
                  setEditing({ id, text, memory: null });
                  setValidation('');
                }}
                editor={
                  editing &&
                  message.role === 'user' &&
                  message.metadata?.run?.id === editing.id
                    ? editor
                    : undefined
                }
              />
            </MessageScrollerItem>
          ))}
          {chat.generating && chat.messages.at(-1)?.role !== 'assistant' ? (
            <ChatActivity label="正在思考" />
          ) : null}
        </MessageList>
        <div className="mx-auto w-[calc(100%-2rem)] max-w-3xl shrink-0 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:w-[calc(100%-4rem)]">
          {pendingAction ? (
            <Alert className="mb-3">
              <AlertDescription>
                <p>
                  已准备好这次行动讨论。
                  {draft
                    ? '原输入草稿仍保留，请选择如何使用。'
                    : '检查后可放入输入区，暂不发送。'}
                </p>
                <details>
                  <summary>检查选定行动和反馈</summary>
                  <SelectionPreview
                    card={pendingAction.card}
                    context={pendingAction.continuation.actionContext}
                  />
                </details>
                <div className="flex flex-wrap gap-2">
                  {draft ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        workspace.select(detail.id, pendingAction);
                        workspace.stage(null);
                      }}
                    >
                      保留原输入，带入行动
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    onClick={() => {
                      setDraft('请结合我选择的行动和反馈，帮我调整下一步。');
                      workspace.select(detail.id, pendingAction);
                      workspace.stage(null);
                    }}
                  >
                    {draft ? '替换为讨论草稿' : '使用讨论草稿'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => workspace.stage(null)}
                  >
                    取消带入
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          ) : null}
          {selection ? (
            <div className="mb-3 flex flex-col gap-2 text-sm">
              <details>
                <summary>本次带入的行动背景</summary>
                <SelectionPreview
                  card={selection.card}
                  context={selection.continuation.actionContext}
                />
              </details>
              <Button
                className="self-start"
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => workspace.select(detail.id, undefined)}
              >
                移除行动背景
              </Button>
            </div>
          ) : null}
          {missingEditTarget ? editor : null}
          {chat.reconnecting ? (
            <p role="status" className="mb-2 text-sm text-muted-foreground">
              正在重新连接，恢复后会自动更新回答。
            </p>
          ) : null}
          {validation || chat.error || chat.history.error ? (
            <Alert variant="destructive" className="mb-3">
              <AlertDescription>
                {validation || chat.error || chat.history.error}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={chat.reload}
                >
                  重新检查历史
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          <ChatInputNotices
            text={draft}
            notice={editing ? null : chat.safetyNotice}
          />
          {child && !editing && (canChooseMemory || memory) ? (
            <div className="mb-2">
              <MemoryPicker
                childId={child.id}
                childName={child.displayName}
                value={memory}
                onChange={setMemory}
                disabled={chat.generating || chat.reviewing}
              />
            </div>
          ) : null}
          <form
            onSubmit={(event) => {
              void submit(event);
            }}
          >
            <Label htmlFor="chat-message" className="sr-only">
              发送消息
            </Label>
            <InputGroup>
              <InputGroupTextarea
                id="chat-message"
                value={draft}
                maxLength={1000}
                rows={2}
                placeholder="继续聊聊，或补充你想了解的事…"
                aria-invalid={!!validation}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setValidation('');
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <InputGroupAddon align="block-end">
                {chat.info?.mode === 'fixture' ? (
                  <span className="text-xs text-muted-foreground">
                    本地测试
                  </span>
                ) : null}
                {chat.generating ? (
                  <InputGroupButton
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label={chat.stopping ? '正在停止回答' : '停止回答'}
                    disabled={chat.stopping}
                    className="ml-auto"
                    onClick={() => {
                      void chat.stop();
                    }}
                  >
                    {chat.stopping ? (
                      <Spinner aria-hidden="true" />
                    ) : (
                      <Square />
                    )}
                  </InputGroupButton>
                ) : (
                  <InputGroupButton
                    type="submit"
                    variant="default"
                    size="icon-sm"
                    aria-label="发送消息"
                    className="ml-auto"
                    disabled={
                      !draft.trim() ||
                      chat.history.loading ||
                      chat.reviewing ||
                      !chat.info ||
                      !!editing
                    }
                  >
                    <ArrowUp />
                  </InputGroupButton>
                )}
              </InputGroupAddon>
            </InputGroup>
          </form>
          <p className="mt-2 text-center text-[11px] leading-5 text-muted-foreground">
            AI 回答仅供参考；完整新版回答可经确认保存为行动。
          </p>
          {chat.error ? (
            <div className="mt-2 text-center">
              <Button
                variant="ghost"
                size="sm"
                disabled={chat.generating}
                onClick={chat.reload}
              >
                刷新消息状态
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </TooltipProvider>
  );
}
