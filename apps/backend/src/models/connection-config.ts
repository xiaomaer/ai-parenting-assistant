export type ModelProtocol = 'google' | 'openai';
export type ModelConnection = {
  protocol: ModelProtocol;
  baseURL: string;
  apiKey: string;
  model: string;
};

export const googleBaseURL = 'https://generativelanguage.googleapis.com/v1beta';
export const siliconflowBaseURL = 'https://api.siliconflow.cn/v1';

export function positive(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback?: number,
  maximum = 1_000_000,
) {
  const value = env[name] ?? (fallback === undefined ? '' : String(fallback));
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < 1 ||
    Number(value) > maximum
  )
    throw new Error(`${name} 必须为 1–${maximum} 的整数`);
  return Number(value);
}

export function projectAlias(env: NodeJS.ProcessEnv, name: string) {
  const value = env[name] ?? '';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(value) || value === 'local-fixture')
    throw new Error(`${name} 必须为项目的稳定非敏感别名`);
  return value;
}

export function baseURL(value: string | undefined, name: string) {
  try {
    const url = new URL(value ?? '');
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error();
    return url.href.replace(/\/+$/, '');
  } catch {
    throw new Error(
      `${name} 必须为不含凭据、查询参数或片段的 HTTP(S) 基础地址`,
    );
  }
}

export function required(env: NodeJS.ProcessEnv, name: string) {
  const value = env[name]?.trim();
  if (!value || /[\r\n]/.test(value)) throw new Error(`${name} 缺失或无效`);
  return value;
}

export function hasConnection(env: NodeJS.ProcessEnv, prefix: string) {
  return ['PROTOCOL', 'BASE_URL', 'API_KEY', 'MODEL_ID'].some(
    (suffix) => env[`${prefix}_${suffix}`] !== undefined,
  );
}

export function readConnection(
  env: NodeJS.ProcessEnv,
  prefix: string,
): ModelConnection {
  const protocol = env[`${prefix}_PROTOCOL`];
  if (protocol !== 'google' && protocol !== 'openai')
    throw new Error(`${prefix}_PROTOCOL 必须为 google 或 openai`);
  return {
    protocol,
    baseURL: baseURL(env[`${prefix}_BASE_URL`], `${prefix}_BASE_URL`),
    apiKey: required(env, `${prefix}_API_KEY`),
    model: required(env, `${prefix}_MODEL_ID`),
  };
}
