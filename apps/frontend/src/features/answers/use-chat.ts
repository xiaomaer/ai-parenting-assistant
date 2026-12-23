import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat as useSDKChat } from '@ai-sdk/react';
import {
  activeRunStatuses,
  getChatInputError,
  getChatInputNotices,
  normalizeChatInput,
  type ChatTurn,
  type ActionContext,
  type ConversationDetail,
  type MemoryContext,
  type DiscoveryRef,
  type ModelInfo,
  type RunView,
  type SafetyNoticeCode,
} from '@parenting/contracts';
import {
  ContextRequestError,
  contextRequest,
  createOperation,
} from '@/lib/context-api';
import {
  trackAnswer,
  markAnswerRead,
  watchAnswer,
  trackedAnswer,
} from '@/lib/answer-status';
import {
  followAnswer,
  restoredAnswer,
  type AnswerState,
} from '@/lib/answer-stream';
import {
  createChatTransport,
  messageText,
  turnMessages,
  type ChatMessage,
} from '@/lib/chat-transport';
import { usePageList } from '@/features/children/use-page-data';

function waitForRun(operationId: string) {
  let resolve!: (id: string | null) => void;
  const runId = new Promise<string | null>((complete) => {
    resolve = complete;
  });
  return { operationId, runId, resolve };
}

export function useChat(conversationId: string, version: number) {
  const history = usePageList<ChatTurn>(
    `/conversations/${conversationId}/messages`,
  );
  const [currentVersion, setCurrentVersion] = useState(version);
  const [reviewing, setReviewing] = useState(true);
  const [reviewError, setReviewError] = useState('');
  const refresh = useCallback(() => {
    setReviewing(true);
    setReviewError('');
    history.reload();
  }, [history.reload]);
  const [info, setInfo] = useState<ModelInfo | null>(null);
  const [current, setCurrent] = useState<AnswerState | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [safetyNotice, setSafetyNotice] = useState<SafetyNoticeCode | null>(
    null,
  );
  const currentRef = useRef(current);
  const admission = useRef<ReturnType<typeof waitForRun> | null>(null);
  const syncedHistory = useRef<{
    data: typeof history.data;
    length: number;
  } | null>(null);
  const operation = useRef(createOperation());
  const live = useRef(false);
  const busy = useRef(false);
  const failure = useRef(false);
  const sendingMemory = useRef(false);
  const transport = useMemo(
    () =>
      createChatTransport(
        conversationId,
        currentVersion,
        (value) => {
          if (admission.current?.operationId === value.operationId) {
            admission.current.resolve(value.runId);
            if (value.seq <= 1) trackAnswer(conversationId, value.runId);
          }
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
        },
        (code) => {
          if (live.current) setSafetyNotice(code);
        },
      ),
    [conversationId, currentVersion],
  );
  const sdk = useSDKChat<ChatMessage>({
    id: conversationId,
    transport,
    generateId: () => crypto.randomUUID(),
    onError: (cause) => {
      failure.current = true;
      if (live.current)
        setError(
          cause instanceof ContextRequestError && cause.status === 409
            ? sendingMemory.current
              ? `${cause.message}。输入已保留，请重新检查并选用记忆。`
              : '会话已变化，输入已保留。请核对历史后再次发送。'
            : cause instanceof ContextRequestError &&
                cause.status === 404 &&
                sendingMemory.current
              ? '选用的记忆已不可用。输入已保留，请移除或重新选择记忆。'
              : cause.message,
        );
    },
  });
  const pending = sdk.status === 'submitted' || sdk.status === 'streaming';
  const savedActive = history.items.find((turn) =>
    (activeRunStatuses as readonly string[]).includes(turn.status),
  );
  const generating =
    pending ||
    stopping ||
    !!savedActive ||
    (!!current &&
      (activeRunStatuses as readonly string[]).includes(current.status));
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
      // POST 只负责准入，切页时允许它完成。订阅由下方 effect 独立释放。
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
    // 成功流与已核验历史相同，等版本检查结束再一次性切换，避免正文闪空。
    const latest = history.items[0];
    if (
      reviewing &&
      !reviewError &&
      !history.error &&
      latest?.status === 'completed' &&
      latest.knowledge?.state === 'verified' &&
      latest.result?.answerType === 'knowledge-chat' &&
      currentRef.current?.runId === latest.id &&
      currentRef.current.text === latest.result.text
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
  }, [
    history.data,
    history.items.length,
    history.loading,
    pending,
    stopping,
    reviewing,
    reviewError,
  ]);
  const latestId = history.items[0]?.id;
  useEffect(() => {
    // 快速切回时，旧页面的 POST 可能刚刚才确认。
    return watchAnswer(conversationId, () => {
      const id = trackedAnswer(conversationId);
      if (id && id !== latestId && !busy.current) refresh();
    });
  }, [conversationId, latestId, refresh]);
  useEffect(() => {
    if (
      !latestId ||
      savedActive ||
      reviewing ||
      history.loading ||
      history.error ||
      pending ||
      stopping
    )
      return;

    const read = () => {
      if (!document.hidden) markAnswerRead(conversationId, latestId);
    };

    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [
    conversationId,
    latestId,
    savedActive?.id,
    reviewing,
    history.loading,
    history.error,
    pending,
    stopping,
  ]);
  useEffect(() => {
    if (!savedActive || history.loading || history.error || pending || stopping)
      return;

    trackAnswer(conversationId, savedActive.id);
    const abort = new AbortController();
    setReconnecting(false);
    void followAnswer(
      savedActive,
      abort.signal,
      (value) => {
        if (!abort.signal.aborted) {
          currentRef.current = value;
          setCurrent(value);
        }
      },
      (value) => {
        if (!abort.signal.aborted) setReconnecting(value);
      },
    ).then(() => {
      if (!abort.signal.aborted) {
        setReconnecting(false);
        refresh();
      }
    });
    return () => abort.abort();
  }, [
    conversationId,
    history.data,
    history.loading,
    history.error,
    savedActive?.id,
    pending,
    stopping,
    refresh,
  ]);

  useEffect(() => {
    if (history.loading) return;
    if (history.error || reviewError) {
      window.addEventListener('online', refresh);
      return () => window.removeEventListener('online', refresh);
    }
  }, [history.loading, history.error, reviewError, refresh]);
  useEffect(() => {
    if (history.loading || history.error || !history.data) return;
    const controller = new AbortController();
    void contextRequest<ConversationDetail>(
      `/conversations/${conversationId}`,
      { signal: controller.signal },
    )
      .then((detail) => {
        if (controller.signal.aborted) return;
        setCurrentVersion(detail.version);
        setReviewing(false);
        setReviewError('');
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setReviewError('无法确认会话版本，请重新检查历史；输入会保留。');
      });
    return () => controller.abort();
  }, [conversationId, history.data, history.loading, history.error]);

  async function send(
    text: string,
    initialOperationId?: string,
    replacesRunId?: string,
    actionContext?: ActionContext,
    memoryContext?: MemoryContext,
    discoveryRef?: DiscoveryRef,
  ) {
    if (
      busy.current ||
      generating ||
      history.loading ||
      reviewing ||
      history.error ||
      reviewError
    )
      return false;
    const inputText = normalizeChatInput(text);
    const validation = getChatInputError(inputText);
    if (validation) {
      setError(validation);
      return false;
    }
    if (!info || info.mode === 'disabled') {
      setError(
        memoryContext
          ? '当前模式无法带入记忆，输入已保留。请移除记忆或改用支持文字生成的模式。'
          : '模型尚未开启，请完成本地模型配置后重试',
      );
      return false;
    }
    const editedMessage = replacesRunId
      ? sdk.messages.find(
          (message) =>
            message.role === 'user' &&
            message.metadata?.run?.id === replacesRunId,
        )
      : undefined;
    if (replacesRunId && !editedMessage) {
      setError(
        '原消息已不在当前历史中，编辑草稿已保留，可作为新消息继续编辑。',
      );
      return false;
    }
    const expectedHeadId = history.items[0]?.id;
    if (replacesRunId && !expectedHeadId) return false;
    const input = {
      message: inputText,
      expectedVersion: currentVersion,
      ...(actionContext ? { actionContext } : {}),
      ...(discoveryRef && { discoveryRef }),
      ...(memoryContext ? { memoryContext } : {}),
      ...(replacesRunId ? { replacesRunId, expectedHeadId } : {}),
    };
    const operationId = initialOperationId ?? operation.current(input);
    const submission = waitForRun(operationId);
    admission.current = submission;
    const previous = sdk.messages;
    busy.current = true;
    failure.current = false;
    sendingMemory.current = !!memoryContext;
    currentRef.current = null;
    setCurrent(null);
    setError('');
    setSafetyNotice(null);
    sdk.clearError();
    try {
      await sdk.sendMessage(
        {
          id: `${operationId}:user`,
          role: 'user',
          parts: [{ type: 'text', text: inputText }],
          ...(replacesRunId
            ? {
                messageId: editedMessage!.id,
              }
            : {}),
        },
        { body: { ...input, operationId } },
      );
      const accepted = !!currentRef.current;
      if (!accepted) sdk.setMessages(previous);
      else operation.current = createOperation();
      // 已准入的记忆仅属于该轮，串流中断后也不带到后续提交。
      return accepted && (!failure.current || !!memoryContext);
    } finally {
      submission.resolve(null);
      admission.current = null;
      busy.current = false;
      sendingMemory.current = false;
      if (live.current) refresh();
    }
  }

  async function stop() {
    if (stopping) return;
    const submission = admission.current;
    const knownRunId = currentRef.current?.runId ?? savedActive?.id;
    setStopping(true);
    setError('');
    try {
      // 首帧前停止也要等待本次提交确认，避免提前关流被记成断线。
      const id = submission ? await submission.runId : knownRunId;
      if (!id) return;
      const run = await contextRequest<RunView>(`/runs/${id}/cancel`, {
        method: 'POST',
        body: {},
      });
      if (live.current) {
        currentRef.current = restoredAnswer(run);
        setCurrent(currentRef.current);
      }
      await sdk.stop();
      operation.current = createOperation();
    } catch {
      if (live.current) setError('停止状态尚未确认，请刷新消息状态');
    } finally {
      if (live.current) {
        setStopping(false);
        refresh();
      }
    }
  }

  const lastUser = [...sdk.messages]
    .reverse()
    .find((message) => message.role === 'user');
  const localSafetyNotice =
    lastUser &&
    getChatInputNotices(messageText(lastUser)).some(
      (notice) => notice.kind === 'safety',
    );

  return {
    history,
    info,
    currentVersion,
    messages: sdk.messages,
    current,
    generating,
    reconnecting: reconnecting && !!savedActive,
    stopping,
    error: error || reviewError,
    safetyNotice: localSafetyNotice ? null : safetyNotice,
    reviewing: reviewing || !!history.error || !!reviewError,
    send,
    stop,
    reload: () => {
      setError('');
      refresh();
    },
  };
}
