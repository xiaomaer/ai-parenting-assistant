import { readSafetyNotice, safetyNoticeHeader } from '@parenting/contracts';
import type {
  Child,
  ChildCreate,
  ChildUpdate,
  Conversation,
  ConversationCreate,
  ConversationDetail,
  ConversationUpdate,
  Page,
  SafetyNoticeCode,
} from '@parenting/contracts';

export class ContextRequestError extends Error {
  constructor(
    public status: number,
    message: string,
    public safetyNotice?: SafetyNoticeCode,
  ) {
    super(message);
  }
}

export async function contextRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: object;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: options.signal
        ? AbortSignal.any([
            options.signal,
            AbortSignal.timeout(options.timeoutMs ?? 10000),
          ])
        : AbortSignal.timeout(options.timeoutMs ?? 10000),
      ...(options.body
        ? {
            headers: {
              ...(options.body instanceof FormData
                ? {}
                : { 'Content-Type': 'application/json' }),
              'X-CSRF-Protection': '1',
            },
            body:
              options.body instanceof FormData
                ? options.body
                : JSON.stringify(options.body),
          }
        : {}),
    });
  } catch {
    throw new ContextRequestError(0, '暂时无法连接服务，请检查网络后重试');
  }
  if (response.status === 401)
    window.dispatchEvent(new Event('parenting:unauthorized'));
  if (!response.ok) {
    const error: unknown = await response.json().catch(() => null);
    const message =
      error &&
      typeof error === 'object' &&
      'message' in error &&
      typeof error.message === 'string'
        ? error.message
        : '操作未成功，请稍后重试';
    throw new ContextRequestError(
      response.status,
      message,
      readSafetyNotice(response.headers.get(safetyNoticeHeader))?.code,
    );
  }
  return response.json() as Promise<T>;
}

export const contextApi = {
  children: (offset = 0, signal?: AbortSignal) =>
    contextRequest<Page<Child>>(
      `/children?offset=${offset}`,
      signal ? { signal } : {},
    ),
  child: (id: string) => contextRequest<Child>(`/children/${id}`),
  createChild: (body: ChildCreate) =>
    contextRequest<Child>('/children', { method: 'POST', body }),
  updateChild: (id: string, body: ChildUpdate) =>
    contextRequest<Child>(`/children/${id}`, { method: 'PATCH', body }),
  conversations: (offset = 0, signal?: AbortSignal) =>
    contextRequest<Page<Conversation>>(
      `/conversations?offset=${offset}`,
      signal ? { signal } : {},
    ),
  conversation: (id: string, signal?: AbortSignal) =>
    contextRequest<ConversationDetail>(
      `/conversations/${id}`,
      signal ? { signal } : {},
    ),
  createConversation: (body: ConversationCreate) =>
    contextRequest<Conversation>('/conversations', { method: 'POST', body }),
  updateConversation: (id: string, body: ConversationUpdate) =>
    contextRequest<Conversation>(`/conversations/${id}`, {
      method: 'PATCH',
      body,
    }),
};

// 网络失败重试复用编号；修改输入后使用新编号，避免把两份资料当作一次操作。
export function createOperation() {
  let previous = '';
  let id = '';
  return (input: object) => {
    const serialized = JSON.stringify(input);
    if (serialized !== previous) {
      previous = serialized;
      id = crypto.randomUUID();
    }
    return id;
  };
}
