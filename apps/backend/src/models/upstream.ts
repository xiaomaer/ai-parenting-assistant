import { setTimeout as delay } from 'node:timers/promises';
import { APICallError, StreamProviderError } from 'ai';
import type { RunReason } from '@parenting/contracts';
import type { ReasoningEffort } from './reasoning.js';

export type UpstreamStage =
  'countTokens' | 'embedding' | 'rerank' | 'generation' | 'review' | 'summary';
type ModelRequest = {
  protocol: 'google' | 'openai' | 'siliconflow';
  model: string;
  project: string;
  reasoningEffort?: ReasoningEffort;
  purpose:
    | 'chat'
    | 'knowledge-answer'
    | 'weather-planning'
    | 'weather-answer'
    | 'summary'
    | 'embedding'
    | 'rerank'
    | 'demo';
};
type Category = 'busy' | 'limited' | 'network' | 'configuration' | 'response';
const transientStatuses = new Set([408, 500, 502, 503, 504]);
const transientNetworkCodes = new Set([
  'EAI_AGAIN',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
]);
const networkCodes = new Set([
  ...transientNetworkCodes,
  'ENOTFOUND',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_BODY_TIMEOUT',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

export class UpstreamError extends Error {
  constructor(
    public readonly stage: UpstreamStage,
    public readonly category: Category,
    public readonly statusCode?: number,
    public readonly networkCode?: string,
  ) {
    super('外部服务调用未完成');
  }
}

export class RetryableStreamError extends UpstreamError {
  constructor() {
    super('generation', 'response', 200);
  }
}

export function canRecoverStream(error: unknown) {
  if (!StreamProviderError.isInstance(error)) return false;
  if (error.statusCode !== undefined)
    return error.isRetryable && transientStatuses.has(error.statusCode);
  return (
    error.code === 'upstream_protocol_error' ||
    error.type === 'upstream_protocol_error'
  );
}

export function classifyUpstream(
  error: unknown,
  stage: UpstreamStage,
): UpstreamError {
  let current = error;
  let responseStatus: number | undefined;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (current instanceof UpstreamError) return current;
    if (APICallError.isInstance(current) && current.statusCode) {
      if (current.statusCode < 200 || current.statusCode >= 300)
        return httpError(stage, current.statusCode);
      // 成功响应后的读取错误还可能带有底层网络原因。
      responseStatus = current.statusCode;
    }
    if (typeof current !== 'object') break;
    if (
      'code' in current &&
      typeof current.code === 'string' &&
      networkCodes.has(current.code)
    )
      return new UpstreamError(stage, 'network', responseStatus, current.code);
    current = 'cause' in current ? current.cause : undefined;
  }
  return new UpstreamError(stage, 'response', responseStatus);
}

function httpError(stage: UpstreamStage, status: number) {
  return new UpstreamError(
    stage,
    status === 429
      ? 'limited'
      : status >= 500
        ? 'busy'
        : status === 408
          ? 'network'
          : 'configuration',
    status,
  );
}

export function upstreamReason(error: UpstreamError): RunReason {
  if (error.category === 'limited') return 'UPSTREAM_LIMITED';
  if (error.stage === 'summary') return 'CONTEXT_SUMMARY_UNAVAILABLE';
  if (error.stage === 'review') return 'ANSWER_REVIEW_UNAVAILABLE';
  if (error.stage !== 'generation') return 'KNOWLEDGE_SERVICE_ERROR';
  return {
    busy: 'UPSTREAM_BUSY',
    network: 'UPSTREAM_NETWORK',
    configuration: 'UPSTREAM_CONFIGURATION',
    response: 'UPSTREAM_RESPONSE_ERROR',
  }[error.category] as RunReason;
}

function responseKind(response: Response) {
  const type = response.headers
    .get('content-type')
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();
  if (!type) return 'none';
  if (type === 'application/json' || type.endsWith('+json')) return 'json';
  if (type === 'text/html') return 'html';
  return type.startsWith('text/') ? 'text' : 'other';
}

export function logUpstream(
  error: UpstreamError,
  attempt: number,
  retry: boolean,
  runId?: string,
  transport?: {
    elapsedMs: number;
    response: Response | undefined;
    retryDelayMs: number | undefined;
  },
) {
  console.warn(
    JSON.stringify({
      event: 'upstream.failure',
      stage: error.stage,
      category: error.category,
      attempt,
      retry,
      elapsedMs: transport?.elapsedMs,
      retryDelayMs: transport?.retryDelayMs,
      responseKind: transport?.response && responseKind(transport.response),
      ...(error.statusCode ? { statusCode: error.statusCode } : {}),
      ...(error.networkCode && networkCodes.has(error.networkCode)
        ? { networkCode: error.networkCode }
        : {}),
      ...(runId && /^[\da-f-]{36}$/i.test(runId) ? { runId } : {}),
    }),
  );
}

function retryAfter(response: Response | undefined) {
  const value = response?.headers.get('retry-after');
  if (!value) return 0;
  const milliseconds = /^\d+(\.\d+)?$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now();
  return Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
}

export async function fetchUpstream(
  transport: typeof fetch,
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
  options: {
    stage: UpstreamStage;
    beforeAttempt?: (attempt: number) => Promise<void>;
    runId?: string;
    canRetry?: boolean;
    model?: ModelRequest;
  },
) {
  const signal = init?.signal ?? undefined;
  const runId =
    options.runId && /^[\da-f-]{36}$/i.test(options.runId)
      ? options.runId
      : undefined;
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    await options.beforeAttempt?.(attempt);
    signal?.throwIfAborted();
    let response: Response | undefined;
    if (options.model)
      console.info(
        JSON.stringify({
          event: 'model.request',
          stage: options.stage,
          purpose: options.model.purpose,
          protocol: options.model.protocol,
          model: options.model.model,
          project: options.model.project,
          ...(options.model.reasoningEffort
            ? { reasoningEffort: options.model.reasoningEffort }
            : {}),
          attempt,
          runId,
        }),
      );
    const started = performance.now();

    const elapsedMs = () => Math.round(performance.now() - started);

    try {
      response = await transport(input, { ...init, redirect: 'error' });
      signal?.throwIfAborted();
      if (!response.ok) throw httpError(options.stage, response.status);
      if (attempt > 1)
        console.info(
          JSON.stringify({
            event: 'upstream.retry_response',
            stage: options.stage,
            attempt,
            statusCode: response.status,
            elapsedMs: elapsedMs(),
            runId,
          }),
        );
      return response;
    } catch (error) {
      signal?.throwIfAborted();
      const failure = classifyUpstream(error, options.stage);
      const wait = Math.max(
        1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 251),
        retryAfter(response),
      );
      const retry =
        options.canRetry !== false &&
        attempt < 3 &&
        wait <= 10000 &&
        (transientStatuses.has(failure.statusCode ?? 0) ||
          (!failure.statusCode &&
            !!failure.networkCode &&
            transientNetworkCodes.has(failure.networkCode)));
      logUpstream(failure, attempt, retry, runId, {
        elapsedMs: elapsedMs(),
        response,
        retryDelayMs: retry ? wait : undefined,
      });
      // 错误响应不读取或记录正文，释放连接后再等待。
      await response?.body?.cancel().catch(() => {});
      if (!retry) throw failure;
      try {
        await delay(wait, undefined, { signal });
      } catch (error) {
        signal?.throwIfAborted();
        throw error;
      }
    }
  }
}
