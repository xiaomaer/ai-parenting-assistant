import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

export function readSecret(env: NodeJS.ProcessEnv, name: string) {
  const file = env[`${name}_FILE`];
  if (!file) return env[name];
  if (env[name] !== undefined)
    throw new Error(`${name} 与 ${name}_FILE 只能设置一个`);
  try {
    return readFileSync(file, 'utf8').replace(/\r?\n$/, '');
  } catch {
    throw new Error(`${name}_FILE 无法读取`);
  }
}

export function readServerConfig(env: NodeJS.ProcessEnv = process.env) {
  const portText = env.BACKEND_PORT ?? '3000';
  const port = Number(portText);
  if (
    !/^\d+$/.test(portText) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error('BACKEND_PORT 必须为 1–65535 的整数');
  }
  const host = env.BACKEND_HOST ?? '127.0.0.1';
  if (!host.trim()) throw new Error('BACKEND_HOST 不能为空');
  const proxy = env.BACKEND_TRUSTED_PROXY;
  if (proxy && !isIP(proxy))
    throw new Error('BACKEND_TRUSTED_PROXY 必须为入口代理的单个 IP');
  return { host, port, ...(proxy && { trustProxy: proxy }) };
}

export function readDatabaseUrl(env: NodeJS.ProcessEnv = process.env) {
  const password = readSecret(env, 'DATABASE_PASSWORD');
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      !url.pathname.slice(1) ||
      (password !== undefined &&
        (!password || url.password || url.searchParams.has('password')))
    )
      throw new Error();
    if (password !== undefined) url.password = password;
    return url.href;
  } catch {
    throw new Error('DATABASE_URL 必须为有效 PostgreSQL 连接配置');
  }
}

function readOrigin(value: string) {
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.hostname.includes('*') ||
      url.href !== `${url.origin}/`
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new Error('认证来源必须为不含路径、凭据或通配符的 HTTP(S) origin');
  }
}

export function readAuthConfig(env: NodeJS.ProcessEnv = process.env) {
  const baseURL = readOrigin(env.AUTH_BASE_URL ?? 'http://127.0.0.1:5173');
  const trustedOrigins = [
    ...new Set([
      baseURL,
      ...(env.AUTH_TRUSTED_ORIGINS ?? 'http://127.0.0.1:4173')
        .split(',')
        .map((value) => readOrigin(value.trim())),
    ]),
  ];
  if (
    env.NODE_ENV === 'production' &&
    trustedOrigins.some((value) => !value.startsWith('https://'))
  ) {
    throw new Error('生产认证来源必须使用 HTTPS');
  }
  const secret = readSecret(env, 'BETTER_AUTH_SECRET');
  if (!secret || secret.length < 32)
    throw new Error('BETTER_AUTH_SECRET 至少需要 32 个字符');
  const registration = env.AUTH_ALLOW_REGISTRATION;
  if (registration !== undefined && !['true', 'false'].includes(registration))
    throw new Error('AUTH_ALLOW_REGISTRATION 必须为 true 或 false');
  return {
    baseURL,
    trustedOrigins,
    secret,
    allowRegistration:
      registration === undefined
        ? env.NODE_ENV !== 'production'
        : registration === 'true',
  };
}

export type AuthConfig = ReturnType<typeof readAuthConfig>;
