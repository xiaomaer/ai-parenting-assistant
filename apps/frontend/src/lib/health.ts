import { isHealthResponse, type HealthResponse } from '@parenting/contracts';

export async function fetchHealth(
  signal: AbortSignal,
): Promise<HealthResponse> {
  const response = await fetch('/api/health/live', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw new Error('连接检测失败');
  const data: unknown = await response.json();
  if (!isHealthResponse(data)) throw new Error('连接响应不符合约定');
  return data;
}
