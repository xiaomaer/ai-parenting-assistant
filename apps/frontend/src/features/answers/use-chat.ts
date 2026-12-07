import { useEffect, useMemo, useRef, useState } from 'react';
import { useChat as useSDKChat } from '@ai-sdk/react';
import {
  activeRunStatuses,
  getChatInputError,
  normalizeChatInput,
  type ChatTurn,
  type ModelInfo,
  type RunView,
} from '@parenting/contracts';
import { contextRequest, createOperation } from '@/lib/context-api';
import { restoredAnswer, type AnswerState } from '@/lib/answer-stream';
import {
  createChatTransport,
  turnMessages,
  type ChatMessage,
} from '@/lib/chat-transport';
import { usePageList } from '@/features/children/use-page-data';

export function useChat(conversationId: string, version: number) {
  const history = usePageList<ChatTurn>(
    `/conversations/${conversationId}/messages`,
  );
  const [info, setInfo] = useState<ModelInfo | null>(null);
  const [current, setCurrent] = useState<AnswerState | null>(null);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const currentRef = useRef(current);
  const syncedHistory = useRef<{
    data: typeof history.data;
    length: number;
  } | null>(null);
  const operation = useRef(createOperation());
  const live = useRef(false);
  const busy = useRef(false);
  const failure = useRef(false);
  const transport = useMemo(
    () =>
      createChatTransport(conversationId, version, (value) => {
        if (
          live.current &&
          !(
            currentRef.current?.runId === value.runId &&
            !(activeRunStatuses as readonly string[]).includes(
              currentRef.current.status,
            )
          )
        ) {
          currentRef.current = value;
          setCurrent(value);
        }
      }),
    [conversationId, version],
  );
  const sdk = useSDKChat<ChatMessage>({
    id: conversationId,
    transport,
    generateId: () => crypto.randomUUID(),
    onError: (cause) => {
      failure.current = true;
      if (live.current) setError(cause.message);
    },
  });
  const pending = sdk.status === 'submitted' || sdk.status === 'streaming';
  const savedActive = history.items.find((turn) =>
    (activeRunStatuses as readonly string[]).includes(turn.status),
  );
  const generating = pending || stopping || !!savedActive;
  useEffect(() => {
    live.current = true;
    const abort = new AbortController();
    void contextRequest<ModelInfo>('/model-config', { signal: abort.signal })
      .then(setInfo)
      .catch(() => {
        if (!abort.signal.aborted) setError('无法读取模型配置，请刷新后重试');
      });
    return () => {
      live.current = false;
      abort.abort();
      void sdk.stop();
    };
  }, [conversationId]);
  useEffect(() => {
    if (
      history.loading ||
      pending ||
      stopping ||
      (syncedHistory.current?.data === history.data &&
        syncedHistory.current?.length === history.items.length)
    )
      return;
    syncedHistory.current = {
      data: history.data,
      length: history.items.length,
    };
    sdk.setMessages(
      [...new Map(history.items.map((turn) => [turn.id, turn])).values()]
        .reverse()
        .flatMap(turnMessages),
    );
    currentRef.current = null;
    setCurrent(null);
  }, [history.data, history.items.length, history.loading, pending, stopping]);
  useEffect(() => {
    if (!savedActive || pending || stopping) return;
    const abort = new AbortController();
    let checking = false;
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      void contextRequest<RunView>(`/runs/${savedActive.id}`, {
        signal: abort.signal,
      })
        .then((run) => {
          if (
            !abort.signal.aborted &&
            !(activeRunStatuses as readonly string[]).includes(run.status)
          )
            history.reload();
        })
        .catch(() => {
          if (!abort.signal.aborted) setError('无法查询运行状态，请稍后重试');
        })
        .finally(() => {
          checking = false;
        });
    }, 1000);
    return () => {
      clearInterval(timer);
      abort.abort();
    };
  }, [savedActive?.id, pending, stopping, history.reload]);

  async function send(
    text: string,
    initialOperationId?: string,
    replacesRunId?: string,
  ) {
    if (busy.current || generating || history.loading) return false;
    const inputText = normalizeChatInput(text);
    const validation = getChatInputError(inputText);
    if (validation) {
      setError(validation);
      return false;
    }
    if (!info || info.mode === 'disabled') {
      setError('模型尚未开启，请完成本地模型配置后重试');
      return false;
    }
    const expectedHeadId = history.items[0]?.id;
    if (replacesRunId && !expectedHeadId) return false;
    const input = {
      message: inputText,
      expectedVersion: version,
      ...(replacesRunId ? { replacesRunId, expectedHeadId } : {}),
    };
    const operationId = initialOperationId ?? operation.current(input);
    const previous = sdk.messages;
    busy.current = true;
    failure.current = false;
    currentRef.current = null;
    setCurrent(null);
    setError('');
    sdk.clearError();
    try {
      await sdk.sendMessage(
        {
          id: `${operationId}:user`,
          role: 'user',
          parts: [{ type: 'text', text: inputText }],
          ...(replacesRunId
            ? {
                messageId: previous.find(
                  (message) =>
                    message.role === 'user' &&
                    message.metadata?.run?.id === replacesRunId,
                )!.id,
              }
            : {}),
        },
        { body: { ...input, operationId } },
      );
      const accepted = !!currentRef.current;
      if (!accepted) sdk.setMessages(previous);
      else operation.current = createOperation();
      return accepted && !failure.current;
    } finally {
      busy.current = false;
      if (live.current) history.reload();
    }
  }

  async function stop() {
    if (stopping) return;
    const id = currentRef.current?.runId ?? savedActive?.id;
    setStopping(true);
    setError('');
    try {
      if (id) {
        const run = await contextRequest<RunView>(`/runs/${id}/cancel`, {
          method: 'POST',
          body: {},
        });
        if (live.current) {
          currentRef.current = restoredAnswer(run);
          setCurrent(currentRef.current);
        }
      }
      await sdk.stop();
      operation.current = createOperation();
    } catch {
      if (live.current) setError('停止状态尚未确认，请刷新消息状态');
    } finally {
      if (live.current) {
        setStopping(false);
        history.reload();
      }
    }
  }

  return {
    history,
    info,
    messages: sdk.messages,
    current,
    generating,
    stopping,
    error,
    send,
    stop,
    reload: () => {
      setError('');
      history.reload();
    },
  };
}
